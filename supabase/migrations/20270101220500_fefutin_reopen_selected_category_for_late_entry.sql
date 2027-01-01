CREATE OR REPLACE FUNCTION public.add_fefutin_admin_late_turn_club(p_turn_id uuid, p_tournament_category_id uuid, p_club_id uuid, p_group_no integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_club public.fefutin_clubs%rowtype;
  v_request_id uuid;
  v_participation_id uuid;
  v_assignments jsonb;
  v_opponent record;
  v_journey record;
  v_round_id uuid;
  v_journey_id uuid;
  v_round_number integer;
  v_journey_number integer;
  v_match_id uuid;
  v_matches integer := 0;
  v_days integer;
  v_next_date date;
  v_venue text;
  v_group_count integer;
begin
  if v_actor_id is null or public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para editar el torneo.';
  end if;
  select p.role into v_actor_role from public.profiles p
  where p.id = v_actor_id and p.approval_status = 'aprobado' and p.deactivated_at is null;
  if coalesce(v_actor_role,'') not in ('admin','directivo') then
    raise exception 'Solo Admin o Directivo aprobado puede incorporar equipos.';
  end if;

  select * into v_turn from public.fefutin_tournament_turns
  where id = p_turn_id for update;
  if not found or v_turn.fixture_state <> 'edicion' then
    raise exception 'Primero ingresá en EDITAR TORNEO.';
  end if;

  select * into v_category from public.fefutin_tournament_categories
  where id = p_tournament_category_id and turn_id = p_turn_id
  for update;
  if not found then raise exception 'La categoría no pertenece a este torneo.'; end if;
  if v_category.format not in ('league','groups') then
    raise exception 'La incorporación automática de cruces todavía no está disponible para esta modalidad eliminatoria.';
  end if;

  select * into v_club from public.fefutin_clubs
  where id = p_club_id and is_active = true for update;
  if not found then raise exception 'El equipo no existe o no está habilitado.'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_turn_id::text || ':' || p_tournament_category_id::text || ':' || p_club_id::text, 0
  ));

  if exists (select 1 from public.fefutin_tournament_category_clubs
    where tournament_category_id = p_tournament_category_id and club_id = p_club_id and status = 'aprobado') then
    raise exception 'Ese equipo ya está inscripto en esta categoría.';
  end if;

  v_assignments := coalesce(v_category.settings->'groupAssignments','{}'::jsonb);
  if v_category.format = 'groups' then
    if coalesce(v_category.settings->>'numGroups','') !~ '^[0-9]+$' then
      raise exception 'La configuración de grupos no es válida.';
    end if;
    v_group_count := (v_category.settings->>'numGroups')::integer;
    if p_group_no is null or p_group_no < 1 or p_group_no > v_group_count then
      raise exception 'Seleccioná el grupo al que se incorpora el equipo.';
    end if;
    v_assignments := pg_catalog.jsonb_set(v_assignments, array[p_club_id::text], to_jsonb(p_group_no), true);
  elsif p_group_no is not null then
    raise exception 'Esta categoría no utiliza grupos.';
  end if;

  insert into public.fefutin_turn_participation_requests (
    tournament_id, turn_id, club_id, requested_by, status,
    expected_category_count, requested_at, reviewed_by, reviewed_at
  ) values (
    v_turn.tournament_id, p_turn_id, p_club_id, v_actor_id, 'pendiente',
    1, now(), null, null
  )
  on conflict (club_id, turn_id) do update
    set tournament_id = excluded.tournament_id,
        requested_by = excluded.requested_by,
        status = 'pendiente',
        expected_category_count = 1,
        requested_at = now(),
        reviewed_by = null,
        reviewed_at = null
    where public.fefutin_turn_participation_requests.status in ('aprobado','desestimado')
  returning id into v_request_id;
  if v_request_id is null then raise exception 'Este equipo ya tiene una solicitud pendiente para este día.'; end if;

  insert into public.fefutin_tournament_category_clubs (
    tournament_category_id, club_id, status, requested_by, requested_at,
    reviewed_by, reviewed_at, participation_request_id
  ) values (
    p_tournament_category_id, p_club_id, 'pendiente', v_actor_id, now(),
    null, null, v_request_id
  )
  on conflict (tournament_category_id, club_id) do update
    set status = 'pendiente', requested_by = excluded.requested_by,
        requested_at = excluded.requested_at, reviewed_by = null, reviewed_at = null,
        participation_request_id = excluded.participation_request_id
    where public.fefutin_tournament_category_clubs.status in ('desestimado','retirado')
  returning id into v_participation_id;
  if v_participation_id is null then raise exception 'Ese equipo ya está inscripto o tiene una solicitud pendiente.'; end if;

  perform public.decide_fefutin_club_tournament_request(v_request_id, true);

  if v_category.format = 'groups' then
    update public.fefutin_tournament_categories
    set settings = pg_catalog.jsonb_set(coalesce(settings,'{}'::jsonb), '{groupAssignments}', v_assignments, true),
        updated_at = now()
    where id = p_tournament_category_id;
  end if;

  update public.fefutin_tournament_categories
  set status = 'en_curso', updated_at = now()
  where id = p_tournament_category_id;

  v_days := greatest(1, coalesce(v_turn.fixture_days_between,7));
  v_venue := coalesce(v_turn.venue_address,'');
  for v_opponent in
    select c.id, c.name
    from public.fefutin_tournament_category_clubs tcc
    join public.fefutin_clubs c on c.id = tcc.club_id
    where tcc.tournament_category_id = p_tournament_category_id
      and tcc.status = 'aprobado' and tcc.club_id <> p_club_id
      and (v_category.format <> 'groups'
        or (v_assignments->>c.id::text) = p_group_no::text)
    order by c.name, c.id
  loop
    v_journey_id := null;
    v_round_id := null;

    for v_journey in
      select tj.id, tj.journey_number, tj.scheduled_date, tj.venue_address, tj.status
      from public.fefutin_turn_journeys tj
      where tj.turn_id = p_turn_id
        and tj.status in ('pendiente','borrador')
        and tj.scheduled_date >= current_date
      order by tj.scheduled_date, tj.journey_number
    loop
      if exists (
        select 1 from public.fefutin_rounds r
        where r.tournament_category_id = p_tournament_category_id
          and r.turn_journey_id = v_journey.id
          and r.status = 'finalizada'
      ) then continue; end if;

      if exists (
        select 1 from public.fefutin_matches m
        join public.fefutin_rounds r on r.id = m.round_id
        where r.tournament_category_id = p_tournament_category_id
          and r.turn_journey_id = v_journey.id
          and (m.local_club_id in (p_club_id,v_opponent.id)
            or m.visitor_club_id in (p_club_id,v_opponent.id))
      ) then continue; end if;

      select r.id into v_round_id from public.fefutin_rounds r
      where r.tournament_category_id = p_tournament_category_id
        and r.turn_journey_id = v_journey.id
        and r.status in ('pendiente','borrador')
      limit 1;
      if v_round_id is null then
        select coalesce(max(r.round_number),0)+1 into v_round_number
        from public.fefutin_rounds r where r.tournament_category_id = p_tournament_category_id;
        insert into public.fefutin_rounds(
          tournament_category_id, turn_journey_id, round_number, name, scheduled_date, status
        ) values (
          p_tournament_category_id, v_journey.id, v_round_number,
          'Jornada '||v_journey.journey_number::text, v_journey.scheduled_date, 'pendiente'
        ) returning id into v_round_id;
      end if;
      v_journey_id := v_journey.id;
      v_next_date := v_journey.scheduled_date;
      v_venue := coalesce(v_journey.venue_address, v_turn.venue_address, '');
      exit;
    end loop;

    if v_journey_id is null then
      select coalesce(max(journey_number),0)+1 into v_journey_number
      from public.fefutin_turn_journeys where turn_id = p_turn_id;
      select greatest(current_date, coalesce(max(scheduled_date), current_date)) + v_days
      into v_next_date from public.fefutin_turn_journeys where turn_id = p_turn_id;
      insert into public.fefutin_turn_journeys(turn_id, journey_number, scheduled_date, status, venue_address)
      values (p_turn_id, v_journey_number, v_next_date, 'pendiente', nullif(v_turn.venue_address,''))
      returning id into v_journey_id;
      select coalesce(max(round_number),0)+1 into v_round_number
      from public.fefutin_rounds where tournament_category_id = p_tournament_category_id;
      insert into public.fefutin_rounds(
        tournament_category_id, turn_journey_id, round_number, name, scheduled_date, status
      ) values (
        p_tournament_category_id, v_journey_id, v_round_number,
        'Jornada '||v_journey_number::text, v_next_date, 'pendiente'
      ) returning id into v_round_id;
      v_venue := coalesce(v_turn.venue_address,'');
    end if;

    insert into public.fefutin_matches(
      round_id, local_club_id, visitor_club_id, scheduled_date, venue_address,
      status, sort_order, local_name_snapshot, visitor_name_snapshot
    ) values (
      v_round_id, p_club_id, v_opponent.id, v_next_date, nullif(v_venue,''),
      'pendiente', 1, v_club.name, v_opponent.name
    ) returning id into v_match_id;
    v_matches := v_matches + 1;
  end loop;

  if v_matches = 0 then
    raise exception 'No hay rivales habilitados en la categoría o grupo seleccionado. No se guardó la incorporación.';
  end if;

  update public.fefutin_tournament_turns
  set status = case when status = 'finalizado' then 'en_curso' else status end,
      updated_at = now()
  where id = p_turn_id;

  return jsonb_build_object('club_id',p_club_id,'matches_created',v_matches,
    'category_id',p_tournament_category_id,'group_no',p_group_no,'fixture_state','edicion');
end;
$function$


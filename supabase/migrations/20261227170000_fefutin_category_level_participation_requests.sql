CREATE OR REPLACE FUNCTION public.submit_fefutin_club_category_participation_request(p_tournament_id uuid, p_turn_id uuid, p_category_ids uuid[], p_club_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_operator_club_id uuid;
  v_club public.fefutin_clubs%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_request public.fefutin_turn_participation_requests%rowtype;
  v_request_id uuid;
  v_selected_count integer := 0;
  v_inserted_count integer := 0;
  v_profile_found boolean := false;
begin
  if v_user_id is null then
    raise exception 'Tenés que iniciar sesión para solicitar una participación';
  end if;

  if p_category_ids is null or cardinality(p_category_ids) = 0 then
    raise exception 'Seleccioná al menos una categoría';
  end if;

  select p.* into v_profile
  from public.profiles p
  where p.id = v_user_id
  for update;
  v_profile_found := found;

  select op.club_id into v_operator_club_id
  from public.fefutin_active_operator_session() op;

  if v_operator_club_id is not null then
    if p_club_id is not null and p_club_id is distinct from v_operator_club_id then
      raise exception 'Solo podés solicitar participación para el club de tu invitación';
    end if;
    v_profile.role := 'referente';
    v_profile.club_id := v_operator_club_id;
  elsif not v_profile_found
     or v_profile.role not in ('referente', 'directivo')
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null then
    raise exception 'Solo un referente o directivo habilitado puede solicitar participación';
  end if;

  if v_operator_club_id is not null then
    select c.* into v_club
    from public.fefutin_clubs c
    where c.id = v_operator_club_id
      and c.is_active = true
      and public.fefutin_user_can_manage_club(c.id)
    for update;
  elsif v_profile.role = 'referente' then
    if p_club_id is not null and p_club_id is distinct from v_profile.club_id then
      raise exception 'Solo podés solicitar participación para tu propio club';
    end if;
    select c.* into v_club
    from public.fefutin_clubs c
    where c.id = v_profile.club_id
      and c.is_active = true
      and public.fefutin_user_can_manage_club(c.id)
    for update;
  else
    if p_club_id is null then
      raise exception 'Elegí el club para el que querés solicitar participación';
    end if;
    select c.* into v_club
    from public.fefutin_clubs c
    where c.id = p_club_id and c.is_active = true
    for update;
  end if;

  if not found then
    raise exception 'El club seleccionado todavía no está habilitado';
  end if;

  select tt.* into v_turn
  from public.fefutin_tournament_turns tt
  where tt.id = p_turn_id
    and tt.tournament_id = p_tournament_id
  for update;

  if not found or v_turn.status <> 'inscripcion' then
    raise exception 'Las inscripciones de este turno están cerradas';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_club.id::text || ':' || v_turn.id::text, 0));

  select count(*)::integer into v_selected_count
  from (
    select distinct selected_id
    from unnest(p_category_ids) as selected_id
  ) selected
  join public.fefutin_tournament_categories tc
    on tc.id = selected.selected_id
   and tc.tournament_id = p_tournament_id
   and tc.turn_id = p_turn_id
   and tc.status = 'inscripcion';

  if v_selected_count <> (
    select count(distinct selected_id)
    from unnest(p_category_ids) as selected_id
  ) then
    raise exception 'Una o más categorías no pertenecen a este día o ya no tienen inscripción abierta';
  end if;

  select r.* into v_request
  from public.fefutin_turn_participation_requests r
  where r.club_id = v_club.id
    and r.turn_id = v_turn.id
  for update;

  if found and v_request.status = 'pendiente' then
    raise exception 'Tu club ya tiene una solicitud pendiente de aprobación para este día';
  end if;

  if exists (
    select 1
    from public.fefutin_tournament_category_clubs tcc
    where tcc.club_id = v_club.id
      and tcc.tournament_category_id = any(p_category_ids)
      and tcc.status in ('pendiente', 'aprobado')
  ) then
    raise exception 'Alguna categoría seleccionada ya está pendiente o aprobada para tu club';
  end if;

  if found then
    update public.fefutin_turn_participation_requests
    set tournament_id = p_tournament_id,
        requested_by = v_user_id,
        status = 'pendiente',
        expected_category_count = v_selected_count,
        requested_at = now(),
        reviewed_by = null,
        reviewed_at = null
    where id = v_request.id
    returning id into v_request_id;
  else
    insert into public.fefutin_turn_participation_requests (
      tournament_id, turn_id, club_id, requested_by, status,
      expected_category_count, requested_at, reviewed_by, reviewed_at
    )
    values (
      p_tournament_id, v_turn.id, v_club.id, v_user_id, 'pendiente',
      v_selected_count, now(), null, null
    )
    returning id into v_request_id;
  end if;

  with inserted_rows as (
    insert into public.fefutin_tournament_category_clubs (
      tournament_category_id, club_id, status, requested_by, requested_at,
      reviewed_by, reviewed_at, participation_request_id
    )
    select distinct tc.id, v_club.id, 'pendiente', v_user_id, now(),
      null::uuid, null::timestamptz, v_request_id
    from public.fefutin_tournament_categories tc
    where tc.id = any(p_category_ids)
      and tc.tournament_id = p_tournament_id
      and tc.turn_id = p_turn_id
      and tc.status = 'inscripcion'
    on conflict (tournament_category_id, club_id) do update
      set status = 'pendiente',
          requested_by = excluded.requested_by,
          requested_at = excluded.requested_at,
          reviewed_by = null,
          reviewed_at = null,
          participation_request_id = excluded.participation_request_id
      where public.fefutin_tournament_category_clubs.status in ('desestimado', 'retirado')
    returning id
  )
  select count(*)::integer into v_inserted_count from inserted_rows;

  if v_inserted_count <> v_selected_count then
    raise exception 'No se pudieron vincular todas las categorías seleccionadas; no se modificó la solicitud';
  end if;

  return v_request_id;
end;
$function$


CREATE OR REPLACE FUNCTION public.get_fefutin_my_tournament_category_statuses(p_club_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(tournament_id uuid, turn_id uuid, tournament_category_id uuid, status text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_profile_found boolean := false;
  v_operator_club_id uuid;
  v_target_club_id uuid;
begin
  select p.* into v_profile from public.profiles p where p.id = auth.uid();
  v_profile_found := found;
  select op.club_id into v_operator_club_id from public.fefutin_active_operator_session() op;

  if v_operator_club_id is not null then
    if p_club_id is not null and p_club_id is distinct from v_operator_club_id then
      raise exception 'Solo podés consultar las categorías del club de tu invitación';
    end if;
    v_target_club_id := v_operator_club_id;
  elsif not v_profile_found or v_profile.role not in ('referente', 'directivo')
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null then
    raise exception 'No tenés permisos para consultar las categorías del club';
  elsif v_profile.role = 'referente' then
    if p_club_id is not null and p_club_id is distinct from v_profile.club_id then
      raise exception 'Solo podés consultar las categorías de tu propio club';
    end if;
    v_target_club_id := v_profile.club_id;
    if v_target_club_id is null or not public.fefutin_user_can_manage_club(v_target_club_id) then
      raise exception 'El club asociado no está habilitado';
    end if;
  else
    if p_club_id is null then
      raise exception 'Elegí un club para consultar sus categorías';
    end if;
    if not exists (select 1 from public.fefutin_clubs c where c.id = p_club_id and c.is_active = true) then
      raise exception 'El club seleccionado no está habilitado';
    end if;
    v_target_club_id := p_club_id;
  end if;

  return query
  select tc.tournament_id, tc.turn_id, tcc.tournament_category_id, tcc.status
  from public.fefutin_tournament_category_clubs tcc
  join public.fefutin_tournament_categories tc on tc.id = tcc.tournament_category_id
  where tcc.club_id = v_target_club_id;
end;
$function$


CREATE OR REPLACE FUNCTION public.get_fefutin_pending_club_tournament_requests()
 RETURNS TABLE(id uuid, club_name text, referente_name text, referente_email text, tournament_title text, turn_id uuid, turno text, category_label text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor_role text;
begin
  if public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para usar permisos de directivo.';
  end if;

  select p.role into v_actor_role
  from public.profiles p
  where p.id = auth.uid()
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'No tenés permisos para consultar solicitudes de participación';
  end if;

  return query
  select r.id, c.name, p.username, p.email, t.title, r.turn_id, tt.turno,
    coalesce(string_agg(b.name || ' · ' || cat.name, ', ' order by b.sort_order, cat.sort_order), 'Sin categorías'),
    r.requested_at
  from public.fefutin_turn_participation_requests r
  join public.fefutin_clubs c on c.id = r.club_id
  join public.tournaments t on t.id = r.tournament_id
  join public.fefutin_tournament_turns tt on tt.id = r.turn_id and tt.tournament_id = r.tournament_id
  left join public.profiles p on p.id = r.requested_by
  left join public.fefutin_tournament_category_clubs tcc
    on tcc.participation_request_id = r.id and tcc.status = 'pendiente'
  left join public.fefutin_tournament_categories tc
    on tc.id = tcc.tournament_category_id and tc.turn_id = r.turn_id
  left join public.fefutin_categories cat on cat.id = tc.category_id
  left join public.fefutin_branches b on b.id = cat.branch_id
  where r.status = 'pendiente' and c.is_active = true
  group by r.id, c.name, p.username, p.email, t.title, r.turn_id, tt.turno, r.requested_at
  order by r.requested_at asc;
end;
$function$


revoke all on function public.submit_fefutin_club_category_participation_request(uuid, uuid, uuid[], uuid) from public, anon;
grant execute on function public.submit_fefutin_club_category_participation_request(uuid, uuid, uuid[], uuid) to authenticated;
revoke all on function public.get_fefutin_my_tournament_category_statuses(uuid) from public, anon;
grant execute on function public.get_fefutin_my_tournament_category_statuses(uuid) to authenticated;

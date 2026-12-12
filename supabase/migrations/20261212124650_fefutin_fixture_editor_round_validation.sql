CREATE OR REPLACE FUNCTION public.get_fefutin_turn_competition(p_turn_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_tournament public.tournaments%rowtype;
  v_branch_name text;
  v_categories jsonb;
BEGIN
  SELECT p.* INTO v_profile
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.approval_status = 'aprobado'
    AND p.deactivated_at IS NULL;

  SELECT tt.* INTO v_turn
  FROM public.fefutin_tournament_turns tt
  WHERE tt.id = p_turn_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontro el turno seleccionado';
  END IF;

  SELECT t.* INTO v_tournament
  FROM public.tournaments t
  WHERE t.id = v_turn.tournament_id;

  SELECT b.name INTO v_branch_name
  FROM public.fefutin_branches b
  WHERE b.id = v_tournament.fefutin_branch_id;

  IF NOT coalesce(v_tournament.is_public, false)
     AND coalesce(v_profile.role, '') NOT IN ('admin', 'directivo') THEN
    RAISE EXCEPTION 'No tenes permisos para consultar esta competencia';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'tournament_category_id', tc.id,
        'category_id', cat.id,
        'name', cat.name,
        'format', tc.format,
        'status', tc.status,
        'settings', tc.settings,
        'sort_order', cat.sort_order,
        'clubs', (
          SELECT coalesce(
            jsonb_agg(
              jsonb_build_object(
                'club_id', c.id,
                'club_name', c.name,
                'logo_path', c.logo_path,
                'headquarters_address', c.headquarters_address
              ) ORDER BY c.name
            ),
            '[]'::jsonb
          )
          FROM public.fefutin_tournament_category_clubs tcc
          JOIN public.fefutin_clubs c ON c.id = tcc.club_id
          WHERE tcc.tournament_category_id = tc.id
            AND tcc.status = 'aprobado'
            AND c.is_active = true
        ),
        'rounds', (
          SELECT coalesce(
            jsonb_agg(
              jsonb_build_object(
                'round_id', r.id,
                'round_number', r.round_number,
                'status', r.status,
                'name', r.name,
                'scheduled_date', r.scheduled_date,
                'turn_journey_id', r.turn_journey_id,
                'matches', (
                  SELECT coalesce(
                    jsonb_agg(
                      jsonb_build_object(
                        'id', m.id,
                        'sort_order', m.sort_order,
                        'round_id', r.id,
                        'turn_id', v_turn.id,
                        'tournament_category_id', tc.id,
                        'category_id', cat.id,
                        'category', cat.name,
                        'categoria', cat.name,
                        'category_label', v_branch_name || ' · ' || cat.name,
                        'team1', local_club.name,
                        'team2', visitor_club.name,
                        'local_club_id', local_club.id,
                        'visitor_club_id', visitor_club.id,
                        'score1', CASE WHEN public.fefutin_match_sheets_are_valid(m.id) THEN m.local_score ELSE NULL END,
                        'score2', CASE WHEN public.fefutin_match_sheets_are_valid(m.id) THEN m.visitor_score ELSE NULL END,
                        'referee_id', m.referee_id,
                        'referee_closed', public.fefutin_match_sheets_are_valid(m.id),
                        'round', r.round_number,
                        'match_date',
                          coalesce(m.scheduled_date, r.scheduled_date),
                        'scheduled_time', m.scheduled_time,
                        'venue_address', m.venue_address,
                        'status', CASE WHEN public.fefutin_match_sheets_are_valid(m.id) THEN m.status WHEN m.status = 'finalizado' THEN 'pendiente_revision' ELSE m.status END,
                        'phase', 'normalized'
                      ) ORDER BY m.sort_order, m.scheduled_time NULLS LAST,
                                 local_club.name
                    ),
                    '[]'::jsonb
                  )
                  FROM public.fefutin_matches m
                  JOIN public.fefutin_clubs local_club
                    ON local_club.id = m.local_club_id
                  JOIN public.fefutin_clubs visitor_club
                    ON visitor_club.id = m.visitor_club_id
                  WHERE m.round_id = r.id
                )
              ) ORDER BY r.round_number
            ),
            '[]'::jsonb
          )
          FROM public.fefutin_rounds r
          WHERE r.tournament_category_id = tc.id AND (r.status <> 'borrador' OR coalesce(v_profile.role, '') IN ('admin','directivo'))
        )
      ) ORDER BY cat.sort_order, cat.name
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.fefutin_tournament_categories tc
  JOIN public.fefutin_categories cat ON cat.id = tc.category_id
  WHERE tc.turn_id = p_turn_id;

  RETURN jsonb_build_object(
    'turn_id', v_turn.id,
    'tournament_id', v_tournament.id,
    'tournament_title', v_tournament.title,
    'branch_name', v_branch_name,
    'turno', v_turn.turno,
    'turn_status', v_turn.status,
    'fixture_mode', v_turn.fixture_mode,
    'fixture_state', v_turn.fixture_state,
    'fixture_start_date', v_turn.fixture_start_date,
    'fixture_days_between', v_turn.fixture_days_between,
    'categories', v_categories
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.add_fefutin_draft_match(p_round_id uuid, p_local_club_id uuid, p_visitor_club_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_match_id uuid;
  v_order integer;
  v_local record;
  v_visitor record;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;
  if p_local_club_id is null or p_visitor_club_id is null or p_local_club_id=p_visitor_club_id then raise exception 'Elegí dos clubes diferentes'; end if;
  select * into v_round from public.fefutin_rounds where id=p_round_id for update;
  if not found or v_round.status <> 'borrador' then raise exception 'La jornada no está en edición'; end if;
  select tt.* into v_turn
  from public.fefutin_tournament_turns tt
  join public.fefutin_tournament_categories tc on tc.turn_id=tt.id
  where tc.id=v_round.tournament_category_id and tt.fixture_state='borrador'
  for update of tt;
  if not found then raise exception 'El día de competencia no tiene un fixture editable'; end if;
  if not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_local_club_id and status='aprobado')
     or not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_visitor_club_id and status='aprobado') then
    raise exception 'Los dos clubes deben estar aprobados en esta categoría';
  end if;
  if exists(select 1 from public.fefutin_matches m where m.round_id=p_round_id
    and (m.local_club_id in (p_local_club_id,p_visitor_club_id) or m.visitor_club_id in (p_local_club_id,p_visitor_club_id))) then
    raise exception 'Un club no puede jugar dos partidos en la misma jornada';
  end if;
  select * into v_local from public.fefutin_clubs where id=p_local_club_id;
  select * into v_visitor from public.fefutin_clubs where id=p_visitor_club_id;
  select coalesce(max(sort_order),0)+1 into v_order from public.fefutin_matches where round_id=p_round_id;
  insert into public.fefutin_matches(
    round_id,local_club_id,visitor_club_id,scheduled_date,venue_address,status,sort_order,
    local_name_snapshot,visitor_name_snapshot
  ) values (
    p_round_id,p_local_club_id,p_visitor_club_id,v_round.scheduled_date,
    v_local.headquarters_address,'pendiente',v_order,v_local.name,v_visitor.name
  ) returning id into v_match_id;
  return v_match_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_fefutin_draft_match(p_match_id uuid, p_local_club_id uuid, p_visitor_club_id uuid, p_sort_order integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_match public.fefutin_matches%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_turn_id uuid;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;
  select m.* into v_match from public.fefutin_matches m where m.id=p_match_id for update;
  if not found then raise exception 'No se encontró el partido'; end if;
  select r.* into v_round from public.fefutin_rounds r where r.id=v_match.round_id;
  if v_round.status <> 'borrador' then raise exception 'El partido ya no está en edición'; end if;
  select tt.id into v_turn_id from public.fefutin_tournament_turns tt
  join public.fefutin_tournament_categories tc on tc.turn_id=tt.id
  where tc.id=v_round.tournament_category_id and tt.fixture_state='borrador';
  if v_turn_id is null then raise exception 'El fixture ya no está en edición'; end if;
  if p_local_club_id=p_visitor_club_id then raise exception 'Los clubes deben ser diferentes'; end if;
  if not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_local_club_id and status='aprobado')
     or not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_visitor_club_id and status='aprobado') then
    raise exception 'Los clubes deben estar aprobados en esta categoría';
  end if;
  update public.fefutin_matches
  set local_club_id=p_local_club_id,visitor_club_id=p_visitor_club_id,
      local_name_snapshot=(select name from public.fefutin_clubs where id=p_local_club_id),
      visitor_name_snapshot=(select name from public.fefutin_clubs where id=p_visitor_club_id),
      venue_address=(select headquarters_address from public.fefutin_clubs where id=p_local_club_id),
      sort_order=coalesce(p_sort_order,sort_order),updated_at=now()
  where id=p_match_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_fefutin_turn_fixture(p_turn_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_matches integer;
  v_journeys integer;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'Solo Admin o Directivo puede publicar el fixture'; end if;
  select * into v_turn from public.fefutin_tournament_turns where id=p_turn_id for update;
  if not found or v_turn.fixture_state<>'borrador' then raise exception 'No hay un fixture pendiente de confirmación'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    where tc.turn_id=p_turn_id and tc.status='inscripcion'
      and (not exists(select 1 from public.fefutin_rounds r where r.tournament_category_id=tc.id and r.status='borrador')
        or not exists(select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id where r.tournament_category_id=tc.id and r.status='borrador'))
  ) then raise exception 'Cada categoría debe tener al menos una jornada y un partido antes de publicar'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    join public.fefutin_tournament_category_clubs tcc on tcc.tournament_category_id=tc.id and tcc.status='aprobado'
    where tc.turn_id=p_turn_id and tc.status='inscripcion'
      and not exists (
        select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id and r.status='borrador'
        where r.tournament_category_id=tc.id and (m.local_club_id=tcc.club_id or m.visitor_club_id=tcc.club_id)
      )
  ) then raise exception 'Todos los clubes aprobados deben tener al menos un partido'; end if;
  if exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_matches m on m.round_id=r.id
    cross join lateral (values (m.local_club_id),(m.visitor_club_id)) as teams(club_id)
    where tc.turn_id=p_turn_id and r.status='borrador'
    group by r.id,teams.club_id
    having count(*)>1
  ) then raise exception 'Cada club puede jugar una sola vez por jornada y categoría'; end if;
  update public.fefutin_matches m set status='programado',updated_at=now()
  from public.fefutin_rounds r join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.round_id=r.id and tc.turn_id=p_turn_id and r.status='borrador';
  update public.fefutin_rounds r set status='pendiente',updated_at=now()
  from public.fefutin_tournament_categories tc
  where tc.id=r.tournament_category_id and tc.turn_id=p_turn_id and r.status='borrador';
  update public.fefutin_turn_journeys set status='pendiente',updated_at=now()
  where turn_id=p_turn_id and status='borrador';
  update public.fefutin_tournament_categories set status='en_curso',updated_at=now()
  where turn_id=p_turn_id and status='inscripcion';
  update public.fefutin_tournament_turns set status='en_curso',fixture_state='publicado',updated_at=now()
  where id=p_turn_id;
  select count(*)::integer into v_matches from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where tc.turn_id=p_turn_id;
  select count(*)::integer into v_journeys from public.fefutin_turn_journeys where turn_id=p_turn_id;
  return jsonb_build_object('turn_id',p_turn_id,'fixture_state','publicado','matches',v_matches,'journeys',v_journeys);
end;
$function$;
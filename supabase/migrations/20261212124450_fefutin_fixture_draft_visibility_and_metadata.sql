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

CREATE OR REPLACE FUNCTION public.get_fefutin_my_next_turn_journey()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_next record;
  v_result jsonb;
begin
  select p.* into v_profile
  from public.profiles p
  where p.id = auth.uid();

  if not found
     or v_profile.role <> 'referente'
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null
     or v_profile.club_id is null then
    raise exception 'No tenes permisos para consultar la proxima jornada del club';
  end if;

  -- Puente directo: referente -> club -> inscripciones aprobadas ->
  -- categorias del turno -> rondas -> jornada general -> partidos del fixture.
  -- La fecha se lee del fixture; no se calcula ni se filtra contra la fecha actual.
  select
    j.id as turn_journey_id,
    j.turn_id,
    j.journey_number,
    j.scheduled_date,
    tt.turno,
    tt.tournament_id,
    t.title as tournament_title,
    b.name as branch_name
  into v_next
  from public.fefutin_turn_journeys j
  join public.fefutin_tournament_turns tt
    on tt.id = j.turn_id
  join public.tournaments t
    on t.id = tt.tournament_id
  join public.fefutin_branches b
    on b.id = t.fefutin_branch_id
  where exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc
      on tc.id = r.tournament_category_id
     and tc.turn_id = j.turn_id
    join public.fefutin_tournament_category_clubs tcc
      on tcc.tournament_category_id = tc.id
     and tcc.club_id = v_profile.club_id
     and tcc.status = 'aprobado'
    join public.fefutin_matches m
      on m.round_id = r.id
    where r.turn_journey_id = j.id
      and (
        m.local_club_id = v_profile.club_id
        or m.visitor_club_id = v_profile.club_id
      )
      and m.status is distinct from 'finalizado' and r.status <> 'borrador' and j.status <> 'borrador'
  )
  order by
    j.scheduled_date nulls last,
    j.journey_number,
    case tt.turno when 'Semanal' then 1 else 2 end
  limit 1;

  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'tournament_id', v_next.tournament_id,
    'tournament_title', v_next.tournament_title,
    'branch_name', v_next.branch_name,
    'turn_id', v_next.turn_id,
    'turno', v_next.turno,
    'turn_journey_id', v_next.turn_journey_id,
    'journey_number', v_next.journey_number,
    'scheduled_date', v_next.scheduled_date,
    'club_id', v_profile.club_id,
    'matches', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'round_id', r.id,
          'turn_id', v_next.turn_id,
          'turn_journey_id', v_next.turn_journey_id,
          'journey_number', v_next.journey_number,
          'match_date', v_next.scheduled_date,
          'scheduled_time', case when m.scheduled_time is null then null else to_char(m.scheduled_time, 'HH24:MI') end,
          'venue_address', coalesce(nullif(trim(m.venue_address), ''), nullif(trim(home_club.headquarters_address), '')),
          'categoria', b.name || ' · ' || cat.name,
          'category_name', cat.name,
          'team1', home_club.name,
          'team2', away_club.name,
          'score1', m.local_score,
          'score2', m.visitor_score,
          'local_logo_path', home_club.logo_path,
          'visitor_logo_path', away_club.logo_path,
          'local_address', home_club.headquarters_address,
          'visitor_address', away_club.headquarters_address,
          'referee_id', m.referee_id,
          'referee_closed', (m.status = 'finalizado' or m.referee_closed_at is not null),
          'status', m.status
        ) order by cat.sort_order, m.scheduled_time nulls last, home_club.name
      )
      from public.fefutin_matches m
      join public.fefutin_rounds r
        on r.id = m.round_id
       and r.turn_journey_id = v_next.turn_journey_id
      join public.fefutin_tournament_categories tc
        on tc.id = r.tournament_category_id
       and tc.turn_id = v_next.turn_id
      join public.fefutin_categories cat
        on cat.id = tc.category_id
      join public.fefutin_branches b
        on b.id = cat.branch_id
      join public.fefutin_tournament_category_clubs tcc
        on tcc.tournament_category_id = tc.id
       and tcc.club_id = v_profile.club_id
       and tcc.status = 'aprobado'
      join public.fefutin_clubs home_club
        on home_club.id = m.local_club_id
      join public.fefutin_clubs away_club
        on away_club.id = m.visitor_club_id
      where (
        m.local_club_id = v_profile.club_id
        or m.visitor_club_id = v_profile.club_id
      )
    ), '[]'::jsonb),
    'all_matches', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'round_id', r.id,
          'turn_id', v_next.turn_id,
          'turn_journey_id', v_next.turn_journey_id,
          'journey_number', v_next.journey_number,
          'match_date', v_next.scheduled_date,
          'scheduled_time', case when m.scheduled_time is null then null else to_char(m.scheduled_time, 'HH24:MI') end,
          'venue_address', coalesce(nullif(trim(m.venue_address), ''), nullif(trim(home_club.headquarters_address), '')),
          'categoria', b.name || ' · ' || cat.name,
          'category_name', cat.name,
          'team1', home_club.name,
          'team2', away_club.name,
          'score1', m.local_score,
          'score2', m.visitor_score,
          'local_logo_path', home_club.logo_path,
          'visitor_logo_path', away_club.logo_path,
          'local_address', home_club.headquarters_address,
          'visitor_address', away_club.headquarters_address,
          'referee_id', m.referee_id,
          'referee_closed', (m.status = 'finalizado' or m.referee_closed_at is not null),
          'status', m.status
        ) order by cat.sort_order, m.scheduled_time nulls last, home_club.name
      )
      from public.fefutin_matches m
      join public.fefutin_rounds r
        on r.id = m.round_id
       and r.turn_journey_id = v_next.turn_journey_id
      join public.fefutin_tournament_categories tc
        on tc.id = r.tournament_category_id
       and tc.turn_id = v_next.turn_id
      join public.fefutin_categories cat
        on cat.id = tc.category_id
      join public.fefutin_branches b
        on b.id = cat.branch_id
      join public.fefutin_clubs home_club
        on home_club.id = m.local_club_id
      join public.fefutin_clubs away_club
        on away_club.id = m.visitor_club_id
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;
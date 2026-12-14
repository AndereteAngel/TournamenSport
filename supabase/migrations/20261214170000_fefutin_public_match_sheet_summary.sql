-- FEFUTIN: agrega eventos de goles y sanciones a la consulta pública del torneo.
-- Solo devuelve eventos de planillas cerradas y validadas; el RPC conserva
-- la validación de torneo público o usuario admin/directivo.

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
                        'phase', 'normalized',
                        'sheet_summary', CASE
                          WHEN public.fefutin_match_sheets_are_valid(m.id) THEN jsonb_build_object(
                            'local', (
                              SELECT jsonb_build_object(
                                'observations', nullif(trim(coalesce(s.observaciones, '')), ''),
                                'events', coalesce((
                                  SELECT jsonb_agg(jsonb_build_object(
                                    'name', trim(concat_ws(' ', nullif(trim(p.nombre), ''), nullif(trim(p.apellido), ''))),
                                    'shirt_number', p.numero_camiseta,
                                    'goals', coalesce(p.goles, 0),
                                    'yellow_cards', coalesce(p.tarjetas_amarillas, 0),
                                    'red_cards', coalesce(p.tarjetas_rojas, 0),
                                    'observations', nullif(trim(coalesce(p.observaciones, '')), '')
                                  ) ORDER BY p.numero_camiseta NULLS LAST, p.apellido, p.nombre)
                                  FROM public.fefutin_match_sheet_players p
                                  WHERE p.match_sheet_id = s.id
                                    AND (coalesce(p.goles, 0) > 0 OR coalesce(p.tarjetas_amarillas, 0) > 0
                                      OR coalesce(p.tarjetas_rojas, 0) > 0
                                      OR nullif(trim(coalesce(p.observaciones, '')), '') IS NOT NULL)
                                ), '[]'::jsonb)
                              )
                              FROM public.fefutin_match_sheets s
                              WHERE s.normalized_match_id = m.id AND s.lado = 'local'
                                AND lower(trim(coalesce(s.estado, ''))) IN ('cerrada', 'cerrado')
                              LIMIT 1
                            ),
                            'visitante', (
                              SELECT jsonb_build_object(
                                'observations', nullif(trim(coalesce(s.observaciones, '')), ''),
                                'events', coalesce((
                                  SELECT jsonb_agg(jsonb_build_object(
                                    'name', trim(concat_ws(' ', nullif(trim(p.nombre), ''), nullif(trim(p.apellido), ''))),
                                    'shirt_number', p.numero_camiseta,
                                    'goals', coalesce(p.goles, 0),
                                    'yellow_cards', coalesce(p.tarjetas_amarillas, 0),
                                    'red_cards', coalesce(p.tarjetas_rojas, 0),
                                    'observations', nullif(trim(coalesce(p.observaciones, '')), '')
                                  ) ORDER BY p.numero_camiseta NULLS LAST, p.apellido, p.nombre)
                                  FROM public.fefutin_match_sheet_players p
                                  WHERE p.match_sheet_id = s.id
                                    AND (coalesce(p.goles, 0) > 0 OR coalesce(p.tarjetas_amarillas, 0) > 0
                                      OR coalesce(p.tarjetas_rojas, 0) > 0
                                      OR nullif(trim(coalesce(p.observaciones, '')), '') IS NOT NULL)
                                ), '[]'::jsonb)
                              )
                              FROM public.fefutin_match_sheets s
                              WHERE s.normalized_match_id = m.id AND s.lado = 'visitante'
                                AND lower(trim(coalesce(s.estado, ''))) IN ('cerrada', 'cerrado')
                              LIMIT 1
                            )
                          )
                          ELSE NULL
                        END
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
$function$


REVOKE ALL ON FUNCTION public.get_fefutin_turn_competition(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_fefutin_turn_competition(uuid) TO anon, authenticated;

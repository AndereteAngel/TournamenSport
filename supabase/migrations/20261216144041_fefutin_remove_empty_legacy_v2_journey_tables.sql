-- Retirar tablas V2 heredadas y vacías: el flujo vigente usa turn_journeys y matches normalizados.
DROP TABLE IF EXISTS public.fefutin_v2_turn_journey_matches;
DROP TABLE IF EXISTS public.fefutin_v2_turn_journeys;

DROP FUNCTION IF EXISTS public.fefutin_v2_validate_turn_journey_match();
DROP FUNCTION IF EXISTS public.fefutin_v2_validate_match_group_clubs();
DROP FUNCTION IF EXISTS public.fefutin_v2_validate_match_player();
DROP FUNCTION IF EXISTS public.fefutin_v2_validate_player_statistics();
DROP FUNCTION IF EXISTS public.fefutin_update_match_sheet_timestamp();

-- Retirar RPC heredadas que dependían de tablas eliminadas y no forman parte
-- del modelo normalizado actual de FEFUTIN.
DROP FUNCTION IF EXISTS public.get_fefutin_my_teams();
DROP FUNCTION IF EXISTS public.get_fefutin_tournament_clubs(uuid);
DROP FUNCTION IF EXISTS public.save_fefutin_team_roster(uuid,jsonb,boolean);
DROP FUNCTION IF EXISTS public.seed_fefutin_permanent_roster_for_tournament();
DROP FUNCTION IF EXISTS public.submit_fefutin_club_registration(text,text,text,jsonb);

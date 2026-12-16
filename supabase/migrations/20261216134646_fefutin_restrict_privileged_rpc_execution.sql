-- FEFUTIN: limitar la ejecución directa de funciones privilegiadas.
-- Las funciones de trigger solo deben ejecutarse por sus triggers, no por RPC.
REVOKE EXECUTE ON FUNCTION public.assign_fefutin_club_affiliation_number() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.fefutin_sincronizar_competencias() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.fefutin_sincronizar_inscripcion() FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_fefutin_club_approval() FROM PUBLIC, anon, authenticated, service_role;

-- Operaciones administrativas: solo sesiones autenticadas; los controles de rol
-- internos de cada función siguen siendo la autorización efectiva.
REVOKE EXECUTE ON FUNCTION public.delete_fefutin_club(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_fefutin_club(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.delete_fefutin_player(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_fefutin_player(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.reset_fefutin_referee_carnet(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_fefutin_referee_carnet(uuid) TO authenticated;

-- Permite que las políticas RLS invoquen el control de acceso a la ficha institucional.
-- La función valida internamente el usuario aprobado, el rol y/o la sesión operativa del club.
revoke all on function public.fefutin_user_can_manage_club(uuid) from public, anon;
grant execute on function public.fefutin_user_can_manage_club(uuid) to authenticated;

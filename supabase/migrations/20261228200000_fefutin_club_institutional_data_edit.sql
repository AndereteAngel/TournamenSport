-- Permite que administradores/directivos editen cualquier ficha y que cada referente edite solo su club.
-- Incluye referentes invitados validados mediante la sesión operativa existente.

drop policy if exists fefutin_clubs_select_authorized on public.fefutin_clubs;
create policy fefutin_clubs_select_authorized
on public.fefutin_clubs
for select
to authenticated
using (
  referente_user_id = (select auth.uid())
  or public.fefutin_is_manager()
  or public.fefutin_user_can_manage_club(id)
);

grant update (headquarters_address, court_type, referente_phone)
on public.fefutin_clubs to authenticated;

drop policy if exists fefutin_clubs_update_authorized on public.fefutin_clubs;
create policy fefutin_clubs_update_authorized
on public.fefutin_clubs
for update
to authenticated
using (public.fefutin_user_can_manage_club(id))
with check (public.fefutin_user_can_manage_club(id));

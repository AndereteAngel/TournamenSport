-- Permite al árbitro consultar únicamente las rondas de jornadas donde tiene partidos asignados.
-- La tabla de fotos sigue siendo fefutin_jornada_photos; rounds solo aporta la relación categoría/jornada.
grant select on table public.fefutin_rounds to authenticated;

drop policy if exists fefutin_rounds_referee_photos_select on public.fefutin_rounds;
create policy fefutin_rounds_referee_photos_select
on public.fefutin_rounds
for select
to authenticated
using (
  turn_journey_id is not null
  and public.can_referee_access_journey_photos(turn_journey_id)
);

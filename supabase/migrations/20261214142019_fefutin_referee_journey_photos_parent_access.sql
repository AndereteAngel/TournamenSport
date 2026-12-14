grant select on table public.fefutin_turn_journeys to authenticated;

drop policy if exists fefutin_turn_journeys_referee_photos_select on public.fefutin_turn_journeys;
create policy fefutin_turn_journeys_referee_photos_select
on public.fefutin_turn_journeys
for select
to authenticated
using (public.can_referee_access_journey_photos(id));

grant select on table public.fefutin_tournament_turns to authenticated;

drop policy if exists fefutin_tournament_turns_referee_photos_select on public.fefutin_tournament_turns;
create policy fefutin_tournament_turns_referee_photos_select
on public.fefutin_tournament_turns
for select
to authenticated
using (
  exists (
    select 1
    from public.fefutin_turn_journeys j
    where j.turn_id = fefutin_tournament_turns.id
      and public.can_referee_access_journey_photos(j.id)
  )
);

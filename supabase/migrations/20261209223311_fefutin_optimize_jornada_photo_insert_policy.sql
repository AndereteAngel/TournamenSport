-- Avoid per-row auth re-evaluation in the physical-photo insert policy.
begin;
drop policy if exists fefutin_jornada_photos_referee_insert on public.fefutin_jornada_photos;
create policy fefutin_jornada_photos_referee_insert
on public.fefutin_jornada_photos
for insert to authenticated
with check (
  referee_id=(select auth.uid())
  and (select public.has_fefutin_role(array['arbitro']))
  and turn_journey_id is not null
  and turn_id is not null
  and turno is not null
  and journey_number is not null
  and exists (
    select 1
    from public.fefutin_turn_journeys j
    join public.fefutin_tournament_turns tt on tt.id=j.turn_id
    where j.id=fefutin_jornada_photos.turn_journey_id
      and j.turn_id=fefutin_jornada_photos.turn_id
      and j.journey_number=fefutin_jornada_photos.journey_number
      and tt.tournament_id=fefutin_jornada_photos.tournament_id
      and tt.turno=fefutin_jornada_photos.turno
  )
  and (
    (
      document_type='general'
      and match_sheet_id is null
      and exists (
        select 1 from public.fefutin_matches m
        join public.fefutin_rounds r on r.id=m.round_id
        where r.turn_journey_id=fefutin_jornada_photos.turn_journey_id
          and m.referee_id=(select auth.uid())
      )
      and not exists (
        select 1 from public.fefutin_matches m
        join public.fefutin_rounds r on r.id=m.round_id
        where r.turn_journey_id=fefutin_jornada_photos.turn_journey_id
          and (m.status<>'finalizado' or m.referee_closed_at is null or m.referee_closed_by is distinct from m.referee_id)
      )
    )
    or
    (
      document_type='category'
      and match_sheet_id is not null
      and exists (
        select 1
        from public.fefutin_match_sheets s
        join public.fefutin_matches m on m.id=s.normalized_match_id
        join public.fefutin_rounds r on r.id=m.round_id
        where s.id=fefutin_jornada_photos.match_sheet_id
          and s.tournament_id=fefutin_jornada_photos.tournament_id
          and s.turn_id=fefutin_jornada_photos.turn_id
          and lower(trim(coalesce(s.estado,''))) in ('cerrada','cerrado')
          and r.turn_journey_id=fefutin_jornada_photos.turn_journey_id
          and m.referee_id=(select auth.uid())
          and m.status='finalizado'
          and m.referee_closed_at is not null
          and m.referee_closed_by=m.referee_id
      )
    )
  )
);
commit;
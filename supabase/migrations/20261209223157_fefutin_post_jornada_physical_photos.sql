-- Separates the digital jornada close from the later physical-photo evidence.
begin;

alter table public.fefutin_jornada_photos
  add column if not exists turn_id uuid,
  add column if not exists turno text,
  add column if not exists journey_number integer;

do $migration$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.fefutin_jornada_photos'::regclass
      and conname='fefutin_jornada_photos_turn_id_fkey'
  ) then
    alter table public.fefutin_jornada_photos
      add constraint fefutin_jornada_photos_turn_id_fkey
      foreign key (turn_id) references public.fefutin_tournament_turns(id)
      on delete set null;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.fefutin_jornada_photos'::regclass
      and conname='fefutin_jornada_photos_journey_number_positive'
  ) then
    alter table public.fefutin_jornada_photos
      add constraint fefutin_jornada_photos_journey_number_positive
      check (journey_number is null or journey_number > 0);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.fefutin_jornada_photos'::regclass
      and conname='fefutin_jornada_photos_document_link_check'
  ) then
    alter table public.fefutin_jornada_photos
      add constraint fefutin_jornada_photos_document_link_check
      check (
        (document_type='general' and match_sheet_id is null)
        or (document_type='category' and match_sheet_id is not null)
      );
  end if;
end;
$migration$;

drop policy if exists fefutin_jornada_photos_referee_insert on public.fefutin_jornada_photos;
create policy fefutin_jornada_photos_referee_insert
on public.fefutin_jornada_photos
for insert to authenticated
with check (
  referee_id=auth.uid()
  and public.has_fefutin_role(array['arbitro'])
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
        select 1
        from public.fefutin_matches m
        join public.fefutin_rounds r on r.id=m.round_id
        where r.turn_journey_id=fefutin_jornada_photos.turn_journey_id
          and m.referee_id=auth.uid()
      )
      and not exists (
        select 1
        from public.fefutin_matches m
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
          and m.referee_id=auth.uid()
          and m.status='finalizado'
          and m.referee_closed_at is not null
          and m.referee_closed_by=m.referee_id
      )
    )
  )
);

notify pgrst,'reload schema';
commit;
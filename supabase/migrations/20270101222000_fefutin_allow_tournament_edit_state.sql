alter table public.fefutin_tournament_turns
  drop constraint if exists fefutin_tournament_turns_fixture_state_check;

alter table public.fefutin_tournament_turns
  add constraint fefutin_tournament_turns_fixture_state_check
  check (fixture_state = any (array['inscripcion'::text, 'borrador'::text, 'publicado'::text, 'edicion'::text]));

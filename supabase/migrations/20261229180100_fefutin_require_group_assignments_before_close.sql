
create or replace function public.guard_fefutin_group_assignments_before_fixture_close()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.status = 'inscripcion'
     and old.fixture_state = 'inscripcion'
     and (new.status <> 'inscripcion' or new.fixture_state <> 'inscripcion') then
    if exists (
      select 1
      from public.fefutin_tournament_categories tc
      join public.fefutin_tournament_category_clubs tcc
        on tcc.tournament_category_id = tc.id and tcc.status = 'aprobado'
      where tc.turn_id = old.id
        and tc.status = 'inscripcion'
        and tc.format = 'groups'
        and (
          not (coalesce(tc.settings, '{}'::jsonb)->'groupAssignments' ? tcc.club_id::text)
          or nullif(tc.settings->'groupAssignments'->>tcc.club_id::text, '') is null
          or (tc.settings->'groupAssignments'->>tcc.club_id::text) !~ '^[0-9]+$'
          or (tc.settings->'groupAssignments'->>tcc.club_id::text)::integer < 1
          or (tc.settings->'groupAssignments'->>tcc.club_id::text)::integer >
             coalesce(nullif(tc.settings->>'numGroups','')::integer, 0)
        )
    ) then
      raise exception 'Antes de cerrar la inscripción, asigná todos los clubes aprobados a un grupo en cada categoría con formato de grupos.';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_fefutin_group_assignments_before_fixture_close
on public.fefutin_tournament_turns;

create trigger trg_fefutin_group_assignments_before_fixture_close
before update of status, fixture_state
on public.fefutin_tournament_turns
for each row
execute function public.guard_fefutin_group_assignments_before_fixture_close();

revoke all on function public.guard_fefutin_group_assignments_before_fixture_close() from public;
revoke all on function public.guard_fefutin_group_assignments_before_fixture_close() from anon;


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
        and case
          when coalesce(tc.settings->'groupAssignments'->>tcc.club_id::text, '') ~ '^[0-9]+$'
          then (tc.settings->'groupAssignments'->>tcc.club_id::text)::integer < 1
            or (tc.settings->'groupAssignments'->>tcc.club_id::text)::integer >
               coalesce(nullif(tc.settings->>'numGroups','')::integer, 0)
          else true
        end
    ) then
      raise exception 'Antes de cerrar la inscripción, asigná todos los clubes aprobados a un grupo en cada categoría con formato de grupos.';
    end if;
  end if;
  return new;
end;
$function$;

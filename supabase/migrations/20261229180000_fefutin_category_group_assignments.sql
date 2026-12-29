create or replace function public.set_fefutin_category_group_assignments(
  p_category_id uuid,
  p_assignments jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_num_groups integer;
  v_invalid_count integer;
  v_saved jsonb;
begin
  if public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para configurar grupos.';
  end if;
  select p.* into v_profile from public.profiles p
  where p.id = auth.uid() and p.approval_status = 'aprobado' and p.deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'Solo Admin o Directivo aprobado puede configurar los grupos.';
  end if;
  if jsonb_typeof(coalesce(p_assignments, '{}'::jsonb)) <> 'object' then
    raise exception 'La asignación de grupos no tiene un formato válido.';
  end if;
  select tc.* into v_category from public.fefutin_tournament_categories tc
  where tc.id = p_category_id for update;
  if not found then raise exception 'No se encontró la categoría.'; end if;
  if not exists (select 1 from public.fefutin_tournament_turns tt
    where tt.id = v_category.turn_id and tt.status = 'inscripcion' and tt.fixture_state = 'inscripcion')
    or v_category.status <> 'inscripcion' then
    raise exception 'Los grupos solo se pueden modificar mientras la inscripción está abierta.';
  end if;
  if v_category.format <> 'groups' then raise exception 'Esta categoría no utiliza formato de grupos.'; end if;
  v_num_groups := nullif(v_category.settings->>'numGroups','')::integer;
  if v_num_groups is null or v_num_groups < 2 or v_num_groups > 32 then
    raise exception 'La categoría no tiene una cantidad de grupos válida.';
  end if;
  select count(*) into v_invalid_count
  from jsonb_each_text(coalesce(p_assignments, '{}'::jsonb)) a
  where a.key !~* '^[0-9a-f-]{36}$' or a.value !~ '^[0-9]+$'
     or a.value::integer < 1 or a.value::integer > v_num_groups
     or not exists (select 1 from public.fefutin_tournament_category_clubs tcc
       where tcc.tournament_category_id = p_category_id and tcc.club_id = a.key::uuid and tcc.status = 'aprobado');
  if v_invalid_count > 0 then raise exception 'Hay clubes o números de grupo que no pertenecen a esta categoría.'; end if;
  v_saved := coalesce(v_category.settings->'groupAssignments', '{}'::jsonb) || coalesce(p_assignments, '{}'::jsonb);
  update public.fefutin_tournament_categories
  set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{groupAssignments}', v_saved, true), updated_at = now()
  where id = p_category_id;
  return jsonb_build_object('category_id', p_category_id, 'assignments', v_saved);
end;
$function$;
revoke all on function public.set_fefutin_category_group_assignments(uuid,jsonb) from public;
revoke all on function public.set_fefutin_category_group_assignments(uuid,jsonb) from anon;
grant execute on function public.set_fefutin_category_group_assignments(uuid,jsonb) to authenticated;

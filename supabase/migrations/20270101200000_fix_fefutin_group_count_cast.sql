-- Fix JSONB key cast precedence in the group-aware fixture generator.
-- Cast the extracted numGroups value, not the literal JSON key name.
do $fix$
declare
  v_definition text;
  v_fixed text;
begin
  v_definition := pg_get_functiondef('public.generate_fefutin_turn_fixtures(uuid,date,integer)'::regprocedure);
  v_fixed := replace(
    v_definition,
    'tc.settings->>''numGroups''::integer',
    '(tc.settings->>''numGroups'')::integer'
  );
  if v_fixed = v_definition then
    if position('(tc.settings->>''numGroups'')::integer' in v_definition) > 0 then
      return;
    end if;
    raise exception 'Expected numGroups cast expression was not found.';
  end if;
  execute v_fixed;
end
$fix$;

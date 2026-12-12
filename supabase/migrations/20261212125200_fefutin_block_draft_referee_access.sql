do $$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('public.assign_fefutin_referee_to_turn_journey(uuid,uuid)'::regprocedure);
  v_definition := replace(
    v_definition,
    'where j.id = p_turn_journey_id',
    'where j.id = p_turn_journey_id and j.status <> ''borrador'''
  );
  execute v_definition;

  v_definition := pg_get_functiondef('public.get_fefutin_match_sheet_roster(uuid)'::regprocedure);
  v_definition := replace(
    v_definition,
    'where r.id = v_match.round_id;',
    'where r.id = v_match.round_id and r.status <> ''borrador'';'
  );
  execute v_definition;
end;
$$;

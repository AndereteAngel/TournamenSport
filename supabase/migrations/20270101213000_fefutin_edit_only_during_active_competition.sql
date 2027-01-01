CREATE OR REPLACE FUNCTION public.begin_fefutin_turn_edit(p_turn_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_protected integer;
begin
  if public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para editar el torneo.';
  end if;
  select * into v_profile from public.profiles
  where id = auth.uid() and approval_status = 'aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'Solo Admin o Directivo aprobado puede editar el torneo.';
  end if;

  select * into v_turn from public.fefutin_tournament_turns
  where id = p_turn_id for update;
  if not found or v_turn.fixture_state <> 'publicado'
     or v_turn.status <> 'en_curso' then
    raise exception 'Solo se puede editar un torneo publicado o en competencia.';
  end if;

  select count(*)::integer into v_protected
  from public.fefutin_matches m
  join public.fefutin_rounds r on r.id = m.round_id
  join public.fefutin_tournament_categories tc on tc.id = r.tournament_category_id
  where tc.turn_id = p_turn_id
    and (m.referee_closed_at is not null
      or m.local_score is not null or m.visitor_score is not null
      or public.fefutin_match_sheets_are_valid(m.id));

  update public.fefutin_tournament_turns
  set fixture_state = 'edicion', updated_at = now()
  where id = p_turn_id;

  return jsonb_build_object('turn_id', p_turn_id, 'fixture_state', 'edicion',
    'protected_matches', v_protected);
end;
$function$


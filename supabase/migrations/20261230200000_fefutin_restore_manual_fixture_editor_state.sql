-- Restore the fixture editor state to the competition screen.
create or replace function public.get_fefutin_turn_fixture_state(p_turn_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_is_public boolean;
begin
  select * into v_profile
  from public.profiles
  where id = auth.uid()
    and approval_status = 'aprobado'
    and deactivated_at is null;

  select * into v_turn
  from public.fefutin_tournament_turns
  where id = p_turn_id;

  if not found then
    raise exception 'No se encontró el día de competencia';
  end if;

  select t.is_public into v_is_public
  from public.tournaments t
  where t.id = v_turn.tournament_id;

  if not coalesce(v_is_public, false)
     and coalesce(v_profile.role, '') not in ('admin', 'directivo') then
    raise exception 'No tenés permisos para consultar el estado del fixture';
  end if;

  return jsonb_build_object(
    'turn_status', v_turn.status,
    'fixture_mode', v_turn.fixture_mode,
    'fixture_state', v_turn.fixture_state,
    'fixture_start_date', v_turn.fixture_start_date,
    'fixture_days_between', v_turn.fixture_days_between
  );
end;
$function$;

revoke all on function public.get_fefutin_turn_fixture_state(uuid) from public, anon;
grant execute on function public.get_fefutin_turn_fixture_state(uuid) to authenticated, anon;

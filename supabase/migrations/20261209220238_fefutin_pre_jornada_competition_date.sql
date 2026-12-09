-- Permite al directivo fijar una fecha manual para toda una jornada,
-- conservando su día de competencia y su numeración.
create or replace function public.set_fefutin_turn_journey_date(
  p_turn_journey_id uuid,
  p_scheduled_date date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_match_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Tenés que iniciar sesión para modificar la fecha';
  end if;

  select p.* into v_profile
  from public.profiles p
  where p.id = auth.uid()
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if not found or coalesce(v_profile.role, '') not in ('admin', 'directivo') then
    raise exception 'Solo Admin o Directivo aprobado puede modificar la fecha de competencia';
  end if;

  if p_scheduled_date is null then
    raise exception 'Seleccioná una fecha de competencia';
  end if;

  if not exists (
    select 1 from public.fefutin_turn_journeys j
    where j.id = p_turn_journey_id
  ) then
    raise exception 'La jornada seleccionada ya no existe';
  end if;

  select count(*)::integer
  into v_match_count
  from public.fefutin_matches m
  join public.fefutin_rounds r on r.id = m.round_id
  where r.turn_journey_id = p_turn_journey_id;

  if v_match_count = 0 then
    raise exception 'La jornada no tiene partidos para actualizar';
  end if;

  update public.fefutin_turn_journeys
  set scheduled_date = p_scheduled_date, updated_at = now()
  where id = p_turn_journey_id;

  update public.fefutin_rounds
  set scheduled_date = p_scheduled_date, updated_at = now()
  where turn_journey_id = p_turn_journey_id;

  update public.fefutin_matches m
  set scheduled_date = p_scheduled_date, updated_at = now()
  from public.fefutin_rounds r
  where m.round_id = r.id
    and r.turn_journey_id = p_turn_journey_id;

  return v_match_count;
end;
$function$;

revoke all on function public.set_fefutin_turn_journey_date(uuid, date) from public, anon;
grant execute on function public.set_fefutin_turn_journey_date(uuid, date) to authenticated;
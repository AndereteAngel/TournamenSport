
create or replace function public.referee_close_normalized_journey_from_sheet(p_turn_journey_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_journey public.fefutin_turn_journeys%rowtype;
  v_match record;
  v_match_count integer := 0;
  v_closed_count integer := 0;
begin
  select p.* into v_profile from public.profiles p
  where p.id = auth.uid() and p.approval_status = 'aprobado'
    and p.deactivated_at is null and p.role = 'arbitro';
  if not found then raise exception 'Se requiere un árbitro aprobado para cerrar la jornada'; end if;

  select j.* into v_journey from public.fefutin_turn_journeys j
  where j.id = p_turn_journey_id for update;
  if not found then raise exception 'No se encontró la jornada seleccionada'; end if;
  if v_journey.status = 'finalizado' then raise exception 'La jornada ya está cerrada'; end if;

  select count(*)::integer into v_match_count
  from public.fefutin_matches m join public.fefutin_rounds r on r.id = m.round_id
  where r.turn_journey_id = p_turn_journey_id;
  if v_match_count = 0 then raise exception 'La jornada no tiene partidos para cerrar'; end if;

  if exists (
    select 1 from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    where r.turn_journey_id = p_turn_journey_id
      and m.referee_id is distinct from auth.uid()
  ) then raise exception 'Todos los partidos de la jornada deben estar designados a tu usuario'; end if;

  for v_match in
    select m.id, m.status, m.referee_closed_at
    from public.fefutin_matches m join public.fefutin_rounds r on r.id = m.round_id
    where r.turn_journey_id = p_turn_journey_id order by m.id for update of m
  loop
    if v_match.status = 'finalizado' and v_match.referee_closed_at is not null
       and public.fefutin_match_sheets_are_valid(v_match.id) then
      v_closed_count := v_closed_count + 1;
    else
      perform public.referee_close_normalized_match_from_sheet(v_match.id);
      v_closed_count := v_closed_count + 1;
    end if;
  end loop;

  if v_closed_count <> v_match_count or exists (
    select 1 from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    where r.turn_journey_id = p_turn_journey_id
      and not public.fefutin_match_sheets_are_valid(m.id)
  ) then raise exception 'No se pudo validar el cierre de todos los partidos de la jornada'; end if;

  update public.fefutin_rounds set status = 'finalizado', updated_at = now()
  where turn_journey_id = p_turn_journey_id;
  update public.fefutin_turn_journeys set status = 'finalizado', updated_at = now()
  where id = p_turn_journey_id;

  return jsonb_build_object('turn_journey_id', p_turn_journey_id,
    'journey_number', v_journey.journey_number, 'status', 'finalizado',
    'matches_closed', v_closed_count);
end;
$function$;

revoke execute on function public.referee_close_normalized_journey_from_sheet(uuid) from public, anon;
grant execute on function public.referee_close_normalized_journey_from_sheet(uuid) to authenticated;

create or replace function public.prevent_closed_fefutin_journey_changes()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_journey_id uuid; v_journey_status text;
begin
  if coalesce(current_setting('app.fefutin_tournament_delete', true), '') = 'authorized' then
    if tg_op = 'DELETE' then return old; end if; return new;
  end if;

  if tg_table_name = 'fefutin_turn_journeys' then
    if old.status = 'finalizado' then raise exception 'La jornada está finalizada y no admite modificaciones.'; end if;
    if tg_op = 'DELETE' then return old; end if; return new;
  end if;

  if tg_table_name = 'fefutin_rounds' then
    if tg_op in ('UPDATE','DELETE') then
      select j.status into v_journey_status from public.fefutin_turn_journeys j where j.id = old.turn_journey_id;
      if v_journey_status = 'finalizado' then raise exception 'La jornada está finalizada: no se pueden modificar sus categorías ni rondas.'; end if;
    end if;
    if tg_op in ('INSERT','UPDATE') then
      select j.status into v_journey_status from public.fefutin_turn_journeys j where j.id = new.turn_journey_id;
      if v_journey_status = 'finalizado' then raise exception 'La jornada está finalizada: no se pueden agregar ni modificar rondas.'; end if;
    end if;
  elsif tg_table_name = 'fefutin_matches' then
    if tg_op in ('UPDATE','DELETE') then
      select r.turn_journey_id into v_journey_id from public.fefutin_rounds r where r.id = old.round_id;
      select j.status into v_journey_status from public.fefutin_turn_journeys j where j.id = v_journey_id;
      if v_journey_status = 'finalizado' then raise exception 'La jornada está finalizada: sus partidos no admiten modificaciones.'; end if;
    end if;
    if tg_op in ('INSERT','UPDATE') then
      select r.turn_journey_id into v_journey_id from public.fefutin_rounds r where r.id = new.round_id;
      select j.status into v_journey_status from public.fefutin_turn_journeys j where j.id = v_journey_id;
      if v_journey_status = 'finalizado' then raise exception 'La jornada está finalizada: no se pueden agregar ni modificar partidos.'; end if;
    end if;
  end if;

  if tg_op = 'DELETE' then return old; end if; return new;
end;
$function$;

drop trigger if exists fefutin_journey_immutable_after_close on public.fefutin_turn_journeys;
create trigger fefutin_journey_immutable_after_close before update or delete
on public.fefutin_turn_journeys for each row execute function public.prevent_closed_fefutin_journey_changes();

drop trigger if exists fefutin_rounds_immutable_after_journey_close on public.fefutin_rounds;
create trigger fefutin_rounds_immutable_after_journey_close before insert or update or delete
on public.fefutin_rounds for each row execute function public.prevent_closed_fefutin_journey_changes();

drop trigger if exists fefutin_matches_immutable_after_journey_close on public.fefutin_matches;
create trigger fefutin_matches_immutable_after_journey_close before insert or update or delete
on public.fefutin_matches for each row execute function public.prevent_closed_fefutin_journey_changes();

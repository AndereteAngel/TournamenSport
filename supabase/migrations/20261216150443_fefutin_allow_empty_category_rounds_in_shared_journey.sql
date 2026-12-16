CREATE OR REPLACE FUNCTION public.referee_close_normalized_journey_from_sheet(p_turn_journey_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_journey public.fefutin_turn_journeys%rowtype;
  v_match_count integer := 0;
  v_pending_category text;
begin
  select p.* into v_profile
  from public.profiles p
  where p.id = auth.uid()
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null
    and p.role = 'arbitro';

  if not found then
    raise exception 'Se requiere un árbitro aprobado para cerrar la jornada';
  end if;

  select j.* into v_journey
  from public.fefutin_turn_journeys j
  where j.id = p_turn_journey_id
  for update;

  if not found then
    raise exception 'No se encontró la jornada seleccionada';
  end if;

  if v_journey.status = 'finalizada' then
    raise exception 'La jornada ya está cerrada';
  end if;

  perform 1
  from public.fefutin_matches m
  join public.fefutin_rounds r on r.id = m.round_id
  where r.turn_journey_id = p_turn_journey_id
  order by m.id
  for update of m;

  select count(*)::integer into v_match_count
  from public.fefutin_matches m
  join public.fefutin_rounds r on r.id = m.round_id
  where r.turn_journey_id = p_turn_journey_id;

  if v_match_count = 0 then
    raise exception 'La jornada no tiene partidos para cerrar';
  end if;

  if exists (
    select 1
    from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    where r.turn_journey_id = p_turn_journey_id
      and m.referee_id is distinct from auth.uid()
  ) then
    raise exception 'Todos los partidos de la jornada deben estar designados a tu usuario';
  end if;

  select coalesce(cat.name, 'Categoría sin nombre') || ' · ' ||
         coalesce(lc.name, 'Local') || ' vs. ' || coalesce(vc.name, 'Visitante')
    into v_pending_category
  from public.fefutin_matches m
  join public.fefutin_rounds r on r.id = m.round_id
  join public.fefutin_tournament_categories tc on tc.id = r.tournament_category_id
  join public.fefutin_categories cat on cat.id = tc.category_id
  left join public.fefutin_clubs lc on lc.id = m.local_club_id
  left join public.fefutin_clubs vc on vc.id = m.visitor_club_id
  where r.turn_journey_id = p_turn_journey_id
    and (
      m.status is distinct from 'finalizado'
      or m.referee_closed_at is null
      or m.referee_closed_by is distinct from m.referee_id
      or not public.fefutin_match_sheets_are_valid(m.id)
    )
  order by cat.name, m.id
  limit 1;

  if v_pending_category is not null then
    raise exception 'Primero cerrá la planilla de categoría: %', v_pending_category;
  end if;

  update public.fefutin_rounds
  set status = 'finalizada',
      updated_at = now()
  where turn_journey_id = p_turn_journey_id;

  update public.fefutin_turn_journeys
  set status = 'finalizada',
      updated_at = now()
  where id = p_turn_journey_id;

  return jsonb_build_object(
    'turn_journey_id', p_turn_journey_id,
    'journey_number', v_journey.journey_number,
    'status', 'finalizada',
    'matches_closed', v_match_count
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prepare_fefutin_turn_fixture(p_turn_id uuid, p_mode text, p_start_date date DEFAULT NULL::date, p_days_between integer DEFAULT 7)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_result jsonb;
begin
  select * into v_profile from public.profiles
  where id = auth.uid() and approval_status = 'aprobado' and deactivated_at is null;

  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'Solo Admin o Directivo aprobado puede cerrar inscripciones y configurar el fixture';
  end if;
  if p_mode not in ('automatico','semiautomatico','manual') then
    raise exception 'Seleccioná una modalidad válida de fixture';
  end if;
  if p_mode in ('automatico','semiautomatico') and p_start_date is null then
    raise exception 'Seleccioná la fecha de inicio del torneo';
  end if;
  if p_mode in ('automatico','semiautomatico')
     and (p_days_between is null or p_days_between < 1 or p_days_between > 60) then
    raise exception 'La frecuencia debe estar entre 1 y 60 días';
  end if;

  select * into v_turn from public.fefutin_tournament_turns
  where id = p_turn_id for update;
  if not found then raise exception 'No se encontró el día de competencia'; end if;
  if v_turn.status <> 'inscripcion' or v_turn.fixture_state <> 'inscripcion' then
    raise exception 'Las inscripciones de este día ya fueron cerradas o el fixture ya fue configurado';
  end if;
  if not exists (
    select 1 from public.fefutin_tournament_categories tc
    where tc.turn_id = p_turn_id and tc.status = 'inscripcion'
  ) then raise exception 'Este día no tiene categorías abiertas'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    left join public.fefutin_tournament_category_clubs tcc
      on tcc.tournament_category_id = tc.id and tcc.status = 'aprobado'
    where tc.turn_id = p_turn_id and tc.status = 'inscripcion'
    group by tc.id
    having count(tcc.club_id) < 2
  ) then raise exception 'Cada categoría necesita al menos dos clubes aprobados'; end if;

  if exists (
    select 1 from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id = r.tournament_category_id
    where tc.turn_id = p_turn_id
  ) then raise exception 'Este día ya tiene jornadas generadas'; end if;

  if p_mode = 'automatico' then
    v_result := public.generate_fefutin_turn_fixtures(p_turn_id,p_start_date,p_days_between);
    update public.fefutin_tournament_turns
      set fixture_mode=p_mode, fixture_state='publicado',
          fixture_start_date=p_start_date, fixture_days_between=p_days_between,
          registration_closed_at=now(), updated_at=now()
    where id=p_turn_id;
    return v_result || jsonb_build_object('fixture_mode',p_mode,'fixture_state','publicado');
  elsif p_mode = 'semiautomatico' then
    v_result := public.generate_fefutin_turn_fixtures(p_turn_id,p_start_date,p_days_between);
    update public.fefutin_turn_journeys
      set status='borrador', updated_at=now()
    where turn_id=p_turn_id;
    update public.fefutin_rounds r
      set status='borrador', updated_at=now()
    from public.fefutin_tournament_categories tc
    where tc.id=r.tournament_category_id and tc.turn_id=p_turn_id;
    update public.fefutin_matches m
      set status='pendiente', updated_at=now()
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    where m.round_id=r.id and tc.turn_id=p_turn_id;
    update public.fefutin_tournament_categories
      set status='inscripcion', updated_at=now()
    where turn_id=p_turn_id;
    update public.fefutin_tournament_turns
      set status='suspendida', fixture_mode=p_mode, fixture_state='borrador',
          fixture_start_date=p_start_date, fixture_days_between=p_days_between,
          registration_closed_at=now(), updated_at=now()
    where id=p_turn_id;
    return v_result || jsonb_build_object('fixture_mode',p_mode,'fixture_state','borrador');
  else
    update public.fefutin_tournament_turns
      set status='suspendida', fixture_mode=p_mode, fixture_state='borrador',
          registration_closed_at=now(), updated_at=now()
    where id=p_turn_id;
    return jsonb_build_object('turn_id',p_turn_id,'fixture_mode',p_mode,'fixture_state','borrador','journeys_generated',0,'matches_generated',0);
  end if;
end;
$function$;
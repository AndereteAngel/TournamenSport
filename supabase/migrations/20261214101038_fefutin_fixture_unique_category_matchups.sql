-- Enforce unique unordered matchups per category and ensure every shared journey has each active category.
CREATE OR REPLACE FUNCTION public.enforce_fefutin_unique_category_matchup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_new_category_id uuid;
  v_old_category_id uuid;
  v_lock_category_id uuid;
begin
  select r.tournament_category_id
    into v_new_category_id
  from public.fefutin_rounds r
  where r.id = new.round_id;

  if v_new_category_id is null then
    raise exception 'No se encontró la categoría del partido.';
  end if;

  if new.local_club_id is null or new.visitor_club_id is null
     or new.local_club_id = new.visitor_club_id then
    raise exception 'Elegí dos clubes diferentes para el cruce.';
  end if;

  if tg_op = 'UPDATE' then
    select r.tournament_category_id
      into v_old_category_id
    from public.fefutin_rounds r
    where r.id = old.round_id;
  end if;

  -- Serialize all writes for the affected category/categories so two
  -- concurrent requests cannot save the same unordered pair.
  for v_lock_category_id in
    select distinct category_id
    from unnest(array[v_new_category_id, v_old_category_id]) as ids(category_id)
    where category_id is not null
    order by category_id
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_lock_category_id::text, 0)
    );
  end loop;

  if exists (
    select 1
    from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    where r.tournament_category_id = v_new_category_id
      and m.id is distinct from new.id
      and least(m.local_club_id, m.visitor_club_id) = least(new.local_club_id, new.visitor_club_id)
      and greatest(m.local_club_id, m.visitor_club_id) = greatest(new.local_club_id, new.visitor_club_id)
  ) then
    raise exception 'Ese cruce ya está registrado en esta categoría. No se puede repetir, aunque cambie la localía.';
  end if;

  return new;
end;
$function$

revoke all on function public.enforce_fefutin_unique_category_matchup() from public, anon, authenticated;
drop trigger if exists fefutin_matches_unique_category_matchup on public.fefutin_matches;
CREATE TRIGGER fefutin_matches_unique_category_matchup BEFORE INSERT OR UPDATE ON fefutin_matches FOR EACH ROW EXECUTE FUNCTION enforce_fefutin_unique_category_matchup();

CREATE OR REPLACE FUNCTION public.ensure_fefutin_turn_journey_categories(p_turn_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_inserted integer;
begin
  insert into public.fefutin_rounds (
    tournament_category_id,
    turn_journey_id,
    round_number,
    name,
    scheduled_date,
    status
  )
  select
    tc.id,
    tj.id,
    tj.journey_number,
    'Jornada ' || tj.journey_number::text,
    tj.scheduled_date,
    case when tj.status = 'borrador' then 'borrador' else 'pendiente' end
  from public.fefutin_tournament_categories tc
  join public.fefutin_turn_journeys tj on tj.turn_id = tc.turn_id
  where tc.turn_id = p_turn_id
    and tc.status in ('inscripcion', 'en_curso')
    and not exists (
      select 1
      from public.fefutin_rounds r
      where r.tournament_category_id = tc.id
        and r.turn_journey_id = tj.id
    );

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$function$

revoke all on function public.ensure_fefutin_turn_journey_categories(uuid) from public, anon, authenticated;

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
  select * into v_profile
  from public.profiles
  where id = auth.uid()
    and approval_status = 'aprobado'
    and deactivated_at is null;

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

  select * into v_turn
  from public.fefutin_tournament_turns
  where id = p_turn_id
  for update;

  if not found then
    raise exception 'No se encontró el día de competencia';
  end if;
  if v_turn.status <> 'inscripcion' or v_turn.fixture_state <> 'inscripcion' then
    raise exception 'Las inscripciones de este día ya fueron cerradas o el fixture ya fue configurado';
  end if;
  if not exists (
    select 1
    from public.fefutin_tournament_categories tc
    where tc.turn_id = p_turn_id and tc.status = 'inscripcion'
  ) then
    raise exception 'Este día no tiene categorías abiertas';
  end if;
  if exists (
    select 1
    from public.fefutin_tournament_categories tc
    left join public.fefutin_tournament_category_clubs tcc
      on tcc.tournament_category_id = tc.id and tcc.status = 'aprobado'
    where tc.turn_id = p_turn_id and tc.status = 'inscripcion'
    group by tc.id
    having count(tcc.club_id) < 2
  ) then
    raise exception 'Cada categoría necesita al menos dos clubes aprobados';
  end if;
  if exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id = r.tournament_category_id
    where tc.turn_id = p_turn_id
  ) then
    raise exception 'Este día ya tiene jornadas generadas';
  end if;

  if p_mode = 'automatico' then
    v_result := public.generate_fefutin_turn_fixtures(p_turn_id, p_start_date, p_days_between);
    perform public.ensure_fefutin_turn_journey_categories(p_turn_id);

    update public.fefutin_tournament_turns
    set fixture_mode = p_mode,
        fixture_state = 'publicado',
        fixture_start_date = p_start_date,
        fixture_days_between = p_days_between,
        registration_closed_at = now(),
        updated_at = now()
    where id = p_turn_id;

    return v_result || jsonb_build_object('fixture_mode', p_mode, 'fixture_state', 'publicado');

  elsif p_mode = 'semiautomatico' then
    v_result := public.generate_fefutin_turn_fixtures(p_turn_id, p_start_date, p_days_between);
    perform public.ensure_fefutin_turn_journey_categories(p_turn_id);

    update public.fefutin_turn_journeys
    set status = 'borrador', updated_at = now()
    where turn_id = p_turn_id;

    update public.fefutin_rounds r
    set status = 'borrador', updated_at = now()
    from public.fefutin_tournament_categories tc
    where tc.id = r.tournament_category_id and tc.turn_id = p_turn_id;

    update public.fefutin_matches m
    set status = 'pendiente', updated_at = now()
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id = r.tournament_category_id
    where m.round_id = r.id and tc.turn_id = p_turn_id;

    update public.fefutin_tournament_categories
    set status = 'inscripcion', updated_at = now()
    where turn_id = p_turn_id;

    update public.fefutin_tournament_turns
    set status = 'suspendida',
        fixture_mode = p_mode,
        fixture_state = 'borrador',
        fixture_start_date = p_start_date,
        fixture_days_between = p_days_between,
        registration_closed_at = now(),
        updated_at = now()
    where id = p_turn_id;

    return v_result || jsonb_build_object('fixture_mode', p_mode, 'fixture_state', 'borrador');

  else
    update public.fefutin_tournament_turns
    set status = 'suspendida',
        fixture_mode = p_mode,
        fixture_state = 'borrador',
        registration_closed_at = now(),
        updated_at = now()
    where id = p_turn_id;

    return jsonb_build_object(
      'turn_id', p_turn_id,
      'fixture_mode', p_mode,
      'fixture_state', 'borrador',
      'journeys_generated', 0,
      'matches_generated', 0
    );
  end if;
end;
$function$

revoke all on function public.prepare_fefutin_turn_fixture(uuid,text,date,integer) from public;
grant execute on function public.prepare_fefutin_turn_fixture(uuid,text,date,integer) to authenticated;

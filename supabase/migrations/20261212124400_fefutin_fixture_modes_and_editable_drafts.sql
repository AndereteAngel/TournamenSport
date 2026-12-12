
alter table public.fefutin_tournament_turns
  add column if not exists fixture_mode text,
  add column if not exists fixture_state text not null default 'inscripcion',
  add column if not exists fixture_start_date date,
  add column if not exists fixture_days_between integer,
  add column if not exists registration_closed_at timestamptz;
alter table public.fefutin_turn_journeys drop constraint if exists fefutin_turn_journeys_status_check;
alter table public.fefutin_turn_journeys add constraint fefutin_turn_journeys_status_check
  check (status = any (array['borrador','pendiente','en_curso','finalizada','suspendida']));
alter table public.fefutin_rounds drop constraint if exists fefutin_rounds_status_check;
alter table public.fefutin_rounds add constraint fefutin_rounds_status_check
  check (status = any (array['borrador','pendiente','en_curso','finalizada','suspendida']));
alter table public.fefutin_matches add column if not exists sort_order integer not null default 0;
alter table public.fefutin_tournament_turns drop constraint if exists fefutin_tournament_turns_fixture_mode_check;
alter table public.fefutin_tournament_turns add constraint fefutin_tournament_turns_fixture_mode_check
  check (fixture_mode is null or fixture_mode = any (array['automatico','semiautomatico','manual']));
alter table public.fefutin_tournament_turns drop constraint if exists fefutin_tournament_turns_fixture_state_check;
alter table public.fefutin_tournament_turns add constraint fefutin_tournament_turns_fixture_state_check
  check (fixture_state = any (array['inscripcion','borrador','publicado']));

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

CREATE OR REPLACE FUNCTION public.add_fefutin_draft_journey(p_turn_id uuid, p_scheduled_date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_number integer;
  v_journey_id uuid;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'No tenés permisos para modificar el fixture';
  end if;
  if p_scheduled_date is null then raise exception 'Seleccioná la fecha de la jornada'; end if;
  select * into v_turn from public.fefutin_tournament_turns where id=p_turn_id for update;
  if not found or v_turn.fixture_state <> 'borrador' or v_turn.fixture_mode not in ('manual','semiautomatico') then
    raise exception 'El fixture no admite nuevas jornadas en este estado';
  end if;
  select coalesce(max(journey_number),0)+1 into v_number
  from public.fefutin_turn_journeys where turn_id=p_turn_id;
  insert into public.fefutin_turn_journeys(turn_id,journey_number,scheduled_date,status)
  values(p_turn_id,v_number,p_scheduled_date,'borrador') returning id into v_journey_id;

  insert into public.fefutin_rounds(tournament_category_id,turn_journey_id,round_number,name,scheduled_date,status)
  select tc.id,v_journey_id,v_number,'Jornada '||v_number::text,p_scheduled_date,'borrador'
  from public.fefutin_tournament_categories tc
  where tc.turn_id=p_turn_id and tc.status='inscripcion';
  return v_journey_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_fefutin_draft_match(p_round_id uuid, p_local_club_id uuid, p_visitor_club_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_match_id uuid;
  v_order integer;
  v_local record;
  v_visitor record;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;
  if p_local_club_id is null or p_visitor_club_id is null or p_local_club_id=p_visitor_club_id then raise exception 'Elegí dos clubes diferentes'; end if;
  select * into v_round from public.fefutin_rounds where id=p_round_id for update;
  if not found or v_round.status <> 'borrador' then raise exception 'La jornada no está en edición'; end if;
  select tt.* into v_turn
  from public.fefutin_tournament_turns tt
  join public.fefutin_tournament_categories tc on tc.turn_id=tt.id
  where tc.id=v_round.tournament_category_id and tt.fixture_state='borrador'
  for update of tt;
  if not found then raise exception 'El día de competencia no tiene un fixture editable'; end if;
  if not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_local_club_id and status='aprobado')
     or not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_visitor_club_id and status='aprobado') then
    raise exception 'Los dos clubes deben estar aprobados en esta categoría';
  end if;
  if exists(select 1 from public.fefutin_matches m where m.round_id=p_round_id
    and (m.local_club_id in (p_local_club_id,p_visitor_club_id) or m.visitor_club_id in (p_local_club_id,p_visitor_club_id))) then
    raise exception 'Un club no puede jugar dos partidos en la misma jornada';
  end if;
  select * into v_local from public.fefutin_clubs where id=p_local_club_id;
  select * into v_visitor from public.fefutin_clubs where id=p_visitor_club_id;
  select coalesce(max(sort_order),0)+1 into v_order from public.fefutin_matches where round_id=p_round_id;
  insert into public.fefutin_matches(
    round_id,local_club_id,visitor_club_id,scheduled_date,venue_address,status,sort_order,
    local_name_snapshot,visitor_name_snapshot
  ) values (
    p_round_id,p_local_club_id,p_visitor_club_id,v_round.scheduled_date,
    v_local.headquarters_address,'pendiente',v_order,v_local.name,v_visitor.name
  ) returning id into v_match_id;
  return v_match_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_fefutin_draft_match(p_match_id uuid, p_local_club_id uuid, p_visitor_club_id uuid, p_sort_order integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_match public.fefutin_matches%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_turn_id uuid;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;
  select m.* into v_match from public.fefutin_matches m where m.id=p_match_id for update;
  if not found then raise exception 'No se encontró el partido'; end if;
  select r.* into v_round from public.fefutin_rounds r where r.id=v_match.round_id;
  if v_round.status <> 'borrador' then raise exception 'El partido ya no está en edición'; end if;
  select tt.id into v_turn_id from public.fefutin_tournament_turns tt
  join public.fefutin_tournament_categories tc on tc.turn_id=tt.id
  where tc.id=v_round.tournament_category_id and tt.fixture_state='borrador';
  if v_turn_id is null then raise exception 'El fixture ya no está en edición'; end if;
  if p_local_club_id=p_visitor_club_id then raise exception 'Los clubes deben ser diferentes'; end if;
  if not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_local_club_id and status='aprobado')
     or not exists(select 1 from public.fefutin_tournament_category_clubs where tournament_category_id=v_round.tournament_category_id and club_id=p_visitor_club_id and status='aprobado') then
    raise exception 'Los clubes deben estar aprobados en esta categoría';
  end if;
  update public.fefutin_matches
  set local_club_id=p_local_club_id,visitor_club_id=p_visitor_club_id,
      local_name_snapshot=(select name from public.fefutin_clubs where id=p_local_club_id),
      visitor_name_snapshot=(select name from public.fefutin_clubs where id=p_visitor_club_id),
      venue_address=(select headquarters_address from public.fefutin_clubs where id=p_local_club_id),
      sort_order=coalesce(p_sort_order,sort_order),updated_at=now()
  where id=p_match_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_fefutin_draft_match(p_match_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_profile public.profiles%rowtype; v_round_id uuid;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;
  select round_id into v_round_id from public.fefutin_matches where id=p_match_id;
  if not exists(select 1 from public.fefutin_rounds where id=v_round_id and status='borrador') then
    raise exception 'El partido ya no está en edición';
  end if;
  delete from public.fefutin_matches where id=p_match_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_fefutin_draft_journey_date(p_turn_journey_id uuid, p_scheduled_date date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_profile public.profiles%rowtype; v_count integer;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar las fechas'; end if;
  if p_scheduled_date is null then raise exception 'Seleccioná una fecha'; end if;
  if not exists(select 1 from public.fefutin_turn_journeys where id=p_turn_journey_id and status='borrador') then
    raise exception 'La jornada ya no está en edición';
  end if;
  update public.fefutin_turn_journeys set scheduled_date=p_scheduled_date,updated_at=now() where id=p_turn_journey_id;
  update public.fefutin_rounds set scheduled_date=p_scheduled_date,updated_at=now() where turn_journey_id=p_turn_journey_id;
  update public.fefutin_matches m set scheduled_date=p_scheduled_date,updated_at=now()
  from public.fefutin_rounds r where r.turn_journey_id=p_turn_journey_id and m.round_id=r.id;
  select count(*)::integer into v_count from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id where r.turn_journey_id=p_turn_journey_id;
  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_fefutin_turn_fixture(p_turn_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_matches integer;
  v_journeys integer;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'Solo Admin o Directivo puede publicar el fixture'; end if;
  select * into v_turn from public.fefutin_tournament_turns where id=p_turn_id for update;
  if not found or v_turn.fixture_state<>'borrador' then raise exception 'No hay un fixture pendiente de confirmación'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    where tc.turn_id=p_turn_id and tc.status='inscripcion'
      and (not exists(select 1 from public.fefutin_rounds r where r.tournament_category_id=tc.id and r.status='borrador')
        or not exists(select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id where r.tournament_category_id=tc.id and r.status='borrador'))
  ) then raise exception 'Cada categoría debe tener al menos una jornada y un partido antes de publicar'; end if;
  if exists (
    select 1 from public.fefutin_tournament_categories tc
    join public.fefutin_tournament_category_clubs tcc on tcc.tournament_category_id=tc.id and tcc.status='aprobado'
    where tc.turn_id=p_turn_id and tc.status='inscripcion'
      and not exists (
        select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id and r.status='borrador'
        where r.tournament_category_id=tc.id and (m.local_club_id=tcc.club_id or m.visitor_club_id=tcc.club_id)
      )
  ) then raise exception 'Todos los clubes aprobados deben tener al menos un partido'; end if;
  if exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_matches m on m.round_id=r.id
    cross join lateral (values (m.local_club_id),(m.visitor_club_id)) as teams(club_id)
    where tc.turn_id=p_turn_id and r.status='borrador'
    group by r.id,teams.club_id
    having count(*)>1
  ) then raise exception 'Cada club puede jugar una sola vez por jornada y categoría'; end if;
  update public.fefutin_matches m set status='programado',updated_at=now()
  from public.fefutin_rounds r join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.round_id=r.id and tc.turn_id=p_turn_id and r.status='borrador';
  update public.fefutin_rounds r set status='pendiente',updated_at=now()
  from public.fefutin_tournament_categories tc
  where tc.id=r.tournament_category_id and tc.turn_id=p_turn_id and r.status='borrador';
  update public.fefutin_turn_journeys set status='pendiente',updated_at=now()
  where turn_id=p_turn_id and status='borrador';
  update public.fefutin_tournament_categories set status='en_curso',updated_at=now()
  where turn_id=p_turn_id and status='inscripcion';
  update public.fefutin_tournament_turns set status='en_curso',fixture_state='publicado',updated_at=now()
  where id=p_turn_id;
  select count(*)::integer into v_matches from public.fefutin_matches m
  join public.fefutin_rounds r on r.id=m.round_id join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where tc.turn_id=p_turn_id;
  select count(*)::integer into v_journeys from public.fefutin_turn_journeys where turn_id=p_turn_id;
  return jsonb_build_object('turn_id',p_turn_id,'fixture_state','publicado','matches',v_matches,'journeys',v_journeys);
end;
$function$;

revoke all on function public.prepare_fefutin_turn_fixture(uuid,text,date,integer) from public;
revoke all on function public.add_fefutin_draft_journey(uuid,date) from public;
revoke all on function public.add_fefutin_draft_match(uuid,uuid,uuid) from public;
revoke all on function public.update_fefutin_draft_match(uuid,uuid,uuid,integer) from public;
revoke all on function public.delete_fefutin_draft_match(uuid) from public;
revoke all on function public.set_fefutin_draft_journey_date(uuid,date) from public;
revoke all on function public.publish_fefutin_turn_fixture(uuid) from public;
grant execute on function public.prepare_fefutin_turn_fixture(uuid,text,date,integer) to authenticated;
grant execute on function public.add_fefutin_draft_journey(uuid,date) to authenticated;
grant execute on function public.add_fefutin_draft_match(uuid,uuid,uuid) to authenticated;
grant execute on function public.update_fefutin_draft_match(uuid,uuid,uuid,integer) to authenticated;
grant execute on function public.delete_fefutin_draft_match(uuid) to authenticated;
grant execute on function public.set_fefutin_draft_journey_date(uuid,date) to authenticated;
grant execute on function public.publish_fefutin_turn_fixture(uuid) to authenticated;

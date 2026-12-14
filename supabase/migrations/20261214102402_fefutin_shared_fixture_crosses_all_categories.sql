-- Store each shared fixture matchup once in the editor and mirror it into every active category.
CREATE OR REPLACE FUNCTION public.add_fefutin_draft_match(p_round_id uuid, p_local_club_id uuid, p_visitor_club_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_turn_id uuid;
  v_expected integer;
  v_actual integer;
  v_match_id uuid;
begin
  select * into v_profile
  from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'No tenés permisos para modificar el fixture';
  end if;
  if p_local_club_id is null or p_visitor_club_id is null or p_local_club_id=p_visitor_club_id then
    raise exception 'Elegí dos clubes diferentes';
  end if;

  select * into v_round from public.fefutin_rounds where id=p_round_id for update;
  if not found or v_round.status <> 'borrador' then raise exception 'La jornada no está en edición'; end if;

  select tj.turn_id into v_turn_id
  from public.fefutin_turn_journeys tj
  join public.fefutin_tournament_turns tt on tt.id=tj.turn_id
  where tj.id=v_round.turn_journey_id and tt.fixture_state='borrador'
  for update of tt;
  if v_turn_id is null then raise exception 'El día de competencia no tiene un fixture editable'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_turn_id::text, 0));

  select count(*)::integer into v_expected
  from public.fefutin_tournament_categories tc
  where tc.turn_id=v_turn_id and tc.status='inscripcion';

  select count(*)::integer into v_actual
  from public.fefutin_rounds r
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where r.turn_journey_id=v_round.turn_journey_id
    and tc.turn_id=v_turn_id and tc.status='inscripcion' and r.status='borrador';

  if v_actual <> v_expected then raise exception 'La jornada no tiene todas las categorías preparadas'; end if;

  if exists (
    select 1
    from public.fefutin_tournament_categories tc
    where tc.turn_id=v_turn_id and tc.status='inscripcion'
      and (
        not exists(select 1 from public.fefutin_tournament_category_clubs tcc where tcc.tournament_category_id=tc.id and tcc.club_id=p_local_club_id and tcc.status='aprobado')
        or not exists(select 1 from public.fefutin_tournament_category_clubs tcc where tcc.tournament_category_id=tc.id and tcc.club_id=p_visitor_club_id and tcc.status='aprobado')
      )
  ) then raise exception 'Los dos clubes deben estar aprobados en todas las categorías del día'; end if;

  if exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_matches m on m.round_id=r.id
    where r.turn_journey_id=v_round.turn_journey_id and tc.turn_id=v_turn_id
      and tc.status='inscripcion'
      and (m.local_club_id in (p_local_club_id,p_visitor_club_id) or m.visitor_club_id in (p_local_club_id,p_visitor_club_id))
  ) then raise exception 'Uno de los clubes ya tiene un partido en esta jornada'; end if;

  with inserted as (
    insert into public.fefutin_matches(
      round_id,local_club_id,visitor_club_id,scheduled_date,venue_address,status,sort_order,
      local_name_snapshot,visitor_name_snapshot
    )
    select r.id,p_local_club_id,p_visitor_club_id,r.scheduled_date,local_club.headquarters_address,
           'pendiente',
           coalesce((select max(existing.sort_order)+1 from public.fefutin_matches existing where existing.round_id=r.id),1),
           local_club.name,visitor_club.name
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_clubs local_club on local_club.id=p_local_club_id
    join public.fefutin_clubs visitor_club on visitor_club.id=p_visitor_club_id
    where r.turn_journey_id=v_round.turn_journey_id
      and tc.turn_id=v_turn_id and tc.status='inscripcion'
    returning id
  )
  select (array_agg(id))[1] into v_match_id from inserted;

  return v_match_id;
end;
$function$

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
  v_expected integer;
  v_actual integer;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;

  select m.* into v_match from public.fefutin_matches m where m.id=p_match_id for update;
  if not found then raise exception 'No se encontró el partido'; end if;
  select r.* into v_round from public.fefutin_rounds r where r.id=v_match.round_id;
  if v_round.status <> 'borrador' then raise exception 'El partido ya no está en edición'; end if;

  select tj.turn_id into v_turn_id
  from public.fefutin_turn_journeys tj
  join public.fefutin_tournament_turns tt on tt.id=tj.turn_id
  where tj.id=v_round.turn_journey_id and tt.fixture_state='borrador'
  for update of tt;
  if v_turn_id is null then raise exception 'El fixture ya no está en edición'; end if;
  if p_local_club_id is null or p_visitor_club_id is null or p_local_club_id=p_visitor_club_id then
    raise exception 'Los clubes deben ser diferentes';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_turn_id::text, 0));

  select count(*)::integer into v_expected from public.fefutin_tournament_categories
  where turn_id=v_turn_id and status='inscripcion';
  select count(*)::integer into v_actual
  from public.fefutin_rounds r join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  join public.fefutin_matches m on m.round_id=r.id
  where r.turn_journey_id=v_round.turn_journey_id and tc.turn_id=v_turn_id and tc.status='inscripcion'
    and least(m.local_club_id,m.visitor_club_id)=least(v_match.local_club_id,v_match.visitor_club_id)
    and greatest(m.local_club_id,m.visitor_club_id)=greatest(v_match.local_club_id,v_match.visitor_club_id);
  if v_actual <> v_expected then raise exception 'El cruce no está sincronizado en todas las categorías; no se puede modificar parcialmente'; end if;

  if exists (
    select 1 from public.fefutin_tournament_categories tc
    where tc.turn_id=v_turn_id and tc.status='inscripcion'
      and (
        not exists(select 1 from public.fefutin_tournament_category_clubs tcc where tcc.tournament_category_id=tc.id and tcc.club_id=p_local_club_id and tcc.status='aprobado')
        or not exists(select 1 from public.fefutin_tournament_category_clubs tcc where tcc.tournament_category_id=tc.id and tcc.club_id=p_visitor_club_id and tcc.status='aprobado')
      )
  ) then raise exception 'Los dos clubes deben estar aprobados en todas las categorías del día'; end if;

  if exists (
    select 1
    from public.fefutin_rounds r
    join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
    join public.fefutin_matches m on m.round_id=r.id
    where r.turn_journey_id=v_round.turn_journey_id and tc.turn_id=v_turn_id and tc.status='inscripcion'
      and (m.local_club_id in (p_local_club_id,p_visitor_club_id) or m.visitor_club_id in (p_local_club_id,p_visitor_club_id))
      and not (
        least(m.local_club_id,m.visitor_club_id)=least(v_match.local_club_id,v_match.visitor_club_id)
        and greatest(m.local_club_id,m.visitor_club_id)=greatest(v_match.local_club_id,v_match.visitor_club_id)
      )
  ) then raise exception 'Uno de los clubes ya tiene otro partido en esta jornada'; end if;

  update public.fefutin_matches m
  set local_club_id=p_local_club_id,
      visitor_club_id=p_visitor_club_id,
      local_name_snapshot=(select name from public.fefutin_clubs where id=p_local_club_id),
      visitor_name_snapshot=(select name from public.fefutin_clubs where id=p_visitor_club_id),
      venue_address=(select headquarters_address from public.fefutin_clubs where id=p_local_club_id),
      sort_order=coalesce(p_sort_order,m.sort_order),
      updated_at=now()
  from public.fefutin_rounds r
  join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  where m.round_id=r.id and r.turn_journey_id=v_round.turn_journey_id
    and tc.turn_id=v_turn_id and tc.status='inscripcion'
    and least(m.local_club_id,m.visitor_club_id)=least(v_match.local_club_id,v_match.visitor_club_id)
    and greatest(m.local_club_id,m.visitor_club_id)=greatest(v_match.local_club_id,v_match.visitor_club_id);
end;
$function$

CREATE OR REPLACE FUNCTION public.delete_fefutin_draft_match(p_match_id uuid)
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
  v_expected integer;
  v_actual integer;
begin
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture'; end if;

  select * into v_match from public.fefutin_matches where id=p_match_id for update;
  if not found then raise exception 'No se encontró el partido'; end if;
  select * into v_round from public.fefutin_rounds where id=v_match.round_id;
  if v_round.status <> 'borrador' then raise exception 'El partido ya no está en edición'; end if;

  select tj.turn_id into v_turn_id
  from public.fefutin_turn_journeys tj
  join public.fefutin_tournament_turns tt on tt.id=tj.turn_id
  where tj.id=v_round.turn_journey_id and tt.fixture_state='borrador'
  for update of tt;
  if v_turn_id is null then raise exception 'El fixture ya no está en edición'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_turn_id::text, 0));

  select count(*)::integer into v_expected from public.fefutin_tournament_categories
  where turn_id=v_turn_id and status='inscripcion';
  select count(*)::integer into v_actual
  from public.fefutin_rounds r join public.fefutin_tournament_categories tc on tc.id=r.tournament_category_id
  join public.fefutin_matches m on m.round_id=r.id
  where r.turn_journey_id=v_round.turn_journey_id and tc.turn_id=v_turn_id and tc.status='inscripcion'
    and least(m.local_club_id,m.visitor_club_id)=least(v_match.local_club_id,v_match.visitor_club_id)
    and greatest(m.local_club_id,m.visitor_club_id)=greatest(v_match.local_club_id,v_match.visitor_club_id);
  if v_actual <> v_expected then raise exception 'El cruce no está sincronizado en todas las categorías; no se puede quitar parcialmente'; end if;

  delete from public.fefutin_matches m
  using public.fefutin_rounds r, public.fefutin_tournament_categories tc
  where m.round_id=r.id and tc.id=r.tournament_category_id
    and r.turn_journey_id=v_round.turn_journey_id
    and tc.turn_id=v_turn_id and tc.status='inscripcion'
    and least(m.local_club_id,m.visitor_club_id)=least(v_match.local_club_id,v_match.visitor_club_id)
    and greatest(m.local_club_id,m.visitor_club_id)=greatest(v_match.local_club_id,v_match.visitor_club_id);
end;
$function$

revoke all on function public.add_fefutin_draft_match(uuid,uuid,uuid) from public, anon;
revoke all on function public.update_fefutin_draft_match(uuid,uuid,uuid,integer) from public, anon;
revoke all on function public.delete_fefutin_draft_match(uuid) from public, anon;
grant execute on function public.add_fefutin_draft_match(uuid,uuid,uuid) to authenticated;
grant execute on function public.update_fefutin_draft_match(uuid,uuid,uuid,integer) to authenticated;
grant execute on function public.delete_fefutin_draft_match(uuid) to authenticated;

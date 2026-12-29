
create or replace function public.add_fefutin_draft_category_match(
  p_round_id uuid,
  p_local_club_id uuid,
  p_visitor_club_id uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile public.profiles%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_turn_id uuid;
  v_match_id uuid;
  v_local_group integer;
  v_visitor_group integer;
begin
  if public.fefutin_is_operator_session() then raise exception 'Salí del modo referente para modificar el fixture.'; end if;
  select * into v_profile from public.profiles
  where id=auth.uid() and approval_status='aprobado' and deactivated_at is null;
  if not found or v_profile.role not in ('admin','directivo') then raise exception 'No tenés permisos para modificar el fixture.'; end if;
  if p_local_club_id is null or p_visitor_club_id is null or p_local_club_id=p_visitor_club_id then
    raise exception 'Elegí dos clubes diferentes.';
  end if;
  select * into v_round from public.fefutin_rounds where id=p_round_id for update;
  if not found or v_round.status <> 'borrador' then raise exception 'La jornada no está en edición.'; end if;
  select tc.* into v_category
  from public.fefutin_tournament_categories tc
  where tc.id=v_round.tournament_category_id and tc.status='inscripcion';
  if not found then raise exception 'No se encontró la categoría abierta de esta jornada.'; end if;
  select tt.id into v_turn_id
  from public.fefutin_turn_journeys tj
  join public.fefutin_tournament_turns tt on tt.id=tj.turn_id
  where tj.id=v_round.turn_journey_id and tt.fixture_state='borrador'
  for update of tt;
  if v_turn_id is null then raise exception 'El fixture ya no está en edición.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_turn_id::text,0));
  if not exists(select 1 from public.fefutin_tournament_category_clubs tcc where tcc.tournament_category_id=v_category.id and tcc.club_id=p_local_club_id and tcc.status='aprobado')
     or not exists(select 1 from public.fefutin_tournament_category_clubs tcc where tcc.tournament_category_id=v_category.id and tcc.club_id=p_visitor_club_id and tcc.status='aprobado') then
    raise exception 'Los dos clubes deben estar aprobados en esta categoría.';
  end if;
  if v_category.format='groups' then
    if coalesce(v_category.settings->'groupAssignments'->>p_local_club_id::text,'') !~ '^[0-9]+$'
       or coalesce(v_category.settings->'groupAssignments'->>p_visitor_club_id::text,'') !~ '^[0-9]+$' then
      raise exception 'Asigná ambos clubes a un grupo antes de armar el fixture.';
    end if;
    v_local_group := (v_category.settings->'groupAssignments'->>p_local_club_id::text)::integer;
    v_visitor_group := (v_category.settings->'groupAssignments'->>p_visitor_club_id::text)::integer;
    if v_local_group <> v_visitor_group then raise exception 'Los cruces deben ser entre clubes del mismo grupo.'; end if;
  end if;
  if exists(select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id
    where r.tournament_category_id=v_category.id and r.turn_journey_id=v_round.turn_journey_id
      and (m.local_club_id in (p_local_club_id,p_visitor_club_id) or m.visitor_club_id in (p_local_club_id,p_visitor_club_id))) then
    raise exception 'Uno de los clubes ya tiene un partido en esta jornada y categoría.';
  end if;
  if exists(select 1 from public.fefutin_matches m join public.fefutin_rounds r on r.id=m.round_id
    where r.tournament_category_id=v_category.id
      and least(m.local_club_id,m.visitor_club_id)=least(p_local_club_id,p_visitor_club_id)
      and greatest(m.local_club_id,m.visitor_club_id)=greatest(p_local_club_id,p_visitor_club_id)) then
    raise exception 'Ese enfrentamiento ya existe en esta categoría.';
  end if;
  insert into public.fefutin_matches(round_id,local_club_id,visitor_club_id,scheduled_date,venue_address,status,sort_order,local_name_snapshot,visitor_name_snapshot)
  select v_round.id,p_local_club_id,p_visitor_club_id,v_round.scheduled_date,lc.headquarters_address,'pendiente',
    coalesce((select max(m.sort_order)+1 from public.fefutin_matches m where m.round_id=v_round.id),1),lc.name,vc.name
  from public.fefutin_clubs lc cross join public.fefutin_clubs vc
  where lc.id=p_local_club_id and vc.id=p_visitor_club_id
  returning id into v_match_id;
  return v_match_id;
end;
$function$;
revoke all on function public.add_fefutin_draft_category_match(uuid,uuid,uuid) from public,anon;
grant execute on function public.add_fefutin_draft_category_match(uuid,uuid,uuid) to authenticated;

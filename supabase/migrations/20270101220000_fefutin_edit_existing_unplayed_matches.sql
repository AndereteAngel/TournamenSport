
create or replace function public.update_fefutin_edit_category_match(
  p_match_id uuid,
  p_local_club_id uuid,
  p_visitor_club_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_match public.fefutin_matches%rowtype;
  v_round public.fefutin_rounds%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_turn_id uuid;
  v_group_local integer;
  v_group_visitor integer;
begin
  if public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para modificar el fixture.';
  end if;

  select * into v_profile
  from public.profiles
  where id = auth.uid() and approval_status = 'aprobado' and deactivated_at is null;

  if not found or v_profile.role not in ('admin','directivo') then
    raise exception 'No tenés permisos para modificar el fixture.';
  end if;

  select * into v_match from public.fefutin_matches where id = p_match_id for update;
  if not found then raise exception 'No se encontró el partido.'; end if;

  if v_match.referee_closed_at is not null
     or v_match.local_score is not null
     or v_match.visitor_score is not null
     or public.fefutin_match_sheets_are_valid(v_match.id) then
    raise exception 'Este partido ya tiene resultado o planilla cerrada y está protegido.';
  end if;

  select * into v_round from public.fefutin_rounds where id = v_match.round_id;
  if not found or v_round.status = 'finalizada' then
    raise exception 'La jornada ya está cerrada y no se puede modificar.';
  end if;

  select tc.* into v_category
  from public.fefutin_tournament_categories tc
  where tc.id = v_round.tournament_category_id;
  if not found then raise exception 'No se encontró la categoría del partido.'; end if;

  select tt.id into v_turn_id
  from public.fefutin_turn_journeys tj
  join public.fefutin_tournament_turns tt on tt.id = tj.turn_id
  where tj.id = v_round.turn_journey_id and tt.fixture_state = 'edicion'
  for update of tt;
  if v_turn_id is null then raise exception 'Primero ingresá en EDITAR TORNEO.'; end if;

  if p_local_club_id is null or p_visitor_club_id is null or p_local_club_id = p_visitor_club_id then
    raise exception 'Elegí dos clubes diferentes.';
  end if;

  if not exists (
    select 1 from public.fefutin_tournament_category_clubs
    where tournament_category_id = v_category.id and club_id = p_local_club_id and status = 'aprobado'
  ) or not exists (
    select 1 from public.fefutin_tournament_category_clubs
    where tournament_category_id = v_category.id and club_id = p_visitor_club_id and status = 'aprobado'
  ) then
    raise exception 'Los dos clubes deben estar aprobados en esta categoría.';
  end if;

  if v_category.format = 'groups' then
    if coalesce(v_category.settings->'groupAssignments'->>p_local_club_id::text,'') !~ '^[0-9]+$'
       or coalesce(v_category.settings->'groupAssignments'->>p_visitor_club_id::text,'') !~ '^[0-9]+$' then
      raise exception 'Faltan asignaciones de grupo.';
    end if;
    v_group_local := (v_category.settings->'groupAssignments'->>p_local_club_id::text)::integer;
    v_group_visitor := (v_category.settings->'groupAssignments'->>p_visitor_club_id::text)::integer;
    if v_group_local <> v_group_visitor then
      raise exception 'Los cruces deben ser entre clubes del mismo grupo.';
    end if;
  end if;

  if exists (
    select 1
    from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    where r.tournament_category_id = v_category.id
      and r.turn_journey_id = v_round.turn_journey_id
      and m.id <> p_match_id
      and (m.local_club_id in (p_local_club_id,p_visitor_club_id)
        or m.visitor_club_id in (p_local_club_id,p_visitor_club_id))
  ) then
    raise exception 'Uno de los clubes ya tiene otro partido en esta jornada y categoría.';
  end if;

  if exists (
    select 1 from public.fefutin_matches m
    join public.fefutin_rounds r on r.id = m.round_id
    where r.tournament_category_id = v_category.id
      and m.id <> p_match_id
      and least(m.local_club_id,m.visitor_club_id) = least(p_local_club_id,p_visitor_club_id)
      and greatest(m.local_club_id,m.visitor_club_id) = greatest(p_local_club_id,p_visitor_club_id)
  ) then
    raise exception 'Ese enfrentamiento ya existe en esta categoría.';
  end if;

  update public.fefutin_matches
  set local_club_id = p_local_club_id,
      visitor_club_id = p_visitor_club_id,
      local_name_snapshot = (select name from public.fefutin_clubs where id = p_local_club_id),
      visitor_name_snapshot = (select name from public.fefutin_clubs where id = p_visitor_club_id),
      venue_address = coalesce((select headquarters_address from public.fefutin_clubs where id = p_local_club_id), venue_address),
      updated_at = now()
  where id = p_match_id;
end;
$$;

revoke all on function public.update_fefutin_edit_category_match(uuid,uuid,uuid) from public;
grant execute on function public.update_fefutin_edit_category_match(uuid,uuid,uuid) to authenticated;


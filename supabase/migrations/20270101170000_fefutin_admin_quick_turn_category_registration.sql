-- FEFUTIN: inscripción rápida administrativa por categoría.
-- Reutiliza clubes y planteles permanentes existentes; no toca el motor del fixture.
begin;
create or replace function public.add_fefutin_admin_turn_category_club(
  p_turn_id uuid, p_tournament_category_id uuid, p_club_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_club public.fefutin_clubs%rowtype;
  v_category_name text;
  v_branch_name text;
  v_roster_label text;
  v_roster_id uuid;
  v_participation_id uuid;
  v_players_linked integer := 0;
begin
  if v_actor_id is null or public.fefutin_is_operator_session() then
    raise exception 'Salí del modo referente para usar la inscripción rápida de directivos.';
  end if;
  select p.role into v_actor_role from public.profiles p
  where p.id = v_actor_id and p.approval_status = 'aprobado' and p.deactivated_at is null;
  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'Solo Admin o Directivo puede inscribir equipos rápidamente.';
  end if;
  select tt.* into v_turn from public.fefutin_tournament_turns tt
  where tt.id = p_turn_id for update;
  if not found or v_turn.status <> 'inscripcion' then
    raise exception 'Las inscripciones de este turno están cerradas.';
  end if;
  select tc.* into v_category from public.fefutin_tournament_categories tc
  where tc.id = p_tournament_category_id and tc.turn_id = p_turn_id
    and tc.tournament_id = v_turn.tournament_id and tc.status = 'inscripcion'
  for update;
  if not found then
    raise exception 'La categoría no pertenece a este turno o ya no tiene la inscripción abierta.';
  end if;
  select cat.name, b.name into v_category_name, v_branch_name
  from public.fefutin_categories cat
  join public.fefutin_branches b on b.id = cat.branch_id
  where cat.id = v_category.category_id;
  select c.* into v_club from public.fefutin_clubs c
  where c.id = p_club_id and c.is_active = true for update;
  if not found then
    raise exception 'El equipo seleccionado no existe o no está habilitado en Fichas de equipos.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_turn_id::text || ':' || p_tournament_category_id::text || ':' || p_club_id::text, 0
  ));
  v_roster_label := case when v_branch_name = 'Baby fútbol'
    then 'Infantil · ' || replace(v_category_name, 'Cat. ', '')
    else v_branch_name || ' · ' || v_category_name end;
  insert into public.fefutin_club_rosters (club_id, category_label)
  values (p_club_id, v_roster_label)
  on conflict (club_id, category_label) do update set updated_at = now()
  returning id into v_roster_id;
  insert into public.fefutin_tournament_category_clubs (
    tournament_category_id, club_id, status, requested_by, requested_at,
    reviewed_by, reviewed_at, participation_request_id
  ) values (
    p_tournament_category_id, p_club_id, 'aprobado', v_actor_id, now(),
    v_actor_id, now(), null
  )
  on conflict (tournament_category_id, club_id) do update
    set status = 'aprobado', requested_by = excluded.requested_by,
        requested_at = excluded.requested_at, reviewed_by = excluded.reviewed_by,
        reviewed_at = excluded.reviewed_at, participation_request_id = null
    where public.fefutin_tournament_category_clubs.status in ('desestimado', 'retirado')
  returning id into v_participation_id;
  if v_participation_id is null then
    raise exception 'Ese equipo ya tiene una inscripción pendiente o aprobada en esta categoría.';
  end if;
  insert into public.fefutin_category_club_players (
    tournament_category_club_id, roster_player_id, jersey_number, sort_order, status
  )
  select v_participation_id, rp.id, '',
    row_number() over (order by rp.last_name, rp.first_name, rp.created_at, rp.id)::integer,
    case rp.approval_status when 'aprobado' then 'aprobado'
      when 'rechazado' then 'rechazado' else 'pendiente' end
  from public.fefutin_club_roster_players rp
  where rp.roster_id = v_roster_id and rp.removed_at is null
  on conflict (tournament_category_club_id, roster_player_id) do nothing;
  get diagnostics v_players_linked = row_count;
  return jsonb_build_object('participation_id', v_participation_id,
    'club_id', p_club_id, 'category_id', p_tournament_category_id,
    'players_linked', v_players_linked, 'roster_label', v_roster_label);
end;
$function$;
revoke all on function public.add_fefutin_admin_turn_category_club(uuid, uuid, uuid) from public, anon;
grant execute on function public.add_fefutin_admin_turn_category_club(uuid, uuid, uuid) to authenticated;
commit;

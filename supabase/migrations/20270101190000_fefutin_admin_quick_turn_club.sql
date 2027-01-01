-- Inscripción rápida desde la gestión del torneo: reutiliza el circuito oficial de aprobación.
create or replace function public.add_fefutin_admin_quick_turn_club(
  p_turn_id uuid,
  p_tournament_category_id uuid,
  p_club_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_category public.fefutin_tournament_categories%rowtype;
  v_club public.fefutin_clubs%rowtype;
  v_request_id uuid;
  v_participation_id uuid;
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
    raise exception 'Las inscripciones de este día ya están cerradas.';
  end if;
  select tc.* into v_category from public.fefutin_tournament_categories tc
  where tc.id = p_tournament_category_id and tc.turn_id = p_turn_id
    and tc.tournament_id = v_turn.tournament_id and tc.status = 'inscripcion'
  for update;
  if not found then
    raise exception 'La categoría no pertenece a este día o ya no tiene inscripción abierta.';
  end if;
  select c.* into v_club from public.fefutin_clubs c
  where c.id = p_club_id and c.is_active = true for update;
  if not found then
    raise exception 'El equipo no existe o no está habilitado en Fichas de equipos.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_turn_id::text || ':' || p_tournament_category_id::text || ':' || p_club_id::text, 0
  ));
  insert into public.fefutin_turn_participation_requests (
    tournament_id, turn_id, club_id, requested_by, status,
    expected_category_count, requested_at, reviewed_by, reviewed_at
  ) values (
    v_turn.tournament_id, p_turn_id, p_club_id, v_actor_id, 'pendiente',
    1, now(), null, null
  )
  on conflict (club_id, turn_id) do update
    set tournament_id = excluded.tournament_id, requested_by = excluded.requested_by,
        status = 'pendiente', expected_category_count = 1, requested_at = now(),
        reviewed_by = null, reviewed_at = null
    where public.fefutin_turn_participation_requests.status in ('aprobado', 'desestimado')
  returning id into v_request_id;
  if v_request_id is null then
    raise exception 'Este equipo ya tiene una solicitud pendiente para este día.';
  end if;
  insert into public.fefutin_tournament_category_clubs (
    tournament_category_id, club_id, status, requested_by, requested_at,
    reviewed_by, reviewed_at, participation_request_id
  ) values (
    p_tournament_category_id, p_club_id, 'pendiente', v_actor_id, now(),
    null, null, v_request_id
  )
  on conflict (tournament_category_id, club_id) do update
    set status = 'pendiente', requested_by = excluded.requested_by,
        requested_at = excluded.requested_at, reviewed_by = null,
        reviewed_at = null, participation_request_id = excluded.participation_request_id
    where public.fefutin_tournament_category_clubs.status in ('desestimado', 'retirado')
  returning id into v_participation_id;
  if v_participation_id is null then
    raise exception 'Ese equipo ya está inscripto o tiene una solicitud pendiente en esta categoría.';
  end if;
  perform public.decide_fefutin_club_tournament_request(v_request_id, true);
end;
$function$;
revoke all on function public.add_fefutin_admin_quick_turn_club(uuid, uuid, uuid) from public, anon;
grant execute on function public.add_fefutin_admin_quick_turn_club(uuid, uuid, uuid) to authenticated;

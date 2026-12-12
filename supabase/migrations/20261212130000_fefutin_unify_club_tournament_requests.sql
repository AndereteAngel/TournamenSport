-- Unify the normalized club-to-tournament participation request flow.
-- The request header is the single source of truth; category rows are its children.

create or replace function public.submit_fefutin_club_tournament_request(
  p_tournament_id uuid,
  p_turn_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_club public.fefutin_clubs%rowtype;
  v_turn public.fefutin_tournament_turns%rowtype;
  v_request public.fefutin_turn_participation_requests%rowtype;
  v_request_id uuid;
  v_category_count integer := 0;
  v_inserted_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Tenes que iniciar sesion para solicitar una participacion';
  end if;

  select p.* into v_profile
  from public.profiles p
  where p.id = v_user_id
  for update;

  if not found
     or v_profile.role <> 'referente'
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null
     or v_profile.club_id is null then
    raise exception 'Solo un referente habilitado con un club asociado puede solicitar participacion';
  end if;

  select c.* into v_club
  from public.fefutin_clubs c
  where c.id = v_profile.club_id
    and c.referente_user_id = v_user_id
    and c.is_active = true
  for update;

  if not found then
    raise exception 'El club asociado todavia no esta habilitado';
  end if;

  select tt.* into v_turn
  from public.fefutin_tournament_turns tt
  where tt.id = p_turn_id
    and tt.tournament_id = p_tournament_id
  for update;

  if not found then
    raise exception 'El turno seleccionado no pertenece a ese torneo';
  end if;

  if v_turn.status <> 'inscripcion' then
    raise exception 'Las inscripciones de este turno estan cerradas';
  end if;

  select count(*)::integer
  into v_category_count
  from public.fefutin_tournament_categories tc
  where tc.turn_id = v_turn.id
    and tc.tournament_id = p_tournament_id
    and tc.status = 'inscripcion';

  if v_category_count = 0 then
    raise exception 'Este turno no tiene categorias disponibles para inscripcion';
  end if;

  -- Serialize submissions for the same club and competition day.
  perform pg_advisory_xact_lock(hashtextextended(v_club.id::text || ':' || v_turn.id::text, 0));

  select r.* into v_request
  from public.fefutin_turn_participation_requests r
  where r.club_id = v_club.id
    and r.turn_id = v_turn.id
  for update;

  if found then
    if v_request.status in ('pendiente', 'aprobado') then
      raise exception 'Tu club ya tiene una solicitud pendiente o una participacion aprobada en este dia';
    end if;

    update public.fefutin_turn_participation_requests
    set tournament_id = p_tournament_id,
        requested_by = v_user_id,
        status = 'pendiente',
        expected_category_count = v_category_count,
        requested_at = now(),
        reviewed_by = null,
        reviewed_at = null
    where id = v_request.id
    returning id into v_request_id;
  else
    insert into public.fefutin_turn_participation_requests (
      tournament_id,
      turn_id,
      club_id,
      requested_by,
      status,
      expected_category_count,
      requested_at,
      reviewed_by,
      reviewed_at
    )
    values (
      p_tournament_id,
      v_turn.id,
      v_club.id,
      v_user_id,
      'pendiente',
      v_category_count,
      now(),
      null,
      null
    )
    returning id into v_request_id;
  end if;

  -- Existing approved/pending participation must never be overwritten.
  if exists (
    select 1
    from public.fefutin_tournament_category_clubs tcc
    join public.fefutin_tournament_categories tc
      on tc.id = tcc.tournament_category_id
    where tc.turn_id = v_turn.id
      and tc.tournament_id = p_tournament_id
      and tc.status = 'inscripcion'
      and tcc.club_id = v_club.id
      and tcc.status in ('pendiente', 'aprobado')
      and (tcc.participation_request_id is null or tcc.participation_request_id <> v_request_id)
  ) then
    raise exception 'Ya existe una participacion pendiente o aprobada en alguna categoria de este dia';
  end if;

  with inserted_rows as (
    insert into public.fefutin_tournament_category_clubs (
      tournament_category_id,
      club_id,
      status,
      requested_by,
      requested_at,
      reviewed_by,
      reviewed_at,
      participation_request_id
    )
    select
      tc.id,
      v_club.id,
      'pendiente',
      v_user_id,
      now(),
      null,
      null,
      v_request_id
    from public.fefutin_tournament_categories tc
    where tc.turn_id = v_turn.id
      and tc.tournament_id = p_tournament_id
      and tc.status = 'inscripcion'
    on conflict (tournament_category_id, club_id) do update
      set status = 'pendiente',
          requested_by = excluded.requested_by,
          requested_at = excluded.requested_at,
          reviewed_by = null,
          reviewed_at = null,
          participation_request_id = excluded.participation_request_id
      where public.fefutin_tournament_category_clubs.status in ('desestimado', 'retirado')
        and (
          public.fefutin_tournament_category_clubs.participation_request_id is null
          or public.fefutin_tournament_category_clubs.participation_request_id = v_request_id
        )
    returning id
  )
  select count(*)::integer into v_inserted_count
  from inserted_rows;

  if v_inserted_count <> v_category_count then
    raise exception 'No se pudo vincular la solicitud con todas las categorias abiertas del dia';
  end if;

  return v_request_id;
end;
$function$;

create or replace function public.get_fefutin_my_tournament_requests()
returns table (
  id uuid,
  tournament_id uuid,
  turn_id uuid,
  turno text,
  tournament_title text,
  category_label text,
  status text,
  created_at timestamptz,
  reviewed_at timestamptz
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_profile public.profiles%rowtype;
begin
  select p.* into v_profile
  from public.profiles p
  where p.id = auth.uid();

  if not found
     or v_profile.role <> 'referente'
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null
     or v_profile.club_id is null then
    raise exception 'No tenes permisos para consultar estas solicitudes';
  end if;

  return query
  select
    r.id,
    r.tournament_id,
    r.turn_id,
    tt.turno,
    t.title,
    coalesce(
      string_agg(
        b.name || ' · ' || cat.name,
        ', ' order by b.sort_order, cat.sort_order
      ),
      'Sin categorias'
    ),
    r.status,
    r.requested_at,
    r.reviewed_at
  from public.fefutin_turn_participation_requests r
  join public.fefutin_tournament_turns tt
    on tt.id = r.turn_id
   and tt.tournament_id = r.tournament_id
  join public.tournaments t
    on t.id = r.tournament_id
  left join public.fefutin_tournament_category_clubs tcc
    on tcc.participation_request_id = r.id
  left join public.fefutin_tournament_categories tc
    on tc.id = tcc.tournament_category_id
   and tc.turn_id = r.turn_id
  left join public.fefutin_categories cat
    on cat.id = tc.category_id
  left join public.fefutin_branches b
    on b.id = cat.branch_id
  where r.club_id = v_profile.club_id
  group by
    r.id, r.tournament_id, r.turn_id, tt.turno, t.title,
    r.status, r.requested_at, r.reviewed_at
  order by r.requested_at desc;
end;
$function$;

create or replace function public.get_fefutin_pending_club_tournament_requests()
returns table (
  id uuid,
  club_name text,
  referente_name text,
  referente_email text,
  tournament_title text,
  turn_id uuid,
  turno text,
  category_label text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_role text;
begin
  select p.role into v_actor_role
  from public.profiles p
  where p.id = auth.uid()
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'No tenes permisos para consultar solicitudes de participacion';
  end if;

  return query
  select
    r.id,
    c.name,
    p.username,
    p.email,
    t.title,
    r.turn_id,
    tt.turno,
    coalesce(
      string_agg(
        b.name || ' · ' || cat.name,
        ', ' order by b.sort_order, cat.sort_order
      ),
      'Sin categorias'
    ),
    r.requested_at
  from public.fefutin_turn_participation_requests r
  join public.fefutin_clubs c
    on c.id = r.club_id
  join public.tournaments t
    on t.id = r.tournament_id
  join public.fefutin_tournament_turns tt
    on tt.id = r.turn_id
   and tt.tournament_id = r.tournament_id
  left join public.profiles p
    on p.id = r.requested_by
  left join public.fefutin_tournament_category_clubs tcc
    on tcc.participation_request_id = r.id
  left join public.fefutin_tournament_categories tc
    on tc.id = tcc.tournament_category_id
   and tc.turn_id = r.turn_id
  left join public.fefutin_categories cat
    on cat.id = tc.category_id
  left join public.fefutin_branches b
    on b.id = cat.branch_id
  where r.status = 'pendiente'
    and c.is_active = true
  group by
    r.id, c.name, p.username, p.email, t.title,
    r.turn_id, tt.turno, r.requested_at
  order by r.requested_at asc;
end;
$function$;

create or replace function public.decide_fefutin_club_tournament_request(
  p_request_id uuid,
  p_approve boolean
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_request public.fefutin_turn_participation_requests%rowtype;
  v_linked_count integer := 0;
  v_updated_count integer := 0;
begin
  select p.role into v_actor_role
  from public.profiles p
  where p.id = v_actor_id
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'Solo Admin o Directivo puede resolver solicitudes de participacion';
  end if;

  select r.* into v_request
  from public.fefutin_turn_participation_requests r
  where r.id = p_request_id
  for update;

  if not found or v_request.status <> 'pendiente' then
    raise exception 'La solicitud ya fue resuelta o no existe';
  end if;

  if not exists (
    select 1
    from public.fefutin_clubs c
    where c.id = v_request.club_id
      and c.is_active = true
  ) then
    raise exception 'El club ya no esta habilitado';
  end if;

  select count(*)::integer into v_linked_count
  from public.fefutin_tournament_category_clubs tcc
  join public.fefutin_tournament_categories tc
    on tc.id = tcc.tournament_category_id
  where tcc.participation_request_id = v_request.id
    and tc.turn_id = v_request.turn_id
    and tc.tournament_id = v_request.tournament_id
    and tcc.club_id = v_request.club_id
    and tcc.status = 'pendiente';

  if v_linked_count <> v_request.expected_category_count then
    raise exception 'La solicitud esta incompleta: las categorias vinculadas no coinciden con las esperadas';
  end if;

  if p_approve then
    update public.fefutin_tournament_category_clubs tcc
    set status = 'aprobado',
        reviewed_by = v_actor_id,
        reviewed_at = now()
    from public.fefutin_tournament_categories tc
    where tcc.tournament_category_id = tc.id
      and tcc.participation_request_id = v_request.id
      and tcc.club_id = v_request.club_id
      and tc.turn_id = v_request.turn_id
      and tc.tournament_id = v_request.tournament_id
      and tcc.status = 'pendiente';

    get diagnostics v_updated_count = row_count;

    if v_updated_count <> v_request.expected_category_count then
      raise exception 'No se pudieron aprobar todas las categorias vinculadas a la solicitud';
    end if;

    -- Copy the club's permanent roster into each approved tournament category.
    insert into public.fefutin_category_club_players (
      tournament_category_club_id,
      roster_player_id,
      jersey_number,
      sort_order,
      status
    )
    select
      tcc.id,
      rp.id,
      '',
      row_number() over (
        partition by tcc.id
        order by rp.last_name, rp.first_name, rp.created_at, rp.id
      )::integer,
      case rp.approval_status
        when 'aprobado' then 'aprobado'
        when 'rechazado' then 'rechazado'
        else 'pendiente'
      end
    from public.fefutin_tournament_category_clubs tcc
    join public.fefutin_tournament_categories tc
      on tc.id = tcc.tournament_category_id
    join public.fefutin_categories cat
      on cat.id = tc.category_id
    join public.fefutin_branches b
      on b.id = cat.branch_id
    join public.fefutin_club_rosters cr
      on cr.club_id = tcc.club_id
     and lower(trim(cr.category_label)) = lower(trim(
       case
         when b.name = 'Baby fútbol'
           then 'Infantil · ' || replace(cat.name, 'Cat. ', '')
         else b.name || ' · ' || cat.name
       end
     ))
    join public.fefutin_club_roster_players rp
      on rp.roster_id = cr.id
     and rp.removed_at is null
    where tcc.participation_request_id = v_request.id
      and tcc.club_id = v_request.club_id
      and tcc.status = 'aprobado'
    on conflict (tournament_category_club_id, roster_player_id) do nothing;

    update public.fefutin_turn_participation_requests
    set status = 'aprobado',
        reviewed_by = v_actor_id,
        reviewed_at = now()
    where id = v_request.id;
  else
    update public.fefutin_tournament_category_clubs tcc
    set status = 'desestimado',
        reviewed_by = v_actor_id,
        reviewed_at = now()
    from public.fefutin_tournament_categories tc
    where tcc.tournament_category_id = tc.id
      and tcc.participation_request_id = v_request.id
      and tcc.club_id = v_request.club_id
      and tc.turn_id = v_request.turn_id
      and tc.tournament_id = v_request.tournament_id
      and tcc.status = 'pendiente';

    get diagnostics v_updated_count = row_count;

    if v_updated_count <> v_request.expected_category_count then
      raise exception 'No se pudieron desestimar todas las categorias vinculadas a la solicitud';
    end if;

    update public.fefutin_turn_participation_requests
    set status = 'desestimado',
        reviewed_by = v_actor_id,
        reviewed_at = now()
    where id = v_request.id;
  end if;
end;
$function$;

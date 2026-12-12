-- Fix UUID aggregation in normalized tournament registration request RPCs.
-- PostgreSQL has no min(uuid); aggregate the canonical UUID text representation.
create or replace function public.get_fefutin_my_tournament_requests()
returns table(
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
    coalesce(tcc.participation_request_id, min(tcc.id::text)::uuid),
    tc.tournament_id,
    tc.turn_id,
    tt.turno,
    t.title,
    string_agg(
      b.name || ' · ' || cat.name,
      ', ' order by b.sort_order, cat.sort_order
    ),
    tcc.status,
    min(tcc.requested_at),
    max(tcc.reviewed_at)
  from public.fefutin_tournament_category_clubs tcc
  join public.fefutin_tournament_categories tc
    on tc.id = tcc.tournament_category_id
  join public.fefutin_tournament_turns tt
    on tt.id = tc.turn_id
  join public.tournaments t
    on t.id = tc.tournament_id
  join public.fefutin_categories cat
    on cat.id = tc.category_id
  join public.fefutin_branches b
    on b.id = cat.branch_id
  where tcc.club_id = v_profile.club_id
    and tcc.requested_by = auth.uid()
  group by
    tcc.participation_request_id,
    tc.tournament_id,
    tc.turn_id,
    tt.turno,
    t.title,
    tcc.status
  order by min(tcc.requested_at) desc;
end;
$function$;

create or replace function public.get_fefutin_pending_club_tournament_requests()
returns table(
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
    coalesce(tcc.participation_request_id, min(tcc.id::text)::uuid),
    c.name,
    p.username,
    p.email,
    t.title,
    tc.turn_id,
    tt.turno,
    string_agg(
      b.name || ' · ' || cat.name,
      ', ' order by b.sort_order, cat.sort_order
    ),
    min(tcc.requested_at)
  from public.fefutin_tournament_category_clubs tcc
  join public.fefutin_tournament_categories tc
    on tc.id = tcc.tournament_category_id
  join public.fefutin_tournament_turns tt
    on tt.id = tc.turn_id
  join public.fefutin_categories cat
    on cat.id = tc.category_id
  join public.fefutin_branches b
    on b.id = cat.branch_id
  join public.fefutin_clubs c
    on c.id = tcc.club_id
  join public.profiles p
    on p.id = c.referente_user_id
  join public.tournaments t
    on t.id = tc.tournament_id
  where tcc.status = 'pendiente'
    and tcc.participation_request_id is not null
    and c.is_active = true
    and p.role = 'referente'
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null
  group by
    tcc.participation_request_id,
    c.id,
    c.name,
    p.username,
    p.email,
    t.id,
    t.title,
    tc.turn_id,
    tt.turno
  order by min(tcc.requested_at) asc;
end;
$function$;

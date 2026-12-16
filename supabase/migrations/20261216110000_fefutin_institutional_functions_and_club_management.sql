-- FEFUTIN: gestión centralizada de clubes y funciones institucionales.
-- Mantiene el modelo actual; no crea tablas nuevas.

create or replace function public.get_fefutin_active_clubs()
returns table (
  club_id uuid,
  club_name text,
  headquarters_address text,
  logo_path text,
  referente_user_id uuid,
  referente_name text,
  referente_email text,
  tournaments jsonb
)
language plpgsql
security definer
set search_path = ''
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
    raise exception 'No tenés permisos para consultar clubes habilitados';
  end if;

  return query
  select c.id, c.name, c.headquarters_address, c.logo_path,
         c.referente_user_id, p.username, p.email,
         coalesce(active.tournaments, '[]'::jsonb)
  from public.fefutin_clubs c
  join public.profiles p on p.id = c.referente_user_id
  left join lateral (
    select jsonb_agg(
      jsonb_build_object(
        'id', grouped.id,
        'tournament_id', grouped.tournament_id,
        'title', grouped.title,
        'category_label', concat_ws(' · ', grouped.turno, grouped.category_names),
        'turn_id', grouped.turn_id,
        'participation_request_id', grouped.participation_request_id
      )
      order by grouped.title, grouped.turno, grouped.category_names
    ) as tournaments
    from (
      select (array_agg(tcc.id order by cat.name))[1] as id,
        t.id as tournament_id, t.title, tt.id as turn_id, tt.turno,
        string_agg(cat.name, ' · ' order by cat.name) as category_names,
        tcc.participation_request_id
      from public.fefutin_tournament_category_clubs tcc
      join public.fefutin_tournament_categories tc on tc.id = tcc.tournament_category_id
      join public.fefutin_tournament_turns tt on tt.id = tc.turn_id
      join public.tournaments t on t.id = tc.tournament_id
      join public.fefutin_categories cat on cat.id = tc.category_id
      where tcc.club_id = c.id and tcc.status = 'aprobado'
      group by t.id, t.title, tt.id, tt.turno,
        tcc.participation_request_id,
        coalesce(tcc.participation_request_id, tcc.id)
    ) grouped
  ) active on true
  where c.is_active = true
    and p.role = 'referente'
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null
  order by c.name;
end;
$function$;

create or replace function public.get_fefutin_active_institutional_users()
returns table (
  user_id uuid, username text, email text, role text,
  club_id uuid, club_name text, created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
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
    raise exception 'No tenés permisos para consultar las funciones institucionales';
  end if;

  return query
  select p.id, p.username, p.email, p.role, p.club_id, c.name, p.created_at
  from public.profiles p
  left join public.fefutin_clubs c on c.id = p.club_id
  where p.approval_status = 'aprobado'
    and p.deactivated_at is null
    and p.role in ('referente', 'directivo')
    and (v_actor_role = 'admin' or p.role = 'referente')
  order by p.role, p.username;
end;
$function$;

create or replace function public.deactivate_fefutin_institutional_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_target public.profiles%rowtype;
begin
  select p.role into v_actor_role
  from public.profiles p
  where p.id = v_actor_id
    and p.approval_status = 'aprobado'
    and p.deactivated_at is null;

  if coalesce(v_actor_role, '') not in ('admin', 'directivo') then
    raise exception 'No tenés permisos para dar de baja funciones institucionales';
  end if;

  if p_user_id is null or p_user_id = v_actor_id then
    raise exception 'No podés dar de baja tu propia cuenta desde esta sección';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found
     or v_target.role not in ('referente', 'directivo')
     or v_target.approval_status <> 'aprobado'
     or v_target.deactivated_at is not null then
    raise exception 'La cuenta institucional ya no está activa o no existe';
  end if;

  if v_actor_role = 'directivo' and v_target.role <> 'referente' then
    raise exception 'Un directivo solo puede dar de baja cuentas de referentes';
  end if;

  update public.profiles
  set approval_status = 'baja', deactivated_at = now()
  where id = p_user_id;
end;
$function$;

revoke all on function public.get_fefutin_active_clubs() from public, anon;
revoke all on function public.get_fefutin_active_institutional_users() from public, anon;
revoke all on function public.deactivate_fefutin_institutional_user(uuid) from public, anon;
grant execute on function public.get_fefutin_active_clubs() to authenticated;
grant execute on function public.get_fefutin_active_institutional_users() to authenticated;
grant execute on function public.deactivate_fefutin_institutional_user(uuid) to authenticated;

-- FEFUTIN: no permitir bajas institucionales mientras el club tenga torneos activos.
-- Se conserva el historial y se evita desactivar un club que todavía compite.

drop function if exists public.get_fefutin_active_institutional_users();

create function public.get_fefutin_active_institutional_users()
returns table (
  user_id uuid,
  username text,
  email text,
  role text,
  club_id uuid,
  club_name text,
  created_at timestamptz,
  has_active_participations boolean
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
  select p.id, p.username, p.email, p.role, p.club_id, c.name, p.created_at,
    exists (
      select 1 from public.fefutin_tournament_category_clubs tcc
      where tcc.club_id = p.club_id and tcc.status = 'aprobado'
    )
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

  if v_target.role = 'referente'
     and v_target.club_id is not null
     and exists (
       select 1 from public.fefutin_tournament_category_clubs tcc
       where tcc.club_id = v_target.club_id and tcc.status = 'aprobado'
     ) then
    raise exception 'Antes de dar de baja al referente, quitá las participaciones activas de su club desde Torneos';
  end if;

  update public.profiles
  set approval_status = 'baja', deactivated_at = now()
  where id = p_user_id;
end;
$function$;

revoke all on function public.get_fefutin_active_institutional_users() from public, anon;
revoke all on function public.deactivate_fefutin_institutional_user(uuid) from public, anon;
grant execute on function public.get_fefutin_active_institutional_users() to authenticated;
grant execute on function public.deactivate_fefutin_institutional_user(uuid) to authenticated;

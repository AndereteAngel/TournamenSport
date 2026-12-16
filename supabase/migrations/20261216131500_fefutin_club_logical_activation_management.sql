-- FEFUTIN: altas y bajas lógicas de clubes sin borrar su historial.
-- Para dar de baja un club primero deben retirarse sus participaciones activas.

create or replace function public.get_fefutin_club_management_list()
returns table (
  club_id uuid,
  club_name text,
  headquarters_address text,
  logo_path text,
  referente_user_id uuid,
  referente_name text,
  referente_email text,
  is_active boolean,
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
    raise exception 'No tenés permisos para consultar el registro de clubes';
  end if;

  return query
  select c.id, c.name, c.headquarters_address, c.logo_path,
         c.referente_user_id, p.username, p.email, c.is_active,
         exists (
           select 1 from public.fefutin_tournament_category_clubs tcc
           where tcc.club_id = c.id and tcc.status = 'aprobado'
         )
  from public.fefutin_clubs c
  left join public.profiles p on p.id = c.referente_user_id
  order by c.name;
end;
$function$;

create or replace function public.set_fefutin_club_active(
  p_club_id uuid,
  p_is_active boolean
)
returns void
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
    raise exception 'No tenés permisos para modificar el estado del club';
  end if;

  if p_club_id is null or p_is_active is null then
    raise exception 'Faltan datos para actualizar el estado del club';
  end if;

  perform 1 from public.fefutin_clubs where id = p_club_id for update;
  if not found then
    raise exception 'No se encontró el club';
  end if;

  if not p_is_active and exists (
    select 1 from public.fefutin_tournament_category_clubs tcc
    where tcc.club_id = p_club_id and tcc.status = 'aprobado'
  ) then
    raise exception 'Antes de dar de baja el club, quitá sus participaciones activas desde Torneos';
  end if;

  update public.fefutin_clubs set is_active = p_is_active where id = p_club_id;
end;
$function$;

revoke all on function public.get_fefutin_club_management_list() from public, anon;
revoke all on function public.set_fefutin_club_active(uuid, boolean) from public, anon;
grant execute on function public.get_fefutin_club_management_list() to authenticated;
grant execute on function public.set_fefutin_club_active(uuid, boolean) to authenticated;

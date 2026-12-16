create or replace function public.approve_fefutin_access(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
    raise exception 'No tenés permisos para aprobar solicitudes';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found or v_target.approval_status <> 'pendiente' then
    raise exception 'La solicitud ya no está pendiente o no existe';
  end if;

  if v_target.requested_role not in ('directivo', 'arbitro', 'referente') then
    raise exception 'La solicitud no contiene un rol válido';
  end if;

  update public.profiles
  set role = v_target.requested_role,
      approval_status = 'aprobado',
      approved_by = v_actor_id,
      approved_at = now(),
      deactivated_at = null
  where id = p_user_id;

  insert into public.fefutin_access_audit (
    actor_id, target_user_id, action, old_role, new_role,
    old_status, new_status, details
  )
  values (
    v_actor_id, p_user_id, 'solicitud_aprobada',
    v_target.role, v_target.requested_role,
    v_target.approval_status, 'aprobado',
    jsonb_build_object('requested_role', v_target.requested_role)
  );
end;
$$;

create or replace function public.reject_fefutin_access(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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
    raise exception 'No tenés permisos para desestimar solicitudes';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found or v_target.approval_status <> 'pendiente' then
    raise exception 'La solicitud ya no está pendiente o no existe';
  end if;

  if v_target.requested_role not in ('directivo', 'arbitro', 'referente') then
    raise exception 'La solicitud no contiene un rol válido';
  end if;

  update public.profiles
  set role = 'visitante',
      approval_status = 'desestimado',
      approved_by = v_actor_id,
      approved_at = now()
  where id = p_user_id;

  insert into public.fefutin_access_audit (
    actor_id, target_user_id, action, old_role, new_role,
    old_status, new_status, details
  )
  values (
    v_actor_id, p_user_id, 'solicitud_desestimada',
    v_target.role, 'visitante',
    v_target.approval_status, 'desestimado',
    jsonb_build_object('requested_role', v_target.requested_role)
  );
end;
$$;

revoke all on function public.approve_fefutin_access(uuid) from public, anon;
revoke all on function public.reject_fefutin_access(uuid) from public, anon;
grant execute on function public.approve_fefutin_access(uuid) to authenticated;
grant execute on function public.reject_fefutin_access(uuid) to authenticated;
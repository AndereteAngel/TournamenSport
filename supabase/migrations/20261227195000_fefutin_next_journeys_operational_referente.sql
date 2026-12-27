-- Permite que el panel de próximas jornadas use el club de la sesión operativa
-- del referente invitado, sin modificar profiles.role ni profiles.club_id.
do $fix$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.get_fefutin_my_next_turn_journeys()'::regprocedure);
  v_old := $old$declare
  v_profile public.profiles%rowtype;
  v_result jsonb;
begin
  select p.* into v_profile
  from public.profiles p
  where p.id = auth.uid();

  if not found
     or v_profile.role <> 'referente'
     or v_profile.approval_status <> 'aprobado'
     or v_profile.deactivated_at is not null
     or v_profile.club_id is null then
    raise exception 'No tenes permisos para consultar las proximas jornadas del club';
  end if;$old$;
  v_new := $new$declare
  v_profile public.profiles%rowtype;
  v_result jsonb;
  v_operator_club_id uuid;
  v_club_id uuid;
  v_profile_found boolean := false;
begin
  select p.* into v_profile
  from public.profiles p
  where p.id = auth.uid();
  v_profile_found := found;

  select op.club_id into v_operator_club_id
  from public.fefutin_active_operator_session() op;

  v_club_id := coalesce(v_operator_club_id, v_profile.club_id);

  if v_club_id is null
     or (v_operator_club_id is null and (
       not v_profile_found
       or v_profile.role <> 'referente'
       or v_profile.approval_status <> 'aprobado'
       or v_profile.deactivated_at is not null
     )) then
    raise exception 'No tenes permisos para consultar las proximas jornadas del club';
  end if;$new$;
  if position(v_old in v_def) = 0 then
    raise exception 'No se encontró el bloque de autorización esperado; no se modificó la función';
  end if;
  v_def := replace(v_def, v_old, v_new);
  v_def := replace(v_def, 'v_profile.club_id', 'v_club_id');
  execute v_def;
end;
$fix$;

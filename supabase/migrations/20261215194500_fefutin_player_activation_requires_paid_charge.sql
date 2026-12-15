-- La habilitación de jugadores requiere que el cargo de fichaje esté pagado y acreditado.
CREATE OR REPLACE FUNCTION public.decide_fefutin_player(p_player_entry_id uuid, p_approve boolean)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_profile public.profiles%rowtype;
  v_roster_player public.fefutin_club_roster_players%rowtype;
  v_registry_id uuid;
  v_carnet text;
  v_previous_status text := 'pendiente';
  v_charge_status text;
begin
  select p.* into v_profile
  from public.profiles p
  where p.id=auth.uid();

  if not found
     or v_profile.role not in ('admin','directivo')
     or v_profile.approval_status<>'aprobado'
     or v_profile.deactivated_at is not null then
    raise exception 'No tenés permisos para aprobar altas de jugadores';
  end if;

  select rp.* into v_roster_player
  from public.fefutin_club_roster_players rp
  where rp.id=p_player_entry_id
    and rp.removed_at is null
  for update;

  if not found then
    raise exception 'No se encontró el jugador del plantel permanente';
  end if;

  if v_roster_player.approval_status<>'pendiente' then
    raise exception 'Este jugador ya fue revisado';
  end if;

  if not p_approve then
    update public.fefutin_club_roster_players
    set approval_status='rechazado',updated_at=now()
    where id=v_roster_player.id;
    return 'RECHAZADO';
  end if;

  select ch.status into v_charge_status
  from public.fefutin_player_charges ch
  where ch.roster_player_id=v_roster_player.id
  for update;

  if not found then
    raise exception 'El jugador no tiene un cargo de fichaje registrado. No se puede aprobar hasta regularizar el cargo.';
  end if;

  if v_charge_status <> 'pagado' then
    raise exception 'El fichaje debe estar pagado y acreditado antes de habilitar al jugador.';
  end if;

  if nullif(trim(v_roster_player.dni),'') is null
     or v_roster_player.birth_date is null
     or nullif(trim(v_roster_player.first_name),'') is null
     or nullif(trim(v_roster_player.last_name),'') is null then
    raise exception 'La ficha necesita nombre, apellido, DNI y fecha de nacimiento para generar el carnet';
  end if;

  select fp.id,
    case
      when fp.verification_status='no_habilitado' or fp.carnet_status='no_habilitado'
      then 'no_habilitado'
      else 'habilitado'
    end
  into v_registry_id,v_previous_status
  from public.fefutin_players fp
  where regexp_replace(coalesce(fp.dni,''),'[^0-9]','','g')=v_roster_player.identity_key
  order by fp.created_at asc
  limit 1
  for update;

  if v_registry_id is not null and v_previous_status='no_habilitado' then
    raise exception 'Este DNI ya tiene un carnet NO HABILITADO por sanción. Debe revisarlo Admin/Directivo antes de cualquier nueva habilitación.';
  end if;

  if v_registry_id is null then
    v_previous_status:='pendiente';
    insert into public.fefutin_players (
      dni,first_name,last_name,birth_date,photo_path,approved_by,carnet_status,verification_status
    ) values (
      v_roster_player.dni,v_roster_player.first_name,v_roster_player.last_name,
      v_roster_player.birth_date,v_roster_player.photo_path,auth.uid(),'habilitado','habilitado'
    )
    returning id,carnet_number into v_registry_id,v_carnet;
  else
    update public.fefutin_players
    set first_name=v_roster_player.first_name,
        last_name=v_roster_player.last_name,
        birth_date=v_roster_player.birth_date,
        photo_path=coalesce(v_roster_player.photo_path,photo_path)
    where id=v_registry_id
      and status='aprobado'
      and carnet_status='habilitado'
      and verification_status='habilitado'
    returning carnet_number into v_carnet;

    if v_carnet is null then
      raise exception 'El registro oficial del DNI está rechazado o requiere revisión administrativa.';
    end if;
  end if;

  update public.fefutin_club_roster_players
  set approval_status='aprobado',
      registry_player_id=v_registry_id,
      updated_at=now()
  where id=v_roster_player.id;

  if v_previous_status<>'habilitado' then
    insert into public.fefutin_player_status_history (
      player_entry_id,registry_player_id,roster_player_id,
      previous_status,new_status,reason,changed_by
    ) values (
      null,v_registry_id,v_roster_player.id,v_previous_status,'habilitado',
      case when v_charge_status='pagado'
        then 'Alta inicial habilitada por Admin/Directivo con fichaje saldado'
        else 'Alta inicial habilitada por Admin/Directivo con fichaje saldado'
      end,
      auth.uid()
    );
  end if;

  return v_carnet;
end;
$function$

CREATE OR REPLACE FUNCTION public.decide_fefutin_player_with_exception(p_player_entry_id uuid, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  raise exception 'Las habilitaciones por excepción fueron desactivadas. El fichaje debe estar pagado y acreditado antes de habilitar al jugador.';
end;
$function$;
REVOKE EXECUTE ON FUNCTION public.decide_fefutin_player_with_exception(uuid, text) FROM PUBLIC, anon, authenticated;

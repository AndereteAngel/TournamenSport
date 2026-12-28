-- Permite habilitar jugadores liberados del fichaje y mostrar su estado en el buzón.
-- La liberación conserva el importe histórico del cargo, pero lo marca EXONERADO:
-- no suma deuda, no se puede seleccionar para transferencias y queda visible en Pagos y compras.

DO $$
DECLARE
  v_def text;
  v_old text;
BEGIN
  v_def := pg_get_functiondef('public.decide_fefutin_player(uuid,boolean)'::regprocedure);
  v_old := 'decide_fefutin_player(p_player_entry_id uuid, p_approve boolean)';
  IF position(v_old in v_def)=0 THEN RAISE EXCEPTION 'No se encontró la firma original de decide_fefutin_player'; END IF;
  v_def := replace(v_def, v_old, 'decide_fefutin_player(p_player_entry_id uuid, p_approve boolean, p_exempt_fee boolean DEFAULT false)');

  v_old := '  v_charge_id uuid;';
  IF position(v_old in v_def)=0 THEN RAISE EXCEPTION 'No se encontró variable de cargo'; END IF;
  v_def := replace(v_def, v_old, '  v_charge_id uuid;'||E'\n  v_charge_status text;');

  v_old := '  select ch.id into v_charge_id
  from public.fefutin_player_charges ch
  where ch.roster_player_id=v_roster_player.id
  for update;';
  IF position(v_old in v_def)=0 THEN RAISE EXCEPTION 'No se encontró consulta de cargo'; END IF;
  v_def := replace(v_def, v_old, '  select ch.id,ch.status into v_charge_id,v_charge_status
  from public.fefutin_player_charges ch
  where ch.roster_player_id=v_roster_player.id
  for update;');

  v_old := '  -- La decisión explícita de Admin/Directivo de habilitar confirma que el fichaje fue cobrado.
  update public.fefutin_player_charges
  set status=''pagado'',
      paid_at=coalesce(paid_at,now()),
      updated_at=now()
  where id=v_charge_id;';
  IF position(v_old in v_def)=0 THEN RAISE EXCEPTION 'No se encontró actualización original del cargo'; END IF;
  v_def := replace(v_def, v_old, '  -- La habilitación normal confirma el pago; la liberación exime el cargo sin registrar cobro.
  if p_exempt_fee then
    if v_charge_status not in (''pendiente'',''exonerado'') then
      raise exception ''No se puede liberar un fichaje que ya fue pagado o anulado.'';
    end if;
    if exists (select 1 from public.fefutin_payment_items pi where pi.charge_id=v_charge_id) then
      raise exception ''Este fichaje ya integra un movimiento de pago. Primero debe resolverse ese movimiento.'';
    end if;
    update public.fefutin_player_charges
    set status=''exonerado'',paid_at=null,updated_at=now()
    where id=v_charge_id;
  else
    update public.fefutin_player_charges
    set status=''pagado'',paid_at=coalesce(paid_at,now()),updated_at=now()
    where id=v_charge_id;
  end if;');

  v_old := '''Alta inicial habilitada por Admin/Directivo; la habilitación confirma el pago del fichaje'',';
  IF position(v_old in v_def)=0 THEN RAISE EXCEPTION 'No se encontró motivo histórico de habilitación'; END IF;
  v_def := replace(v_def, v_old, 'case when p_exempt_fee then ''Alta inicial liberada sin cargo por Admin/Directivo'' else ''Alta inicial habilitada por Admin/Directivo; la habilitación confirma el pago del fichaje'' end,');

  v_def := replace(v_def, 'if v_previous_status<>''habilitado'' then', 'if v_previous_status<>''habilitado'' or p_exempt_fee then');
  DROP FUNCTION public.decide_fefutin_player(uuid,boolean);
  EXECUTE v_def;
  REVOKE ALL ON FUNCTION public.decide_fefutin_player(uuid,boolean,boolean) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.decide_fefutin_player(uuid,boolean,boolean) TO authenticated;

  v_def := pg_get_functiondef('public.get_fefutin_player_registry_overview()'::regprocedure);
  v_def := replace(v_def,'tournament_id uuid)','tournament_id uuid, charge_status text)');
  v_def := regexp_replace(
    v_def,
    'null::uuid[\r\n]+  from public\.fefutin_club_roster_players rp',
    'null::uuid,'||chr(10)||'    ch.status'||chr(13)||chr(10)||'  from public.fefutin_club_roster_players rp'
  );
  v_def := replace(
    v_def,
    '  left join public.fefutin_players fp on fp.id = rp.registry_player_id',
    '  left join public.fefutin_players fp on fp.id = rp.registry_player_id'||E'\n  left join public.fefutin_player_charges ch on ch.roster_player_id = rp.id'
  );
  IF position('charge_status text' in v_def)=0 OR position('ch.status' in v_def)=0 THEN
    RAISE EXCEPTION 'No se pudo extender el resumen del padrón con el estado del cargo';
  END IF;
  DROP FUNCTION public.get_fefutin_player_registry_overview();
  EXECUTE v_def;
  REVOKE ALL ON FUNCTION public.get_fefutin_player_registry_overview() FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_fefutin_player_registry_overview() TO authenticated;
END $$;

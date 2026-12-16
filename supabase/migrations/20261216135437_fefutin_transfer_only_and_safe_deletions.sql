DROP FUNCTION IF EXISTS public.apply_fefutin_payment_order_update(text,text,text,text,numeric,numeric,text,text);
ALTER TABLE public.fefutin_payments ALTER COLUMN provider SET DEFAULT 'transfer';
UPDATE public.fefutin_payments SET provider='transfer' WHERE provider IS DISTINCT FROM 'transfer';
ALTER TABLE public.fefutin_payments
  DROP COLUMN IF EXISTS provider_preference_id,
  DROP COLUMN IF EXISTS provider_payment_id,
  DROP COLUMN IF EXISTS checkout_url,
  DROP COLUMN IF EXISTS provider_status,
  DROP COLUMN IF EXISTS provider_status_detail,
  DROP COLUMN IF EXISTS webhook_received_at,
  DROP COLUMN IF EXISTS provider_order_id,
  DROP COLUMN IF EXISTS provider_idempotency_key;

ALTER TABLE public.fefutin_player_charges
  ALTER COLUMN roster_player_id DROP NOT NULL,
  ALTER COLUMN club_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS player_name_snapshot text,
  ADD COLUMN IF NOT EXISTS club_name_snapshot text,
  ADD COLUMN IF NOT EXISTS category_label_snapshot text;

CREATE OR REPLACE FUNCTION public.begin_fefutin_payment(p_user_id uuid, p_charge_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_profile public.profiles%rowtype; v_payment_id uuid; v_external_reference text;
  v_total numeric(12,2); v_count integer; v_items jsonb;
BEGIN
  IF p_user_id IS NULL OR p_charge_ids IS NULL OR cardinality(p_charge_ids)<1 OR cardinality(p_charge_ids)>50 THEN
    RAISE EXCEPTION 'Seleccioná entre 1 y 50 fichajes pendientes';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_charge_ids) x)<>cardinality(p_charge_ids) THEN
    RAISE EXCEPTION 'La selección contiene cargos duplicados';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id=p_user_id FOR SHARE;
  IF NOT FOUND OR v_profile.role<>'referente' OR v_profile.approval_status<>'aprobado'
     OR v_profile.deactivated_at IS NOT NULL OR v_profile.club_id IS NULL THEN
    RAISE EXCEPTION 'Solo un referente activo y aprobado puede iniciar pagos de su club';
  END IF;
  PERFORM ch.id FROM public.fefutin_player_charges ch WHERE ch.id=ANY(p_charge_ids) ORDER BY ch.id FOR UPDATE;
  SELECT count(*),coalesce(sum(ch.amount),0) INTO v_count,v_total
  FROM public.fefutin_player_charges ch
  WHERE ch.id=ANY(p_charge_ids) AND ch.club_id=v_profile.club_id AND ch.status='pendiente';
  IF v_count<>cardinality(p_charge_ids) OR v_total<=0 THEN
    RAISE EXCEPTION 'Uno o más cargos ya no están pendientes o no pertenecen a tu club';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fefutin_payment_items pi
    JOIN public.fefutin_payments pay ON pay.id=pi.payment_id
    WHERE pi.charge_id=ANY(p_charge_ids) AND pay.status='pending') THEN
    RAISE EXCEPTION 'Hay una transferencia pendiente para uno o más fichajes. Verificá ese movimiento antes de generar otro';
  END IF;
  v_payment_id:=gen_random_uuid();
  v_external_reference:='FEFUTIN-'||v_payment_id::text;
  INSERT INTO public.fefutin_payments(id,provider,status,amount,currency,external_reference,payer_user_id,metadata)
  VALUES(v_payment_id,'transfer','pending',v_total,'ARS',v_external_reference,p_user_id,
    jsonb_build_object('flow','player_fichaje','charge_count',v_count,'payment_method','bank_transfer','alias','Fefutin2024'));
  INSERT INTO public.fefutin_payment_items(payment_id,charge_id,amount)
  SELECT v_payment_id,ch.id,ch.amount FROM public.fefutin_player_charges ch WHERE ch.id=ANY(p_charge_ids);
  SELECT jsonb_agg(jsonb_build_object(
    'title',left(ch.concept_name||' - '||trim(coalesce(rp.first_name,'')||' '||coalesce(rp.last_name,'')),250),
    'quantity',1,'unit_price',round(ch.amount,2)::text
  ) ORDER BY rp.last_name,rp.first_name)
  INTO v_items
  FROM public.fefutin_payment_items pi
  JOIN public.fefutin_player_charges ch ON ch.id=pi.charge_id
  LEFT JOIN public.fefutin_club_roster_players rp ON rp.id=ch.roster_player_id
  WHERE pi.payment_id=v_payment_id;
  RETURN jsonb_build_object('payment_id',v_payment_id,'external_reference',v_external_reference,
    'amount',round(v_total,2)::text,'currency','ARS','items',coalesce(v_items,'[]'::jsonb));
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_fefutin_payment_charge_overview()
RETURNS TABLE(id uuid,club_id uuid,amount numeric,currency text,status text,created_at timestamptz,paid_at timestamptz,
concept_name text,player_first_name text,player_last_name text,player_approval_status text,category_label text,club_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE v_profile public.profiles%rowtype;
BEGIN
  SELECT p.* INTO v_profile FROM public.profiles p WHERE p.id=auth.uid();
  IF NOT FOUND OR v_profile.role NOT IN ('admin','directivo','referente')
     OR v_profile.approval_status<>'aprobado' OR v_profile.deactivated_at IS NOT NULL THEN
    RAISE EXCEPTION 'No tenés permisos para consultar los pagos FEFUTIN';
  END IF;
  RETURN QUERY
  SELECT ch.id,ch.club_id,ch.amount,ch.currency,ch.status,ch.created_at,ch.paid_at,ch.concept_name,
    coalesce(rp.first_name,split_part(ch.player_name_snapshot,' ',2)),
    coalesce(rp.last_name,split_part(ch.player_name_snapshot,' ',1)),
    rp.approval_status,coalesce(cr.category_label,ch.category_label_snapshot),coalesce(c.name,ch.club_name_snapshot)
  FROM public.fefutin_player_charges ch
  LEFT JOIN public.fefutin_club_roster_players rp ON rp.id=ch.roster_player_id
  LEFT JOIN public.fefutin_club_rosters cr ON cr.id=rp.roster_id
  LEFT JOIN public.fefutin_clubs c ON c.id=ch.club_id
  WHERE v_profile.role IN ('admin','directivo') OR (v_profile.role='referente' AND ch.club_id=v_profile.club_id)
  ORDER BY ch.created_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_fefutin_player(p_roster_player_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_role text; v_registry_id uuid; v_roster_id uuid; v_first_name text; v_last_name text;
  v_category_label text; v_paths jsonb;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id=auth.uid() AND approval_status='aprobado' AND deactivated_at IS NULL;
  IF coalesce(v_role,'') NOT IN ('admin','directivo') THEN RAISE EXCEPTION 'No tenés permisos para eliminar jugadores.'; END IF;
  SELECT rp.registry_player_id,rp.roster_id,rp.first_name,rp.last_name,r.category_label
    INTO v_registry_id,v_roster_id,v_first_name,v_last_name,v_category_label
  FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id
  WHERE rp.id=p_roster_player_id FOR UPDATE OF rp;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el jugador.'; END IF;
  SELECT jsonb_build_object(
    'photo',CASE WHEN rp.photo_path IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.fefutin_club_roster_players x WHERE x.id<>rp.id AND x.photo_path=rp.photo_path) THEN rp.photo_path ELSE '' END,
    'dni_front',CASE WHEN rp.dni_front_path IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.fefutin_club_roster_players x WHERE x.id<>rp.id AND x.dni_front_path=rp.dni_front_path) THEN rp.dni_front_path ELSE '' END,
    'dni_back',CASE WHEN rp.dni_back_path IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.fefutin_club_roster_players x WHERE x.id<>rp.id AND x.dni_back_path=rp.dni_back_path) THEN rp.dni_back_path ELSE '' END
  ) INTO v_paths FROM public.fefutin_club_roster_players rp WHERE rp.id=p_roster_player_id;
  DELETE FROM public.fefutin_category_club_players WHERE roster_player_id=p_roster_player_id;
  DELETE FROM public.fefutin_lista_buena_fe_jugadores WHERE roster_player_id=p_roster_player_id;
  UPDATE public.fefutin_player_charges
  SET player_name_snapshot=trim(coalesce(v_last_name,'')||', '||coalesce(v_first_name,'')),
      category_label_snapshot=v_category_label,roster_player_id=NULL,updated_at=now()
  WHERE roster_player_id=p_roster_player_id;
  DELETE FROM public.fefutin_player_status_history
  WHERE roster_player_id=p_roster_player_id OR player_entry_id=p_roster_player_id
    OR (v_registry_id IS NOT NULL AND registry_player_id=v_registry_id AND NOT EXISTS(
      SELECT 1 FROM public.fefutin_club_roster_players x WHERE x.registry_player_id=v_registry_id AND x.id<>p_roster_player_id));
  UPDATE public.fefutin_match_sheet_players SET player_id=NULL WHERE player_id=v_registry_id;
  DELETE FROM public.fefutin_club_roster_players WHERE id=p_roster_player_id;
  IF v_registry_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.fefutin_club_roster_players WHERE registry_player_id=v_registry_id)
    THEN DELETE FROM public.fefutin_players WHERE id=v_registry_id; END IF;
  IF v_roster_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.fefutin_club_roster_players WHERE roster_id=v_roster_id)
    THEN DELETE FROM public.fefutin_club_rosters WHERE id=v_roster_id; END IF;
  RETURN jsonb_build_object('deleted_player_id',p_roster_player_id,'storage_paths',v_paths);
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_fefutin_club(p_club_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_role text; v_registry_ids uuid[]; v_logo text; v_club_name text;
  v_player_photos jsonb; v_player_dni jsonb; v_jornada_photos jsonb;
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id=auth.uid() AND approval_status='aprobado' AND deactivated_at IS NULL;
  IF coalesce(v_role,'') NOT IN ('admin','directivo') THEN RAISE EXCEPTION 'No tenés permisos para eliminar clubes.'; END IF;
  PERFORM 1 FROM public.fefutin_clubs WHERE id=p_club_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el club.'; END IF;
  SELECT logo_path,name INTO v_logo,v_club_name FROM public.fefutin_clubs WHERE id=p_club_id;
  SELECT coalesce(jsonb_agg(rp.photo_path),'[]'::jsonb) INTO v_player_photos
  FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id
  WHERE r.club_id=p_club_id AND rp.photo_path IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.fefutin_club_roster_players x JOIN public.fefutin_club_rosters xr ON xr.id=x.roster_id
    WHERE xr.club_id<>p_club_id AND x.photo_path=rp.photo_path);
  SELECT coalesce(jsonb_agg(d.path),'[]'::jsonb) INTO v_player_dni FROM (
    SELECT rp.dni_front_path path FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id
    WHERE r.club_id=p_club_id AND rp.dni_front_path IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM public.fefutin_club_roster_players x JOIN public.fefutin_club_rosters xr ON xr.id=x.roster_id
      WHERE xr.club_id<>p_club_id AND x.dni_front_path=rp.dni_front_path)
    UNION
    SELECT rp.dni_back_path FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id
    WHERE r.club_id=p_club_id AND rp.dni_back_path IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM public.fefutin_club_roster_players x JOIN public.fefutin_club_rosters xr ON xr.id=x.roster_id
      WHERE xr.club_id<>p_club_id AND x.dni_back_path=rp.dni_back_path)
  ) d;
  SELECT coalesce(jsonb_agg(p.storage_path),'[]'::jsonb) INTO v_jornada_photos
  FROM public.fefutin_jornada_photos p WHERE p.match_sheet_id IN(
    SELECT s.id FROM public.fefutin_match_sheets s JOIN public.fefutin_matches m ON m.id=s.normalized_match_id
    WHERE m.local_club_id=p_club_id OR m.visitor_club_id=p_club_id) AND p.storage_path IS NOT NULL;
  SELECT coalesce(array_agg(DISTINCT rp.registry_player_id) FILTER(WHERE rp.registry_player_id IS NOT NULL),'{}'::uuid[])
  INTO v_registry_ids FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id WHERE r.club_id=p_club_id;
  DELETE FROM public.fefutin_lista_buena_fe_jugadores WHERE roster_player_id IN(
    SELECT rp.id FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id WHERE r.club_id=p_club_id);
  DELETE FROM public.fefutin_listas_buena_fe WHERE competencia_club_id IN(SELECT id FROM public.fefutin_competencia_clubes WHERE club_id=p_club_id);
  DELETE FROM public.fefutin_category_club_players WHERE tournament_category_club_id IN(SELECT id FROM public.fefutin_tournament_category_clubs WHERE club_id=p_club_id);

  UPDATE public.fefutin_player_charges SET club_name_snapshot=v_club_name,updated_at=now() WHERE club_id=p_club_id;
  UPDATE public.fefutin_player_charges ch
  SET player_name_snapshot=coalesce(trim(rp.last_name||', '||rp.first_name),ch.player_name_snapshot),
      category_label_snapshot=coalesce(r.category_label,ch.category_label_snapshot),roster_player_id=NULL,updated_at=now()
  FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id
  WHERE ch.roster_player_id=rp.id AND r.club_id=p_club_id;
  UPDATE public.fefutin_player_charges SET club_id=NULL,updated_at=now() WHERE club_id=p_club_id;

  DELETE FROM public.fefutin_player_status_history
  WHERE roster_player_id IN(SELECT rp.id FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id WHERE r.club_id=p_club_id)
     OR player_entry_id IN(SELECT rp.id FROM public.fefutin_club_roster_players rp JOIN public.fefutin_club_rosters r ON r.id=rp.roster_id WHERE r.club_id=p_club_id)
     OR (registry_player_id=ANY(v_registry_ids) AND NOT EXISTS(
       SELECT 1 FROM public.fefutin_club_roster_players x JOIN public.fefutin_club_rosters xr ON xr.id=x.roster_id
       WHERE x.registry_player_id=public.fefutin_player_status_history.registry_player_id AND xr.club_id<>p_club_id));
  DELETE FROM public.fefutin_match_sheet_players sp WHERE sp.match_sheet_id IN(
    SELECT s.id FROM public.fefutin_match_sheets s JOIN public.fefutin_matches m ON m.id=s.normalized_match_id
    WHERE m.local_club_id=p_club_id OR m.visitor_club_id=p_club_id);
  DELETE FROM public.fefutin_jornada_photos p WHERE p.match_sheet_id IN(
    SELECT s.id FROM public.fefutin_match_sheets s JOIN public.fefutin_matches m ON m.id=s.normalized_match_id
    WHERE m.local_club_id=p_club_id OR m.visitor_club_id=p_club_id);
  DELETE FROM public.fefutin_match_sheets s WHERE s.normalized_match_id IN(
    SELECT m.id FROM public.fefutin_matches m WHERE m.local_club_id=p_club_id OR m.visitor_club_id=p_club_id);
  DELETE FROM public.fefutin_matches WHERE local_club_id=p_club_id OR visitor_club_id=p_club_id;
  DELETE FROM public.fefutin_tournament_category_clubs WHERE club_id=p_club_id;
  DELETE FROM public.fefutin_turn_participation_requests WHERE club_id=p_club_id;
  DELETE FROM public.fefutin_clubes_inscriptos WHERE club_id=p_club_id;
  DELETE FROM public.fefutin_club_documents WHERE club_id=p_club_id;
  UPDATE public.profiles SET club_id=NULL WHERE club_id=p_club_id;
  UPDATE public.fefutin_clubs SET referente_user_id=NULL WHERE id=p_club_id;
  DELETE FROM public.fefutin_club_roster_players WHERE roster_id IN(SELECT id FROM public.fefutin_club_rosters WHERE club_id=p_club_id);
  DELETE FROM public.fefutin_club_rosters WHERE club_id=p_club_id;
  DELETE FROM public.fefutin_competencia_clubes WHERE club_id=p_club_id;
  DELETE FROM public.fefutin_clubs WHERE id=p_club_id;
  DELETE FROM public.fefutin_players fp WHERE fp.id=ANY(v_registry_ids)
    AND NOT EXISTS(SELECT 1 FROM public.fefutin_club_roster_players rp WHERE rp.registry_player_id=fp.id);
  RETURN jsonb_build_object('deleted_club_id',p_club_id,'storage_paths',jsonb_build_object(
    'club_logo',coalesce(v_logo,''),'player_photos',v_player_photos,'player_dni',v_player_dni,'jornada_photos',v_jornada_photos));
END;
$function$;

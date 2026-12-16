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
    coalesce(rp.first_name,split_part(ch.player_name_snapshot,', ',2)),
    coalesce(rp.last_name,split_part(ch.player_name_snapshot,', ',1)),
    rp.approval_status,coalesce(cr.category_label,ch.category_label_snapshot),coalesce(c.name,ch.club_name_snapshot)
  FROM public.fefutin_player_charges ch
  LEFT JOIN public.fefutin_club_roster_players rp ON rp.id=ch.roster_player_id
  LEFT JOIN public.fefutin_club_rosters cr ON cr.id=rp.roster_id
  LEFT JOIN public.fefutin_clubs c ON c.id=ch.club_id
  WHERE v_profile.role IN ('admin','directivo') OR (v_profile.role='referente' AND ch.club_id=v_profile.club_id)
  ORDER BY ch.created_at DESC;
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

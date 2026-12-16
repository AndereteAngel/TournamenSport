CREATE OR REPLACE FUNCTION public.delete_fefutin_tournament(p_tournament_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_profile public.profiles%rowtype;
  v_turn_ids uuid[] := '{}'::uuid[];
  v_journey_ids uuid[] := '{}'::uuid[];
  v_category_ids uuid[] := '{}'::uuid[];
  v_photo_paths jsonb := '[]'::jsonb;
BEGIN
  SELECT p.* INTO v_profile FROM public.profiles p WHERE p.id=auth.uid();
  IF NOT FOUND OR v_profile.role NOT IN ('admin','directivo')
     OR v_profile.approval_status<>'aprobado' OR v_profile.deactivated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Solo Admin o Directivo habilitado puede eliminar torneos';
  END IF;
  PERFORM 1 FROM public.tournaments t WHERE t.id=p_tournament_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró el torneo solicitado'; END IF;

  SELECT coalesce(array_agg(id),'{}'::uuid[]) INTO v_turn_ids
  FROM public.fefutin_tournament_turns WHERE tournament_id=p_tournament_id;
  SELECT coalesce(array_agg(id),'{}'::uuid[]) INTO v_category_ids
  FROM public.fefutin_tournament_categories WHERE tournament_id=p_tournament_id OR turn_id=ANY(v_turn_ids);
  SELECT coalesce(array_agg(id),'{}'::uuid[]) INTO v_journey_ids
  FROM public.fefutin_turn_journeys WHERE turn_id=ANY(v_turn_ids);

  SELECT coalesce(jsonb_agg(DISTINCT p.storage_path),'[]'::jsonb) INTO v_photo_paths
  FROM public.fefutin_jornada_photos p
  WHERE p.storage_path IS NOT NULL AND (
    p.tournament_id=p_tournament_id OR p.turn_id=ANY(v_turn_ids)
    OR p.turn_journey_id=ANY(v_journey_ids)
    OR p.match_sheet_id IN (
      SELECT s.id FROM public.fefutin_match_sheets s
      WHERE s.tournament_id=p_tournament_id OR s.turn_id=ANY(v_turn_ids)
         OR s.tournament_category_id=ANY(v_category_ids)
    )
  );

  PERFORM set_config('app.fefutin_tournament_delete','authorized',true);

  DELETE FROM public.fefutin_match_sheet_players sp
  WHERE sp.match_sheet_id IN (
    SELECT s.id FROM public.fefutin_match_sheets s
    WHERE s.tournament_id=p_tournament_id OR s.turn_id=ANY(v_turn_ids)
       OR s.tournament_category_id=ANY(v_category_ids)
  );
  DELETE FROM public.fefutin_jornada_photos p
  WHERE p.tournament_id=p_tournament_id OR p.turn_id=ANY(v_turn_ids)
     OR p.turn_journey_id=ANY(v_journey_ids)
     OR p.match_sheet_id IN (
       SELECT s.id FROM public.fefutin_match_sheets s
       WHERE s.tournament_id=p_tournament_id OR s.turn_id=ANY(v_turn_ids)
          OR s.tournament_category_id=ANY(v_category_ids)
     );

  -- Las planillas de jornada pueden agrupar varios torneos. Retirar solo el torneo
  -- eliminado y conservar la planilla mientras queden otros torneos asociados.
  UPDATE public.fefutin_jornada_sheets js
  SET tournament_ids=array_remove(js.tournament_ids,p_tournament_id),
      tournament_id=CASE
        WHEN js.tournament_id=p_tournament_id
        THEN (array_remove(js.tournament_ids,p_tournament_id))[1]
        ELSE js.tournament_id
      END
  WHERE js.tournament_id=p_tournament_id OR p_tournament_id=ANY(js.tournament_ids);

  DELETE FROM public.fefutin_jornada_sheets js
  WHERE cardinality(js.tournament_ids)=0
    AND (js.tournament_id IS NULL OR js.tournament_id=p_tournament_id)
    AND (js.turn_id=ANY(v_turn_ids) OR js.turn_journey_id=ANY(v_journey_ids) OR js.tournament_id IS NULL);

  DELETE FROM public.fefutin_match_sheets s
  WHERE s.tournament_id=p_tournament_id OR s.turn_id=ANY(v_turn_ids)
     OR s.tournament_category_id=ANY(v_category_ids)
     OR s.normalized_match_id IN (
       SELECT m.id FROM public.fefutin_matches m
       JOIN public.fefutin_rounds r ON r.id=m.round_id
       WHERE r.tournament_category_id=ANY(v_category_ids) OR r.turn_journey_id=ANY(v_journey_ids)
     );
  DELETE FROM public.fefutin_matches m
  WHERE m.round_id IN (
    SELECT r.id FROM public.fefutin_rounds r
    WHERE r.tournament_category_id=ANY(v_category_ids) OR r.turn_journey_id=ANY(v_journey_ids)
  );
  DELETE FROM public.fefutin_rounds r
  WHERE r.tournament_category_id=ANY(v_category_ids) OR r.turn_journey_id=ANY(v_journey_ids);
  DELETE FROM public.fefutin_tournament_category_clubs WHERE tournament_category_id=ANY(v_category_ids);
  DELETE FROM public.fefutin_turn_journeys WHERE id=ANY(v_journey_ids);
  DELETE FROM public.fefutin_tournament_categories WHERE id=ANY(v_category_ids);
  DELETE FROM public.fefutin_turn_participation_requests WHERE tournament_id=p_tournament_id OR turn_id=ANY(v_turn_ids);
  DELETE FROM public.fefutin_tournament_turns WHERE id=ANY(v_turn_ids);
  DELETE FROM public.tournaments WHERE id=p_tournament_id;

  PERFORM set_config('app.fefutin_tournament_delete','',true);
  RETURN jsonb_build_object('deleted_tournament_id',p_tournament_id,'photo_storage_paths',v_photo_paths);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.fefutin_tournament_delete','',true);
  RAISE;
END;
$function$
;

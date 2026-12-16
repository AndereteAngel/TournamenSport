CREATE OR REPLACE FUNCTION public.get_fefutin_tournament_turn_ids()
RETURNS TABLE(id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT tt.id
  FROM public.fefutin_tournament_turns tt
  JOIN public.tournaments t ON t.id=tt.tournament_id
  WHERE t.is_public=true
     OR public.has_fefutin_role(ARRAY['admin','directivo'])
  ORDER BY tt.id;
$function$;

-- Retirar entradas antiguas que ya no utiliza el frontend normalizado.
DROP FUNCTION IF EXISTS public.fefutin_nueva_solicitud_participacion(uuid);
DROP FUNCTION IF EXISTS public.submit_fefutin_club_registration(text,text,text,text,text,jsonb);
DROP FUNCTION IF EXISTS public.verify_fefutin_player_for_match(uuid,uuid,text);

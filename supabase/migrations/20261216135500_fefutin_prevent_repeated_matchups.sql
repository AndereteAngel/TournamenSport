CREATE OR REPLACE FUNCTION public.prevent_fefutin_duplicate_matchup_per_category()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  v_category_id uuid;
BEGIN
  SELECT r.tournament_category_id
    INTO v_category_id
  FROM public.fefutin_rounds r
  WHERE r.id = NEW.round_id;

  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'No se encontró la categoría del partido';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_category_id::text, 734921)
  );

  IF EXISTS (
    SELECT 1
    FROM public.fefutin_matches m
    JOIN public.fefutin_rounds r ON r.id = m.round_id
    WHERE r.tournament_category_id = v_category_id
      AND m.id IS DISTINCT FROM NEW.id
      AND LEAST(m.local_club_id, m.visitor_club_id)
          = LEAST(NEW.local_club_id, NEW.visitor_club_id)
      AND GREATEST(m.local_club_id, m.visitor_club_id)
          = GREATEST(NEW.local_club_id, NEW.visitor_club_id)
  ) THEN
    RAISE EXCEPTION 'Este cruce ya existe en otra jornada de la misma categoría. No se puede repetir.';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_fefutin_prevent_duplicate_matchup
ON public.fefutin_matches;

CREATE TRIGGER trg_fefutin_prevent_duplicate_matchup
BEFORE INSERT OR UPDATE OF round_id, local_club_id, visitor_club_id
ON public.fefutin_matches
FOR EACH ROW
EXECUTE FUNCTION public.prevent_fefutin_duplicate_matchup_per_category();

REVOKE ALL ON FUNCTION public.prevent_fefutin_duplicate_matchup_per_category()
FROM PUBLIC, anon, authenticated, service_role;

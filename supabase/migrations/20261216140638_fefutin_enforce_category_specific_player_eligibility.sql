CREATE OR REPLACE FUNCTION public.sync_fefutin_category_club_player_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_club_id uuid;
  v_category_label text;
BEGIN
  SELECT cr.club_id,cr.category_label
    INTO v_club_id,v_category_label
  FROM public.fefutin_club_rosters cr
  WHERE cr.id=NEW.roster_id;

  IF NEW.removed_at IS NOT NULL THEN
    DELETE FROM public.fefutin_category_club_players
    WHERE roster_player_id=NEW.id;
    RETURN NEW;
  END IF;

  IF v_club_id IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.fefutin_category_club_players(
    tournament_category_club_id,roster_player_id,jersey_number,sort_order,status
  )
  SELECT
    tcc.id,NEW.id,'',
    coalesce((SELECT max(existing.sort_order)+1
      FROM public.fefutin_category_club_players existing
      WHERE existing.tournament_category_club_id=tcc.id),0),
    CASE NEW.approval_status
      WHEN 'aprobado' THEN 'aprobado'
      WHEN 'rechazado' THEN 'rechazado'
      ELSE 'pendiente'
    END
  FROM public.fefutin_tournament_category_clubs tcc
  JOIN public.fefutin_tournament_categories tc ON tc.id=tcc.tournament_category_id
  JOIN public.fefutin_categories cat ON cat.id=tc.category_id
  JOIN public.fefutin_branches b ON b.id=cat.branch_id
  WHERE tcc.club_id=v_club_id
    AND tcc.status='aprobado'
    AND lower(trim(v_category_label))=lower(trim(
      CASE WHEN b.name='Baby fútbol'
        THEN 'Infantil · '||replace(cat.name,'Cat. ','')
        ELSE b.name||' · '||cat.name END
    ))
  ON CONFLICT(tournament_category_club_id,roster_player_id)
  DO UPDATE SET status=EXCLUDED.status;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_fefutin_category_club_player_membership
ON public.fefutin_club_roster_players;
CREATE TRIGGER trg_sync_fefutin_category_club_player_membership
AFTER INSERT OR UPDATE OF approval_status, removed_at, registry_player_id
ON public.fefutin_club_roster_players
FOR EACH ROW EXECUTE FUNCTION public.sync_fefutin_category_club_player_membership();

REVOKE ALL ON FUNCTION public.sync_fefutin_category_club_player_membership()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_read_fefutin_player_photo(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.approval_status = 'aprobado'
      AND p.deactivated_at IS NULL
      AND (
        p.role IN ('admin', 'directivo')
        OR (
          p.role = 'referente'
          AND EXISTS (
            SELECT 1
            FROM public.fefutin_club_roster_players rp
            JOIN public.fefutin_club_rosters cr ON cr.id = rp.roster_id
            JOIN public.fefutin_clubs c ON c.id = cr.club_id
            WHERE c.referente_user_id = auth.uid()
              AND c.is_active = true
              AND rp.removed_at IS NULL
              AND rp.photo_path = p_path
          )
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.can_read_fefutin_player_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_fefutin_player_photo(text) TO authenticated;

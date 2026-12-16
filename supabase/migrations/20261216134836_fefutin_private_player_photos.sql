-- Las fotografías identificatorias de jugadores no deben estar disponibles públicamente.
UPDATE storage.buckets SET public = false WHERE id = 'fefutin-player-photos';
DROP POLICY IF EXISTS "FEFUTIN player photos public read" ON storage.objects;

CREATE OR REPLACE FUNCTION public.can_read_fefutin_player_photo(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.approval_status = 'aprobado'
      AND p.deactivated_at IS NULL
      AND (
        p.role IN ('admin', 'directivo')
        OR (storage.foldername(p_path))[1] = auth.uid()::text
        OR (
          p.role = 'referente' AND p.club_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.fefutin_club_roster_players rp
            JOIN public.fefutin_club_rosters r ON r.id = rp.roster_id
            WHERE r.club_id = p.club_id AND rp.photo_path = p_path
          )
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.can_read_fefutin_player_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_fefutin_player_photo(text) TO authenticated;

CREATE POLICY "fefutin_player_photos_read_authorized"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'fefutin-player-photos' AND public.can_read_fefutin_player_photo(name));

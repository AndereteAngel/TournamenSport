CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

DROP POLICY IF EXISTS fefutin_player_photos_read_authorized ON storage.objects;
DROP POLICY IF EXISTS fefutin_player_dni_read_authorized ON storage.objects;
DROP FUNCTION IF EXISTS public.can_read_fefutin_player_photo(text);
DROP FUNCTION IF EXISTS public.can_read_fefutin_player_dni(text);

CREATE OR REPLACE FUNCTION private.can_read_fefutin_player_photo(p_path text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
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

CREATE OR REPLACE FUNCTION private.can_read_fefutin_player_dni(p_object_name text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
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
              AND (rp.dni_front_path = p_object_name OR rp.dni_back_path = p_object_name)
          )
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION private.can_read_fefutin_player_photo(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_read_fefutin_player_dni(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_read_fefutin_player_photo(text) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_read_fefutin_player_dni(text) TO authenticated;

CREATE POLICY fefutin_player_photos_read_authorized
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'fefutin-player-photos' AND private.can_read_fefutin_player_photo(name));

CREATE POLICY fefutin_player_dni_read_authorized
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'fefutin-player-dni' AND private.can_read_fefutin_player_dni(name));

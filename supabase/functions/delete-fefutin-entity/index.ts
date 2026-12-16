import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type EntityType = "player" | "club" | "tournament" | "referee_carnet" | "pending_player_uploads";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "El servicio de eliminaciones no está configurado." }, 503);

  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!jwt) return json({ error: "Sesión no válida." }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(jwt);
  if (authError || !authData.user) return json({ error: "No se pudo validar tu sesión." }, 401);

  let body: { entity_type?: unknown; entity_id?: unknown; files?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida." }, 400); }
  const entityType = body.entity_type as EntityType;

  if (entityType === "pending_player_uploads") {
    if (!Array.isArray(body.files) || body.files.length > 3) {
      return json({ error: "La lista de archivos temporales no es válida." }, 400);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("role,approval_status,deactivated_at")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profileError || !profile || profile.approval_status !== "aprobado" || profile.deactivated_at
        || !["admin", "directivo", "referente"].includes(profile.role)) {
      return json({ error: "No tenés permisos para limpiar archivos temporales." }, 403);
    }

    const cleanupErrors: Array<{ bucket: string; path: string; message: string }> = [];
    let removed = 0;

    for (const rawFile of body.files) {
      if (!rawFile || typeof rawFile !== "object") {
        cleanupErrors.push({ bucket: "", path: "", message: "Archivo temporal inválido." });
        continue;
      }
      const file = rawFile as { bucket?: unknown; path?: unknown };
      const bucket = file.bucket;
      const path = file.path;

      if ((bucket !== "fefutin-player-photos" && bucket !== "fefutin-player-dni")
          || typeof path !== "string"
          || !path.startsWith(authData.user.id + "/")
          || path.includes("..")
          || path.length > 500) {
        cleanupErrors.push({ bucket: String(bucket || ""), path: String(path || ""), message: "El archivo no pertenece a tu carpeta de carga." });
        continue;
      }

      const referenceChecks = bucket === "fefutin-player-photos"
        ? await Promise.all([
            admin.from("fefutin_club_roster_players").select("id").eq("photo_path", path).limit(1),
            admin.from("fefutin_players").select("id").eq("photo_path", path).limit(1),
          ])
        : await Promise.all([
            admin.from("fefutin_club_roster_players").select("id").eq("dni_front_path", path).limit(1),
            admin.from("fefutin_club_roster_players").select("id").eq("dni_back_path", path).limit(1),
          ]);

      const referenceError = referenceChecks.find((result) => result.error)?.error;
      if (referenceError) {
        cleanupErrors.push({ bucket, path, message: referenceError.message });
        continue;
      }
      if (referenceChecks.some((result) => (result.data || []).length > 0)) {
        cleanupErrors.push({ bucket, path, message: "El archivo ya está vinculado a un jugador y no se eliminó." });
        continue;
      }

      const { error: removeError } = await admin.storage.from(bucket).remove([path]);
      if (removeError) cleanupErrors.push({ bucket, path, message: removeError.message });
      else removed += 1;
    }

    return json({ success: cleanupErrors.length === 0, removed, cleanup_errors: cleanupErrors });
  }

  const entityId = body.entity_id;
  if (!["player", "club", "tournament", "referee_carnet"].includes(entityType) || typeof entityId !== "string"
      || !/^[0-9a-f-]{36}$/i.test(entityId)) {
    return json({ error: "Tipo o identificador de eliminación inválido." }, 400);
  }

  const rpcByType: Record<EntityType, { name: string; args: Record<string, string> }> = {
    player: { name: "delete_fefutin_player", args: { p_roster_player_id: entityId } },
    club: { name: "delete_fefutin_club", args: { p_club_id: entityId } },
    tournament: { name: "delete_fefutin_tournament", args: { p_tournament_id: entityId } },
    referee_carnet: { name: "reset_fefutin_referee_carnet", args: { p_user_id: entityId } },
  };
  const rpc = rpcByType[entityType];
  const { data: deletionData, error: deletionError } = await userClient.rpc(rpc.name, rpc.args);
  if (deletionError) return json({ error: deletionError.message || "No se pudo eliminar el registro." }, 400);

  const pathsByBucket: Record<string, string[]> = {};
  const add = (bucket: string, value: unknown) => {
    const values = Array.isArray(value) ? value : [value];
    const paths = values.filter((path): path is string => typeof path === "string" && path.trim().length > 0);
    if (paths.length) pathsByBucket[bucket] = [...new Set([...(pathsByBucket[bucket] || []), ...paths])];
  };

  if (entityType === "player") {
    const paths = deletionData?.storage_paths || {};
    add("fefutin-player-photos", paths.photo);
    add("fefutin-player-dni", [paths.dni_front, paths.dni_back]);
  } else if (entityType === "club") {
    const paths = deletionData?.storage_paths || {};
    add("fefutin-clubs", paths.club_logo);
    add("fefutin-club-documents", paths.club_documents);
    add("fefutin-player-photos", paths.player_photos);
    add("fefutin-player-dni", paths.player_dni);
    add("fefutin-jornada-photos", paths.jornada_photos);
  } else if (entityType === "referee_carnet") {
    add("fefutin-carnets", deletionData?.photo_path);
  } else {
    add("fefutin-jornada-photos", deletionData?.photo_storage_paths);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const cleanupErrors: Array<{ bucket: string; message: string }> = [];
  for (const [bucket, paths] of Object.entries(pathsByBucket)) {
    const { error } = await admin.storage.from(bucket).remove(paths);
    if (error) cleanupErrors.push({ bucket, message: error.message });
  }

  return json({
    success: true,
    entity_type: entityType,
    entity_id: entityId,
    storage_files_removed: Object.values(pathsByBucket).reduce((sum, paths) => sum + paths.length, 0),
    cleanup_errors: cleanupErrors,
    warning: cleanupErrors.length
      ? "El registro se eliminó, pero algunos archivos no pudieron borrarse. Administración debe revisar Storage."
      : null,
  });
});

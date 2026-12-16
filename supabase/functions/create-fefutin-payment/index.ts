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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: "El servicio de transferencias no está configurado." }, 503);
  }

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "").trim();
  if (!jwt) return json({ error: "Sesión no válida. Volvé a ingresar." }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser(jwt);
  if (authError || !userData.user) return json({ error: "No se pudo validar tu sesión." }, 401);

  let body: { charge_ids?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Solicitud inválida." }, 400);
  }

  const chargeIds = body.charge_ids;
  if (!Array.isArray(chargeIds) || chargeIds.length < 1 || chargeIds.length > 50
      || !chargeIds.every((id) => typeof id === "string")) {
    return json({ error: "Seleccioná entre 1 y 50 fichajes pendientes." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: paymentData, error: paymentError } = await admin.rpc("begin_fefutin_payment", {
    p_user_id: userData.user.id,
    p_charge_ids: chargeIds,
  });
  if (paymentError || !paymentData?.payment_id) {
    return json({ error: paymentError?.message || "No se pudo preparar la transferencia." }, 400);
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("club_id")
    .eq("id", userData.user.id)
    .maybeSingle();
  if (profileError) return json({ error: "La transferencia quedó registrada, pero no pudimos consultar el club." }, 500);

  let clubName = "No informado";
  if (profile?.club_id) {
    const { data: club } = await admin.from("fefutin_clubs").select("name").eq("id", profile.club_id).maybeSingle();
    clubName = club?.name || clubName;
  }

  return json({
    payment_id: paymentData.payment_id,
    external_reference: paymentData.external_reference,
    amount: paymentData.amount,
    currency: "ARS",
    items: paymentData.items || [],
    club_name: clubName,
    payment_method: "transferencia",
    alias: "Fefutin2024",
    whatsapp: "5491131046962",
  });
});

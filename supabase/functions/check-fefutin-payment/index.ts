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

type MpEnvironment = "test" | "production";

function getMpEnvironment(value: unknown): MpEnvironment | null {
  return value === "test" || value === "production" ? value : null;
}

function getMpAccessToken(environment: MpEnvironment): string | null {
  if (environment === "production" && Deno.env.get("MERCADOPAGO_PRODUCTION_ENABLED") !== "true") return null;
  const name = environment === "test" ? "MERCADOPAGO_TEST_ACCESS_TOKEN" : "MERCADOPAGO_PROD_ACCESS_TOKEN";
  return Deno.env.get(name) || null;
}

function getKey(name: string, dictionaryName: string): string | null {
  const direct = Deno.env.get(name);
  if (direct) return direct;
  try {
    const parsed = JSON.parse(Deno.env.get(dictionaryName) || "{}");
    return parsed.default || null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = getKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
  const serviceKey = getKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
  if (!supabaseUrl || !publishableKey || !serviceKey) {
    return json({ error: "La verificación de pagos no está configurada en el servidor." }, 503);
  }

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json({ error: "Sesión no válida. Volvé a ingresar." }, 401);

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser(jwt);
  if (authError || !userData.user) return json({ error: "No se pudo validar tu sesión." }, 401);

  let body: { payment_id?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida." }, 400); }
  if (typeof body.payment_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.payment_id)) {
    return json({ error: "Identificador de pago inválido." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: payment, error: paymentError } = await admin
    .from("fefutin_payments")
    .select("id,status,payer_user_id,provider_order_id,external_reference,amount,currency,metadata")
    .eq("id", body.payment_id)
    .eq("payer_user_id", userData.user.id)
    .maybeSingle();

  if (paymentError) return json({ error: "No se pudo consultar el pago." }, 500);
  if (!payment) return json({ error: "El pago no existe o no pertenece a tu usuario." }, 404);
  if (payment.status === "approved") return json({ result: "APPROVED", status: "approved" });
  if (payment.status !== "pending" || !payment.provider_order_id) {
    return json({ result: "NOT_PENDING", status: payment.status });
  }

  const environment = getMpEnvironment(payment.metadata?.mp_environment ?? "test");
  const accessToken = environment ? getMpAccessToken(environment) : null;
  if (!environment || !accessToken) {
    return json({ error: "El entorno de este pago no tiene credenciales habilitadas. No se usará otra credencial." }, 503);
  }

  const mpResponse = await fetch(
    `https://api.mercadopago.com/v1/orders/${encodeURIComponent(payment.provider_order_id)}`,
    { headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" } },
  );
  const order = await mpResponse.json().catch(() => ({}));
  if (!mpResponse.ok || !order.id) {
    console.error("FEFUTIN_PAYMENT_STATUS_LOOKUP_FAILED", JSON.stringify({ status: mpResponse.status }));
    return json({ error: "Mercado Pago todavía no permitió verificar la orden." }, 502);
  }

  const transactionPayments = order.transactions?.payments || [];
  const providerPaymentId = transactionPayments.find((item: Record<string, unknown>) => item.id)?.id;
  const { data: result, error: applyError } = await admin.rpc("apply_fefutin_payment_order_update", {
    p_order_id: String(order.id),
    p_external_reference: String(order.external_reference || ""),
    p_order_status: String(order.status || ""),
    p_status_detail: String(order.status_detail || ""),
    p_order_total_amount: Number(order.total_amount || 0),
    p_total_paid_amount: Number(order.total_paid_amount || 0),
    p_currency: order.currency || order.currency_id || null,
    p_provider_payment_id: providerPaymentId ? String(providerPaymentId) : null,
  });

  if (applyError) {
    console.error("FEFUTIN_PAYMENT_STATUS_APPLY_FAILED", JSON.stringify({ code: applyError.code || null }));
    return json({ error: "No se pudo aplicar la confirmación del pago." }, 500);
  }

  return json({
    result,
    status: result === "APPROVED" ? "approved" : "pending",
    provider_status: order.status || null,
    provider_status_detail: order.status_detail || null,
  });
});

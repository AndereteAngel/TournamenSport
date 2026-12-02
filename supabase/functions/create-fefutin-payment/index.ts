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
  const dictionary = Deno.env.get(dictionaryName);
  if (!dictionary) return null;
  try {
    const parsed = JSON.parse(dictionary);
    return parsed.default || null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const activeEnvironment = getMpEnvironment((Deno.env.get("MERCADOPAGO_ACTIVE_ENVIRONMENT") || "").trim().toLowerCase());
  const accessToken = activeEnvironment ? getMpAccessToken(activeEnvironment) : null;
  const appBaseUrl = Deno.env.get("FEFUTIN_APP_BASE_URL")?.replace(/\/+$/, "")
    || (activeEnvironment === "test" ? "https://prueba-fefutin--tournamentsport.netlify.app" : null);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = getKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS");
  const serviceKey = getKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
  if (!activeEnvironment || !accessToken || !appBaseUrl || !supabaseUrl || !publishableKey || !serviceKey) {
    return json({ error: "La integración de pagos todavía no está configurada en el servidor." }, 503);
  }

  const authorization = req.headers.get("Authorization") || "";
  const jwt = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!jwt) return json({ error: "Sesión no válida. Volvé a ingresar." }, 401);

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser(jwt);
  if (authError || !userData.user) return json({ error: "No se pudo validar tu sesión." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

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

  // Reuse an existing pending order for the selected charges instead of creating duplicates.
  const { data: selectedItems, error: itemsLookupError } = await admin
    .from("fefutin_payment_items")
    .select("payment_id,charge_id")
    .in("charge_id", chargeIds);
  if (itemsLookupError) return json({ error: "No se pudo revisar si ya existe un pago para estos fichajes." }, 500);

  const relatedPaymentIds = [...new Set((selectedItems || []).map((item) => item.payment_id))];
  if (relatedPaymentIds.length) {
    const { data: pendingPayments, error: pendingLookupError } = await admin
      .from("fefutin_payments")
      .select("id,status,payer_user_id,provider_order_id,checkout_url,external_reference,amount,currency,metadata")
      .in("id", relatedPaymentIds)
      .eq("status", "pending")
      .order("initiated_at", { ascending: false });
    if (pendingLookupError) return json({ error: "No se pudo consultar el intento de pago anterior." }, 500);

    if (pendingPayments?.length) {
      const existing = pendingPayments[0];
      if (existing.payer_user_id !== userData.user.id) {
        return json({ error: "Este fichaje tiene un intento de pago iniciado por otro usuario autorizado. Ese intento debe verificarse antes de iniciar uno nuevo." }, 409);
      }
      const existingChargeIds = new Set((selectedItems || [])
        .filter((item) => item.payment_id === existing.id)
        .map((item) => item.charge_id));
      const selectionCovered = chargeIds.every((id) => existingChargeIds.has(id));
      if (!selectionCovered) {
        return json({ error: "Hay un pago pendiente para parte de los jugadores seleccionados. Seleccioná únicamente esos jugadores para continuar el pago existente." }, 409);
      }
      if (!existing.provider_order_id) {
        return json({ error: "El intento anterior todavía no tiene una orden verificable. No generamos otro cobro para evitar duplicaciones." }, 409);
      }

      const existingEnvironment = getMpEnvironment(existing.metadata?.mp_environment ?? "test");
      const existingToken = existingEnvironment ? getMpAccessToken(existingEnvironment) : null;
      if (!existingEnvironment || !existingToken) {
        return json({ error: "No están disponibles las credenciales del entorno de la orden pendiente. No se creó otro pago." }, 503);
      }

      const existingOrderResponse = await fetch(
        `https://api.mercadopago.com/v1/orders/${encodeURIComponent(existing.provider_order_id)}`,
        { headers: { Authorization: `Bearer ${existingToken}`, Accept: "application/json" } },
      );
      const existingOrder = await existingOrderResponse.json().catch(() => ({}));
      if (!existingOrderResponse.ok || !existingOrder.id) {
        console.error("FEFUTIN_PENDING_ORDER_LOOKUP_FAILED", JSON.stringify({ status: existingOrderResponse.status }));
        return json({ error: "Mercado Pago no permitió verificar el intento anterior. Actualizá el estado antes de volver a intentar." }, 502);
      }

      const existingPayments = existingOrder.transactions?.payments || [];
      const existingProviderPaymentId = existingPayments.find((item: Record<string, unknown>) => item.id)?.id;
      const { data: syncResult, error: syncError } = await admin.rpc("apply_fefutin_payment_order_update", {
        p_order_id: String(existingOrder.id),
        p_external_reference: String(existingOrder.external_reference || ""),
        p_order_status: String(existingOrder.status || ""),
        p_status_detail: String(existingOrder.status_detail || ""),
        p_order_total_amount: Number(existingOrder.total_amount || 0),
        p_total_paid_amount: Number(existingOrder.total_paid_amount || 0),
        p_currency: existingOrder.currency || existingOrder.currency_id || null,
        p_provider_payment_id: existingProviderPaymentId ? String(existingProviderPaymentId) : null,
      });
      if (syncError) {
        console.error("FEFUTIN_PENDING_ORDER_SYNC_FAILED", JSON.stringify({ code: syncError.code || null }));
        return json({ error: "No se pudo sincronizar el intento anterior. No se creó otro cobro." }, 500);
      }
      if (syncResult === "APPROVED") {
        return json({ result: "APPROVED", payment_id: existing.id, status: "approved" });
      }
      if (syncResult === "PENDING") {
        const reusableCheckoutUrl = existingOrder.checkout_url || existing.checkout_url;
        if (!reusableCheckoutUrl) {
          return json({ error: "El pago sigue pendiente, pero Mercado Pago no devolvió un enlace de checkout. Verificá el movimiento antes de generar otro intento." }, 409);
        }
        return json({
          result: "RESUMED",
          payment_id: existing.id,
          checkout_url: reusableCheckoutUrl,
          amount: existing.amount,
          currency: existing.currency,
        });
      }
      // A server-confirmed canceled/failed order is now terminal; a fresh attempt may be created.
    }
  }

  const { data: paymentData, error: paymentError } = await admin.rpc("begin_fefutin_payment", {
    p_user_id: userData.user.id,
    p_charge_ids: chargeIds,
  });
  if (paymentError || !paymentData?.payment_id) {
    return json({ error: paymentError?.message || "No se pudo preparar el pago." }, 400);
  }

  const { error: environmentSaveError } = await admin.from("fefutin_payments").update({
    metadata: { flow: "player_fichaje", charge_count: paymentData.items?.length || 0, mp_environment: activeEnvironment },
    updated_at: new Date().toISOString(),
  }).eq("id", paymentData.payment_id);
  if (environmentSaveError) {
    await admin.from("fefutin_payments").update({
      status: "rejected",
      provider_status: "environment_persistence_failed",
      updated_at: new Date().toISOString(),
    }).eq("id", paymentData.payment_id);
    return json({ error: "No se pudo registrar el entorno seguro del pago. No se creó ninguna orden." }, 500);
  }

  if (!userData.user.email) {
    await admin.from("fefutin_payments").update({
      status: "rejected",
      provider_status: "missing_payer_email",
    }).eq("id", paymentData.payment_id);
    return json({ error: "Tu cuenta no tiene un correo electrónico asociado. Contactá a administración para actualizarlo." }, 400);
  }

  const amount = Number(paymentData.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    await admin.from("fefutin_payments").update({
      status: "rejected",
      provider_status: "invalid_local_amount",
    }).eq("id", paymentData.payment_id);
    return json({ error: "El importe del pago no es válido." }, 400);
  }

  const orderBody = {
    type: "online",
    processing_mode: "manual",
    capture_mode: "automatic_async",
    total_amount: amount.toFixed(2),
    external_reference: paymentData.external_reference,
    description: "Fichajes de jugadores FEFUTIN",
    expiration_time: "P1D",
    payer: { email: userData.user.email },
    config: {
      online: {
        success_url: `${appBaseUrl}/?fefutin_payment=success&payment_id=${paymentData.payment_id}`,
        failure_url: `${appBaseUrl}/?fefutin_payment=failure&payment_id=${paymentData.payment_id}`,
        pending_url: `${appBaseUrl}/?fefutin_payment=pending&payment_id=${paymentData.payment_id}`,
        auto_return: "all",
      },
    },
    items: paymentData.items,
  };

  const mpResponse = await fetch("https://api.mercadopago.com/v1/orders", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
      "X-Idempotency-Key": paymentData.idempotency_key,
    },
    body: JSON.stringify(orderBody),
  });

  const mpOrder = await mpResponse.json().catch(() => ({}));
  if (!mpResponse.ok || !mpOrder.id || !mpOrder.checkout_url) {
    const detail = String(mpOrder.message || mpOrder.error || "No se pudo crear la orden en Mercado Pago").slice(0, 500);
    await admin.from("fefutin_payments").update({
      status: "rejected",
      provider_status: "order_creation_failed",
      provider_status_detail: detail,
      metadata: { flow: "player_fichaje", mp_environment: activeEnvironment, mp_error_status: mpResponse.status },
      updated_at: new Date().toISOString(),
    }).eq("id", paymentData.payment_id);
    return json({ error: "Mercado Pago no pudo iniciar el pago. Podés volver a intentarlo." }, 502);
  }

  const { error: saveError } = await admin.from("fefutin_payments").update({
    provider_order_id: String(mpOrder.id),
    checkout_url: String(mpOrder.checkout_url),
    provider_status: String(mpOrder.status || "created"),
    provider_status_detail: String(mpOrder.status_detail || "created"),
    metadata: { flow: "player_fichaje", charge_count: paymentData.items?.length || 0, order_api: "v1/orders", mp_environment: activeEnvironment },
    updated_at: new Date().toISOString(),
  }).eq("id", paymentData.payment_id);

  if (saveError) {
    // Do not expose an untracked checkout URL if the order could not be persisted.
    return json({ error: "La orden se creó, pero no pudimos registrarla. Contactá a administración antes de volver a pagar." }, 500);
  }

  return json({
    payment_id: paymentData.payment_id,
    checkout_url: mpOrder.checkout_url,
    amount: paymentData.amount,
    currency: "ARS",
  });
});

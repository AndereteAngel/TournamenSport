import { createClient } from "npm:@supabase/supabase-js@2";

type MpEnvironment = "test" | "production";

function getMpEnvironment(value: unknown): MpEnvironment | null {
  return value === "test" || value === "production" ? value : null;
}

function getMpAccessToken(environment: MpEnvironment): string | null {
  if (environment === "production" && Deno.env.get("MERCADOPAGO_PRODUCTION_ENABLED") !== "true") return null;
  const name = environment === "test" ? "MERCADOPAGO_TEST_ACCESS_TOKEN" : "MERCADOPAGO_PROD_ACCESS_TOKEN";
  return Deno.env.get(name) || null;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function validateSignature(signature: string, requestId: string, dataId: string, secret: string) {
  const parts = Object.fromEntries(signature.split(",").map((part) => {
    const index = part.indexOf("=");
    return index < 0 ? ["", ""] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }));
  const ts = parts.ts || "";
  const receivedHash = parts.v1 || "";
  const diagnostics = {
    hasSignatureHeader: Boolean(signature),
    hasRequestId: Boolean(requestId),
    hasDataId: Boolean(dataId),
    hasTimestamp: Boolean(ts),
    hasV1: Boolean(receivedHash),
    signaturePartCount: signature ? signature.split(",").length : 0,
    dataIdLength: dataId.length,
    requestIdLength: requestId.length,
    secretConfigured: Boolean(secret),
  };

  if (!ts || !receivedHash || !requestId || !dataId) {
    return { valid: false, reason: "missing_required_signature_field", diagnostics };
  }

  try {
    const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest)));
    const expectedHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const valid = constantTimeEqual(expectedHash, receivedHash.toLowerCase());
    return { valid, reason: valid ? "valid" : "hmac_mismatch", diagnostics };
  } catch {
    return { valid: false, reason: "signature_crypto_error", diagnostics };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
    || (() => {
      try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || null; }
      catch { return null; }
    })();

  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Webhook no configurado" }, 503);
  }

  const url = new URL(req.url);
  const dataId = url.searchParams.get("data.id") || "";
  const xSignature = req.headers.get("x-signature") || "";
  const xRequestId = req.headers.get("x-request-id") || "";
  if (!dataId || !/^ORD[A-Z0-9]{20,40}$/i.test(dataId)) {
    return json({ error: "Identificador de orden inválido" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: payment, error: paymentLookupError } = await admin
    .from("fefutin_payments")
    .select("id,status,metadata")
    .eq("provider_order_id", dataId)
    .maybeSingle();
  if (paymentLookupError || !payment) {
    return json({ error: "La orden no pertenece a un pago FEFUTIN registrado." }, 404);
  }

  const storedEnvironment = getMpEnvironment(payment.metadata?.mp_environment ?? "test");
  const requestedEnvironment = getMpEnvironment(url.searchParams.get("environment") || "test");
  if (!storedEnvironment || !requestedEnvironment || storedEnvironment !== requestedEnvironment) {
    return json({ error: "El entorno de la notificación no coincide con el entorno del pago." }, 409);
  }
  const accessToken = getMpAccessToken(storedEnvironment);
  const webhookSecretName = storedEnvironment === "test"
    ? "MERCADOPAGO_TEST_WEBHOOK_SECRET"
    : "MERCADOPAGO_PROD_WEBHOOK_SECRET";
  const webhookSecret = Deno.env.get(webhookSecretName);
  if (!accessToken || !webhookSecret) {
    return json({ error: "Las credenciales del entorno de esta notificación no están configuradas." }, 503);
  }

  const signatureCheck = await validateSignature(xSignature, xRequestId, dataId, webhookSecret);
  console.log("MP_WEBHOOK_SIGNATURE_DIAGNOSTIC", JSON.stringify({
    ...signatureCheck.diagnostics,
    result: signatureCheck.reason,
    valid: signatureCheck.valid,
  }));

  // Safe recovery path: if the webhook HMAC does not validate, only continue
  // for an existing pending FEFUTIN order, then independently verify the order
  // against Mercado Pago's authenticated Orders API before updating anything.
  if (!signatureCheck.valid) {
    const { data: pendingPayment, error: lookupError } = await admin
      .from("fefutin_payments")
      .select("id,status,provider_order_id")
      .eq("provider_order_id", dataId)
      .eq("status", "pending")
      .maybeSingle();

    if (lookupError || !pendingPayment) {
      console.warn("MP_WEBHOOK_RECOVERY_NOT_ELIGIBLE", JSON.stringify({
        databaseLookupError: Boolean(lookupError),
        matchingPendingOrder: Boolean(pendingPayment),
      }));
      return json({ error: "Notificación no validada y orden no elegible para recuperación" }, 401);
    }
    console.warn("MP_WEBHOOK_AUTHENTICATED_ORDER_RECOVERY", JSON.stringify({
      paymentId: pendingPayment.id,
      orderIdLength: dataId.length,
      signatureReason: signatureCheck.reason,
    }));
  }

  let notification: Record<string, unknown> = {};
  try { notification = await req.json(); } catch { /* Query params identify the resource. */ }
  if (notification.type && notification.type !== "order") return json({ received: true, ignored: true });

  const mpResponse = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(dataId)}`, {
    headers: { "Authorization": `Bearer ${accessToken}`, "Accept": "application/json" },
  });
  const order = await mpResponse.json().catch(() => ({}));
  if (!mpResponse.ok || !order.id) {
    console.error("MP_WEBHOOK_ORDER_LOOKUP_FAILED", JSON.stringify({ status: mpResponse.status }));
    return json({ error: "No se pudo verificar la orden con Mercado Pago" }, 502);
  }

  const transactionPayments = order.transactions?.payments || [];
  const paymentId = transactionPayments.find((item: Record<string, unknown>) => item.id)?.id;
  const { data: result, error } = await admin.rpc("apply_fefutin_payment_order_update", {
    p_order_id: String(order.id),
    p_external_reference: String(order.external_reference || ""),
    p_order_status: String(order.status || ""),
    p_status_detail: String(order.status_detail || ""),
    p_order_total_amount: Number(order.total_amount || 0),
    p_total_paid_amount: Number(order.total_paid_amount || 0),
    p_currency: order.currency || order.currency_id || null,
    p_provider_payment_id: paymentId ? String(paymentId) : null,
  });

  if (error) {
    console.error("MP_WEBHOOK_APPLY_FAILED", JSON.stringify({ code: error.code || null }));
    return json({ error: "No se pudo aplicar la actualización del pago." }, 500);
  }
  console.log("MP_WEBHOOK_ORDER_UPDATE_RESULT", JSON.stringify({ result, orderStatus: order.status, statusDetail: order.status_detail }));
  return json({ received: true, result });
});
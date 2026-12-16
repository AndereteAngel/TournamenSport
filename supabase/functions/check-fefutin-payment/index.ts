import "jsr:@supabase/functions-js/edge-runtime.d.ts";

Deno.serve((req: Request) => {
  const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  return new Response(JSON.stringify({ error: "FEFUTIN ya no utiliza pasarelas de pago. Realizá la transferencia al alias Fefutin2024 y enviá el comprobante por WhatsApp." }), { status: 410, headers });
});

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import { FEFUTIN_TRANSFER_ALIAS, FEFUTIN_TRANSFER_WHATSAPP } from "../config/fefutinPayments";

const money = (value) => new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
}).format(Number(value || 0));

const statusLabel = {
  pendiente: "Pendiente de pago",
  pagado: "Pagado",
  exonerado: "Exonerado",
  anulado: "Anulado",
  pending: "Pendiente de verificación",
  approved: "Acreditado",
  rejected: "Rechazado",
  cancelled: "Cancelado",
  refunded: "Reintegrado",
};

export function FefutinPayments({ currentUser, onBack, autoGenerateTransfer = false, onTransferReady }) {
  const [charges, setCharges] = useState([]);
  const [payments, setPayments] = useState([]);
  const [concept, setConcept] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedChargeIds, setSelectedChargeIds] = useState([]);
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferError, setTransferError] = useState("");
  const [transferDetails, setTransferDetails] = useState(null);
  const [transferWhatsAppUrl, setTransferWhatsAppUrl] = useState("");
  const [transferPlayerCount, setTransferPlayerCount] = useState(0);
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [aliasCopied, setAliasCopied] = useState(false);

  const copyTransferAlias = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(FEFUTIN_TRANSFER_ALIAS);
      } else {
        const field = document.createElement("textarea");
        field.value = FEFUTIN_TRANSFER_ALIAS;
        field.setAttribute("readonly", "");
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.appendChild(field);
        field.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(field);
        if (!copied) throw new Error("No se pudo copiar el alias");
      }
      setAliasCopied(true);
      window.setTimeout(() => setAliasCopied(false), 2200);
    } catch (copyError) {
      console.error("No se pudo copiar el alias:", copyError);
      setAliasCopied(false);
    }
  };
  const autoTransferStartedRef = useRef(false);

  const isAdminOrDirectivo = ["admin", "directivo"].includes(currentUser?.role);
  const isReferente = currentUser?.role === "referente";

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const [chargeResult, paymentResult, conceptResult] = await Promise.all([
      supabase.rpc("get_fefutin_payment_charge_overview"),
      supabase
        .from("fefutin_payments")
        .select("id,amount,currency,status,initiated_at,paid_at")
        .order("initiated_at", { ascending: false })
        .limit(12),
      supabase
        .from("fefutin_payment_concepts")
        .select("name,amount,currency")
        .eq("code", "FICHAJE_JUGADOR")
        .maybeSingle(),
    ]);

    if (chargeResult.error) {
      setError(chargeResult.error.message || "No se pudieron consultar los cargos.");
      setCharges([]);
    } else {
      setCharges(chargeResult.data || []);
      const pendingIds = new Set((chargeResult.data || []).filter((item) => item.status === "pendiente").map((item) => item.id));
      setSelectedChargeIds((current) => current.filter((id) => pendingIds.has(id)));
    }
    if (!paymentResult.error) setPayments(paymentResult.data || []);
    if (!conceptResult.error) setConcept(conceptResult.data || null);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);



  const totals = useMemo(() => {
    const pending = charges.filter((item) => item.status === "pendiente");
    const paid = charges.filter((item) => item.status === "pagado");
    const exceptional = charges.filter((item) => item.status === "exonerado");
    return {
      players: charges.length,
      pendingCount: pending.length,
      pendingAmount: pending.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      paidCount: paid.length,
      paidAmount: paid.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      exceptionalCount: exceptional.length,
    };
  }, [charges]);

  const pendingCharges = useMemo(
    () => charges.filter((item) => item.status === "pendiente"),
    [charges]
  );
  const exoneratedCharges = useMemo(
    () => charges.filter((item) => item.status === "exonerado"),
    [charges]
  );
  const selectedAmount = useMemo(
    () => pendingCharges.filter((item) => selectedChargeIds.includes(item.id))
      .reduce((sum, item) => sum + Number(item.amount || 0), 0),
    [pendingCharges, selectedChargeIds]
  );

  const toggleCharge = (chargeId) => {
    setSelectedChargeIds((current) => current.includes(chargeId)
      ? current.filter((id) => id !== chargeId)
      : [...current, chargeId]);
  };

  const toggleAllPending = () => {
    const allSelected = pendingCharges.length > 0
      && pendingCharges.every((item) => selectedChargeIds.includes(item.id));
    setSelectedChargeIds(allSelected ? [] : pendingCharges.map((item) => item.id));
  };

  const startTransfer = async (chargeIdsOverride = null) => {
    const chargeIds = Array.isArray(chargeIdsOverride) ? chargeIdsOverride : selectedChargeIds;
    if (!isReferente || chargeIds.length === 0 || transferLoading) return;
    setTransferLoading(true);
    setTransferError("");
    setTransferDetails(null);
    setTransferWhatsAppUrl("");
    const { data, error: invokeError } = await supabase.functions.invoke("create-fefutin-payment", {
      body: { charge_ids: chargeIds },
    });
    if (invokeError || data?.error) {
      setTransferError(data?.error || invokeError?.message || "No se pudo preparar la transferencia. Intentá nuevamente.");
      setTransferLoading(false);
      return;
    }
    const amount = Number(data?.amount || pendingCharges.filter((item) => chargeIds.includes(item.id)).reduce((sum, item) => sum + Number(item.amount || 0), 0));
    const reference = data?.external_reference || data?.payment_id;
    const message = [
      "Hola FEFUTIN, envío el comprobante de una transferencia.",
      `Club: ${data?.club_name || "No informado"}`,
      `Importe transferido: ${money(amount)}`,
      `Referencia: ${reference}`,
      `Detalle: ${(data?.items || []).map((item) => item.title).join("; ") || "Fichajes de jugadores"}`,
    ].join("\n");
    const whatsappUrl = `https://wa.me/${FEFUTIN_TRANSFER_WHATSAPP}?text=${encodeURIComponent(message)}`;
    setTransferDetails({ amount, reference, paymentId: data.payment_id });
    setTransferPlayerCount(chargeIds.length);
    setTransferDialogOpen(true);
    setTransferWhatsAppUrl(whatsappUrl);
    setSelectedChargeIds([]);
    await load();
    setTransferLoading(false);
  };


  useEffect(() => {
    if (!autoGenerateTransfer || autoTransferStartedRef.current || loading || !isReferente) return;
    autoTransferStartedRef.current = true;
    onTransferReady?.();
    if (pendingCharges.length > 0) {
      startTransfer(pendingCharges.map((charge) => charge.id));
    }
  }, [autoGenerateTransfer, loading, isReferente, pendingCharges, onTransferReady]);

  const card = {
    background: "#171C27",
    border: "1px solid #343c4b",
    borderRadius: 14,
    padding: "1rem",
    color: "#fff",
    minWidth: 0,
  };

  return (
    <main style={{ width: "100%", maxWidth: 1100, margin: "0 auto", padding: "1rem", color: "#fff", fontFamily: "'Montserrat', sans-serif" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".75rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        <div>
          <div style={{ color: "#ff0000", fontSize: ".72rem", fontWeight: 900, letterSpacing: ".13em" }}>GESTIÓN ECONÓMICA FEFUTIN</div>
          <h1 style={{ margin: ".25rem 0 0", fontSize: "clamp(1.35rem,4vw,2rem)", color: "#fff" }}>Pagos y compras</h1>
          <p style={{ margin: ".35rem 0 0", color: "#c4cad4", fontSize: ".88rem" }}>
            {isAdminOrDirectivo ? "Resumen general de cargos, pagos y deudas de los clubes." : "Estado de fichajes y deudas de tu club."}
          </p>
        </div>
        <div style={{ display: "flex", gap: ".5rem" }}>
          <button type="button" onClick={load} disabled={loading} style={{ border: "1px solid #626b7b", borderRadius: 9, background: "#222b39", color: "#fff", padding: ".65rem .8rem", fontWeight: 800 }}>
            {loading ? "Actualizando…" : "Actualizar"}
          </button>
          <button type="button" onClick={onBack} style={{ border: "1px solid #ff0000", borderRadius: 9, background: "#ff0000", color: "#fff", padding: ".65rem .8rem", fontWeight: 900 }}>
            Volver
          </button>
        </div>
      </div>

      {error && <div role="alert" style={{ ...card, borderColor: "#ff0000", color: "#ffd5dc", marginBottom: "1rem" }}>{error}</div>}

      {isReferente && (
        <section style={{ ...card, marginBottom: "1rem", border: "2px solid #ff0000", background: "linear-gradient(135deg,#242c3b,#171c27)" }}>
          <div style={{ color: "#ff0000", fontSize: ".7rem", fontWeight: 900, letterSpacing: ".1em" }}>PAGO POR TRANSFERENCIA</div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".75rem", flexWrap: "wrap", marginTop: ".55rem" }}>
            <div>
              <div style={{ color: "#c4cad4", fontSize: ".68rem", fontWeight: 900 }}>ALIAS FEFUTIN</div>
              <strong style={{ display: "block", fontSize: "1.5rem", letterSpacing: ".03em" }}>{FEFUTIN_TRANSFER_ALIAS}</strong>
            </div>
            <button type="button" onClick={copyTransferAlias} aria-label={aliasCopied ? "Alias copiado" : "Copiar alias"} title={aliasCopied ? "Alias copiado" : "Copiar alias"} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 42, height: 42, flex: "0 0 42px", border: "1px solid #667085", borderRadius: 9, padding: 0, background: "transparent", color: aliasCopied ? "#22c55e" : "#ffffff", cursor: "pointer" }}>{aliasCopied ? <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg> : <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>}</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: ".7rem", margin: ".9rem 0" }}>
            <div><div style={{ color: "#c4cad4", fontSize: ".68rem", fontWeight: 900 }}>TOTAL SELECCIONADO</div><strong style={{ fontSize: "1.25rem" }}>{money(selectedAmount)}</strong></div>
            <div><div style={{ color: "#c4cad4", fontSize: ".68rem", fontWeight: 900 }}>FICHAJES SELECCIONADOS</div><strong style={{ fontSize: "1.25rem" }}>{selectedChargeIds.filter((id) => pendingCharges.some((item) => item.id === id)).length}</strong></div>
          </div>
          <button type="button" onClick={() => startTransfer()} disabled={transferLoading || selectedChargeIds.length === 0} style={{ width: "100%", border: 0, borderRadius: 9, background: transferLoading || selectedChargeIds.length === 0 ? "#596273" : "#ff0000", color: "#fff", padding: ".85rem", fontWeight: 900 }}>{transferLoading ? "PREPARANDO…" : selectedChargeIds.length ? "PREPARAR TRANSFERENCIA" : "SELECCIONÁ LOS FICHAJES A PAGAR"}</button>
          {transferError && <p role="alert" style={{ color: "#ffd1d8", background: "#4a1f2a", borderRadius: 8, padding: ".65rem", margin: ".7rem 0 0", fontSize: ".8rem" }}>{transferError}</p>}
          <p style={{ color: "#c4cad4", fontSize: ".72rem", lineHeight: 1.4, margin: ".65rem 0 0" }}>Copiá el alias, transferí el total y enviá el comprobante. FEFUTIN acreditará los fichajes después de verificar el pago.</p>
        </section>
      )}

      {transferDetails && transferDialogOpen && (
        <div role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setTransferDialogOpen(false); }} style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", padding: "1rem", background: "rgba(0,0,0,.84)" }}>
          <section role="dialog" aria-modal="true" aria-labelledby="transfer-dialog-title" style={{ width: "100%", maxWidth: 520, maxHeight: "90vh", overflowY: "auto", boxSizing: "border-box", padding: "1.2rem", border: "2px solid #ff0000", borderRadius: 16, background: "#171c27", color: "#fff", boxShadow: "0 20px 60px rgba(0,0,0,.6)" }}>
            <div style={{ color: "#22c55e", fontWeight: 900, fontSize: ".72rem", letterSpacing: ".1em" }}>TRANSFERENCIA PREPARADA</div>
            <h2 id="transfer-dialog-title" style={{ margin: ".35rem 0 .2rem", fontSize: "1.25rem" }}>Datos para realizar el pago</h2>
            <p style={{ margin: "0 0 1rem", color: "#c4cad4", fontSize: ".82rem" }}>Transferí el importe exacto al alias de FEFUTIN. Los fichajes se acreditarán cuando administración verifique el ingreso.</p>
            <div style={{ padding: "1rem", borderRadius: 12, background: "#252f3e", border: "1px solid #566174" }}>
              <div style={{ color: "#c4cad4", fontSize: ".7rem", fontWeight: 900 }}>ALIAS PARA TRANSFERIR</div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap", marginTop: ".3rem" }}>
                <strong style={{ fontSize: "1.55rem", letterSpacing: ".04em" }}>{FEFUTIN_TRANSFER_ALIAS}</strong>
                <button type="button" onClick={copyTransferAlias} aria-label={aliasCopied ? "Alias copiado" : "Copiar alias"} title={aliasCopied ? "Alias copiado" : "Copiar alias"} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 42, height: 42, flex: "0 0 42px", border: "1px solid #667085", borderRadius: 9, padding: 0, background: "transparent", color: aliasCopied ? "#22c55e" : "#ffffff", cursor: "pointer" }}>{aliasCopied ? <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg> : <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>}</button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: ".8rem", marginTop: "1rem" }}>
                <div><div style={{ color: "#c4cad4", fontSize: ".68rem", fontWeight: 900 }}>IMPORTE TOTAL</div><strong style={{ display: "block", fontSize: "1.35rem", marginTop: ".2rem" }}>{money(transferDetails.amount)}</strong></div>
                <div><div style={{ color: "#c4cad4", fontSize: ".68rem", fontWeight: 900 }}>FICHAJES INCLUIDOS</div><strong style={{ display: "block", fontSize: "1.35rem", marginTop: ".2rem" }}>{transferPlayerCount}</strong></div>
              </div>
              <div style={{ marginTop: ".9rem" }}><div style={{ color: "#c4cad4", fontSize: ".68rem", fontWeight: 900 }}>REFERENCIA DEL PAGO</div><strong style={{ display: "block", overflowWrap: "anywhere", marginTop: ".2rem" }}>{transferDetails.reference}</strong></div>
            </div>
            <p style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.5, margin: ".9rem 0" }}>Una vez hecha la transferencia, enviá el comprobante por WhatsApp. Adjuntalo manualmente antes de enviar el mensaje.</p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: ".6rem" }}>
              <a href={transferWhatsAppUrl} target="_blank" rel="noreferrer" style={{ display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", borderRadius: 9, background: "#168b52", color: "#fff", textDecoration: "none", padding: ".8rem .6rem", fontWeight: 900, fontSize: ".78rem" }}>ENVIAR COMPROBANTE POR WHATSAPP</a>
              <button type="button" onClick={() => setTransferDialogOpen(false)} style={{ border: "1px solid #fff", borderRadius: 9, background: "transparent", color: "#fff", padding: ".8rem .6rem", fontWeight: 900 }}>CERRAR</button>
            </div>
          </section>
        </div>
      )}


      {!isReferente && (
        <section style={{ ...card, marginBottom: "1rem", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
          <div>
            <div style={{ color: "#c4cad4", fontSize: ".75rem", fontWeight: 800, letterSpacing: ".08em" }}>VALOR ACTUAL DEL FICHAJE</div>
            <div style={{ color: "#fff", fontSize: "1.65rem", fontWeight: 900, marginTop: ".25rem" }}>{money(concept?.amount ?? 20000)}</div>
            <div style={{ color: "#aeb7c5", fontSize: ".78rem" }}>Por jugador · el valor queda guardado en cada cargo</div>
          </div>
          <div style={{ background: "#252f3e", borderRadius: 10, padding: ".7rem .9rem", color: "#f4c5cc", fontSize: ".8rem", fontWeight: 800 }}>
            {concept?.name || "Fichaje de jugador"}
          </div>
        </section>
      )}



      {!isReferente && <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: ".7rem", marginBottom: "1rem" }}>
        {[
          ["Jugadores con cargo", totals.players, "#fff"],
          ["Deuda pendiente", money(totals.pendingAmount), "#ffd1d8"],
          ["Cargos pendientes", totals.pendingCount, "#ffd1d8"],
          ["Total cobrado", money(totals.paidAmount), "#b7f0cf"],
          ["Fichajes pagados", totals.paidCount, "#b7f0cf"],
          ["Excepciones / exonerados", totals.exceptionalCount, "#f6d58b"],
        ].map(([label, value, color]) => (
          <div key={label} style={{ ...card, padding: ".85rem" }}>
            <div style={{ color: "#b9c1ce", fontSize: ".7rem", fontWeight: 800, minHeight: "2rem" }}>{label}</div>
            <div style={{ color, fontSize: "1.2rem", fontWeight: 900, overflowWrap: "anywhere" }}>{value}</div>
          </div>
        ))}
      </section>}

      {exoneratedCharges.length > 0 && (
        <section style={{ ...card, marginBottom: "1rem", border: "1px solid #8b7440" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".6rem", flexWrap: "wrap", marginBottom: ".65rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem", color: "#f6d58b" }}>JUGADORES LIBERADOS · SIN CARGO</h2>
            <strong style={{ color: "#f6d58b" }}>{exoneratedCharges.length}</strong>
          </div>
          <div style={{ display: "grid", gap: ".5rem" }}>
            {exoneratedCharges.map((charge) => (
              <div key={charge.id} style={{ display: "flex", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap", padding: ".6rem .7rem", borderRadius: 8, background: "#252f3e" }}>
                <div>
                  <strong style={{ color: "#fff", display: "block" }}>{charge.player_last_name || ""}, {charge.player_first_name || "Jugador"}</strong>
                  <span style={{ color: "#bdc6d3", fontSize: ".74rem" }}>{charge.club_name || "Club"} · {charge.category_label || "Categoría sin dato"}</span>
                </div>
                <span style={{ color: "#f6d58b", fontSize: ".72rem", fontWeight: 900, alignSelf: "center" }}>EXONERADO · $0 A PAGAR</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section style={{ ...card, marginBottom: "1rem" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap", marginBottom: ".8rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>Fichajes y deudas por jugador</h2>
          {isReferente && pendingCharges.length > 0 && <button type="button" onClick={toggleAllPending} style={{ border: "1px solid #8792a4", borderRadius: 8, padding: ".45rem .65rem", background: "transparent", color: "#fff", fontSize: ".75rem", fontWeight: 800 }}>{pendingCharges.every((item) => selectedChargeIds.includes(item.id)) ? "DESELECCIONAR TODOS" : "SELECCIONAR TODOS"}</button>}
        </div>
        {loading ? (
          <p style={{ color: "#c4cad4" }}>Cargando cargos…</p>
        ) : charges.length === 0 ? (
          <div style={{ border: "1px dashed #566174", borderRadius: 10, padding: "1rem", color: "#c4cad4", textAlign: "center" }}>
            Todavía no hay jugadores registrados con cargos de fichaje. Cada nueva alta generará automáticamente un cargo de {money(concept?.amount ?? 20000)}.
          </div>
        ) : (
          <div style={{ display: "grid", gap: ".65rem" }}>
            {charges.map((charge) => {
              const player = { first_name: charge.player_first_name, last_name: charge.player_last_name };
              const club = { name: charge.club_name };
              const roster = { category_label: charge.category_label };
              const paid = charge.status === "pagado";
              return (
                <article key={charge.id} style={{ display: "grid", gridTemplateColumns: isReferente && charge.status === "pendiente" ? "auto minmax(0,1fr) auto" : "minmax(0,1fr) auto", gap: ".5rem .8rem", alignItems: "center", padding: ".8rem", borderRadius: 10, background: "#202938", border: "1px solid #394456" }}>
                  {isReferente && charge.status === "pendiente" && <input type="checkbox" checked={selectedChargeIds.includes(charge.id)} onChange={() => toggleCharge(charge.id)} aria-label={`Seleccionar fichaje de ${charge.player_first_name || "jugador"} ${charge.player_last_name || ""}`} style={{ width: 20, height: 20, accentColor: "#ff0000", cursor: "pointer" }} />}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ color: "#fff", fontWeight: 900, overflowWrap: "anywhere" }}>{player?.last_name || ""}, {player?.first_name || "Jugador"}</div>
                    <div style={{ color: "#bdc6d3", fontSize: ".76rem", marginTop: ".2rem" }}>{club?.name || "Club"} · {roster?.category_label || "Categoría sin dato"}</div>
                    <div style={{ color: "#9faabc", fontSize: ".72rem", marginTop: ".2rem" }}>Alta: {new Date(charge.created_at).toLocaleDateString("es-AR")}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ color: "#fff", fontWeight: 900 }}>{money(charge.amount)}</div>
                    <span style={{ display: "inline-block", marginTop: ".3rem", borderRadius: 20, padding: ".25rem .5rem", fontSize: ".66rem", fontWeight: 900, color: paid ? "#b7f0cf" : charge.status === "exonerado" ? "#f6d58b" : "#ffd1d8", background: paid ? "#173b2c" : charge.status === "exonerado" ? "#493a1b" : "#ff0000" }}>
                      {statusLabel[charge.status] || charge.status}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {payments.length > 0 && (
        <section style={{ ...card, marginTop: "1rem" }}>
          <h2 style={{ margin: "0 0 .7rem", fontSize: "1rem" }}>Últimos movimientos de pago</h2>
          <div style={{ display: "grid", gap: ".5rem" }}>
            {payments.map((payment) => (
              <div key={payment.id} style={{ display: "flex", justifyContent: "space-between", gap: ".75rem", padding: ".65rem 0", borderBottom: "1px solid #394456", color: "#d8dee8", fontSize: ".82rem" }}>
                <span>{new Date(payment.initiated_at).toLocaleDateString("es-AR")} · {statusLabel[payment.status] || payment.status}</span>
                <div style={{ display: "flex", alignItems: "center", gap: ".65rem", flexWrap: "wrap" }}>
                  <strong>{money(payment.amount)}</strong>
                  {payment.status === "pending" && (
                    <button
                      type="button"
                      disabled
                      style={{ border: "1px solid #d7a2aa", borderRadius: 8, padding: ".4rem .6rem", background: "#ff0000", color: "#fff", fontWeight: 800, fontSize: ".72rem", cursor: "default" }}
                    >
                      Pendiente de verificación
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

export function FefutinPaymentsHomeCard({ currentUser, onOpen }) {
  const [summary, setSummary] = useState({ count: 0, amount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: queryError } = await supabase.rpc("get_fefutin_payment_charge_overview");

    if (queryError) {
      setError("No se pudo consultar el estado de los pagos.");
      setSummary({ count: 0, amount: 0 });
    } else {
      const pending = (data || []).filter((charge) =>
        charge.status === "pendiente" && charge.player_approval_status !== "rechazado"
      );
      setSummary({
        count: pending.length,
        amount: pending.reduce((total, charge) => total + Number(charge.amount || 0), 0),
      });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadSummary();
    const handleFocus = () => loadSummary();
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [loadSummary]);

  return (
    <section aria-label="Acceso a pagos y compras" style={{
      width: "100%",
      maxWidth: "980px",
      margin: "0 auto 1rem",
      padding: "1rem",
      boxSizing: "border-box",
      border: "1px solid rgba(255,255,255,.32)",
      borderLeft: "5px solid #ff0000",
      borderRadius: "18px",
      background: "radial-gradient(circle at 88% 18%, rgba(255,255,255,.20) 0 2px, transparent 3px), radial-gradient(circle at 93% 28%, rgba(255,255,255,.13) 0 5px, transparent 6px), radial-gradient(circle at 82% 42%, rgba(255,255,255,.12) 0 1.5px, transparent 2.5px), radial-gradient(ellipse at 100% 0%, rgba(255,0,0,.55), transparent 48%), linear-gradient(120deg, #242c3b 0%, #171d29 58%, #10151f 100%)",
      color: "#fff",
      fontFamily: "'Montserrat', sans-serif",
      boxShadow: "0 12px 28px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.12)",
    }}>
      <button type="button" onClick={onOpen} style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: ".85rem",
        width: "100%",
        padding: 0,
        border: 0,
        background: "transparent",
        color: "inherit",
        textAlign: "left",
        cursor: "pointer",
      }}>
        <span style={{ display: "flex", alignItems: "center", gap: ".8rem", minWidth: 0 }}>
          <span aria-hidden="true" style={{
            width: "44px", height: "44px", flex: "0 0 44px",
            display: "grid", placeItems: "center", borderRadius: "11px",
            background: "linear-gradient(145deg, #ff0000 0%, #ff0000 100%)", color: "#fff", fontSize: "1.35rem",
            border: "1px solid rgba(255,255,255,.48)", boxShadow: "0 6px 16px rgba(255,0,0,.38), inset 0 1px 0 rgba(255,255,255,.3)",
          }}>▣</span>
          <span style={{ minWidth: 0 }}>
            <strong style={{ display: "block", fontSize: "1rem", lineHeight: 1.25 }}>PAGOS Y COMPRAS</strong>
            <span style={{ display: "block", color: "#cbd5e1", fontSize: ".76rem", marginTop: ".2rem" }}>
              Fichajes, deudas y movimientos del club
            </span>
          </span>
        </span>
        <span aria-hidden="true" style={{ color: "#ff0000", fontSize: "1.5rem", fontWeight: 900 }}>›</span>
      </button>

      <div style={{
        marginTop: ".85rem",
        padding: ".75rem .85rem",
        borderRadius: "10px",
        background: error
          ? "linear-gradient(110deg, rgba(255,0,0,.94), rgba(45,27,37,.94))"
          : summary.count > 0
            ? "linear-gradient(110deg, rgba(255,0,0,.96), rgba(57,25,39,.94))"
            : "linear-gradient(110deg, rgba(255,255,255,.09), rgba(31,43,58,.88))",
        border: "1px solid " + (summary.count > 0 || error ? "rgba(255,0,0,.65)" : "rgba(255,255,255,.17)"),
        boxShadow: "inset 0 1px 0 rgba(255,255,255,.07)",
      }}>
        {loading ? (
          <span style={{ color: "#e2e8f0", fontSize: ".8rem" }}>Consultando pagos pendientes…</span>
        ) : error ? (
          <span role="status" style={{ color: "#ffd1d8", fontSize: ".8rem", fontWeight: 700 }}>{error}</span>
        ) : summary.count > 0 ? (
          <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap" }}>
            <span style={{ color: "#fff", fontSize: ".82rem", fontWeight: 900 }}>
              ⚠ Tenés {summary.count} {summary.count === 1 ? "fichaje pendiente" : "fichajes pendientes"}. Entrá para revisar y gestionar el pago.
            </span>
            <strong style={{ color: "#fff", fontSize: "1rem", whiteSpace: "nowrap" }}>{money(summary.amount)}</strong>
          </span>
        ) : (
          <span style={{ color: "#cbd5e1", fontSize: ".8rem", fontWeight: 700 }}>
            No hay cargos pendientes de pago{currentUser?.role === "referente" ? " para tu club" : ""}.
          </span>
        )}
      </div>
    </section>
  );
}


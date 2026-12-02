import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

const money = (value) => new Intl.NumberFormat("es-AR", {
  style: "currency", currency: "ARS", maximumFractionDigits: 0,
}).format(Number(value || 0));

const dateLabel = (value) => value
  ? new Date(value).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })
  : "—";

const paymentStatus = {
  approved: "Acreditado", pending: "Pendiente", rejected: "Rechazado",
  cancelled: "Cancelado", refunded: "Reintegrado",
};

export function FefutinFinance({ currentUser, onBack }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [conceptFilter, setConceptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: payments, error: paymentsError } = await supabase
        .from("fefutin_payments")
        .select("id,amount,currency,status,provider_status,provider_status_detail,payer_user_id,initiated_at,paid_at,provider_order_id")
        .order("initiated_at", { ascending: false })
        .limit(500);
      if (paymentsError) throw paymentsError;

      const paymentIds = (payments || []).map((item) => item.id);
      let items = [];
      if (paymentIds.length) {
        const result = await supabase.from("fefutin_payment_items")
          .select("payment_id,charge_id,amount").in("payment_id", paymentIds);
        if (result.error) throw result.error;
        items = result.data || [];
      }

      const chargeIds = [...new Set(items.map((item) => item.charge_id))];
      let charges = [];
      if (chargeIds.length) {
        const result = await supabase.from("fefutin_player_charges")
          .select("id,concept_name,concept_code,amount,status,created_by,club_id,roster_player_id,created_at,paid_at")
          .in("id", chargeIds);
        if (result.error) throw result.error;
        charges = result.data || [];
      }

      const userIds = [...new Set([
        ...(payments || []).map((item) => item.payer_user_id),
        ...charges.map((item) => item.created_by),
      ].filter(Boolean))];
      let profiles = [];
      if (userIds.length) {
        const result = await supabase.from("profiles").select("id,username,role").in("id", userIds);
        if (result.error) throw result.error;
        profiles = result.data || [];
      }

      const [
        { data: chargeOverview, error: overviewError },
        { data: conceptRows, error: conceptsError },
      ] = await Promise.all([
        supabase.rpc("get_fefutin_payment_charge_overview"),
        supabase.from("fefutin_payment_concepts").select("id,code,name,description"),
      ]);
      if (overviewError) throw overviewError;
      if (conceptsError) throw conceptsError;

      const profileById = new Map(profiles.map((item) => [item.id, item]));
      const overviewById = new Map((chargeOverview || []).map((item) => [item.id, item]));
      const conceptById = new Map((conceptRows || []).map((item) => [item.id, item]));
      const conceptByCode = new Map((conceptRows || []).map((item) => [item.code, item]));
      const chargeById = new Map(charges.map((item) => [item.id, item]));
      const itemsByPayment = new Map();
      items.forEach((item) => {
        const charge = chargeById.get(item.charge_id);
        const overview = overviewById.get(item.charge_id);
        if (!itemsByPayment.has(item.payment_id)) itemsByPayment.set(item.payment_id, []);
        if (charge) itemsByPayment.get(item.payment_id).push({
          ...charge,
          itemAmount: item.amount,
          concept_name: overview?.concept_name || charge.concept_name,
          conceptDescription: conceptById.get(charge.concept_id)?.description || conceptByCode.get(charge.concept_code)?.description || "",
          clubName: overview?.club_name || "Club no disponible",
          player: overview ? { first_name: overview.player_first_name, last_name: overview.player_last_name } : null,
          categoryLabel: overview?.category_label || "",
          createdByName: profileById.get(charge.created_by)?.username || "Usuario no disponible",
        });
      });

      setRows((payments || []).map((payment) => ({
        ...payment,
        payerName: profileById.get(payment.payer_user_id)?.username || "Usuario no disponible",
        items: itemsByPayment.get(payment.id) || [],
      })));
    } catch (err) {
      setError(err?.message || "No se pudo cargar el registro financiero.");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const concepts = useMemo(() => [...new Set(rows.flatMap((row) =>
    row.items.map((item) => item.concept_name).filter(Boolean)
  ))].sort((a, b) => a.localeCompare(b, "es")), [rows]);

  const filteredRows = useMemo(() => rows.filter((row) => {
    const date = row.initiated_at ? new Date(row.initiated_at) : null;
    if (fromDate && date && date < new Date(fromDate + "T00:00:00")) return false;
    if (toDate && date && date > new Date(toDate + "T23:59:59")) return false;
    if (statusFilter !== "all" && row.status !== statusFilter) return false;
    if (conceptFilter !== "all" && !row.items.some((item) => item.concept_name === conceptFilter)) return false;
    return true;
  }), [rows, fromDate, toDate, statusFilter, conceptFilter]);

  const totals = useMemo(() => {
    const approved = filteredRows.filter((row) => row.status === "approved");
    const pending = filteredRows.filter((row) => row.status === "pending");
    return {
      collected: approved.reduce((sum, row) => sum + Number(row.amount || 0), 0),
      pending: pending.reduce((sum, row) => sum + Number(row.amount || 0), 0),
      approvedCount: approved.length,
      operations: filteredRows.length,
    };
  }, [filteredRows]);

  const byConcept = useMemo(() => {
    const map = new Map();
    filteredRows.filter((row) => row.status === "approved").forEach((row) => {
      row.items.forEach((item) => {
        const key = item.concept_name || "Sin concepto";
        map.set(key, (map.get(key) || 0) + Number(item.itemAmount || item.amount || 0));
      });
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [filteredRows]);

  if (!["admin", "directivo"].includes(currentUser?.role)) return null;

  const panel = { background: "#171C27", border: "1px solid #343c4b", borderRadius: 14, padding: "1rem", color: "#fff", minWidth: 0 };
  const field = { width: "100%", boxSizing: "border-box", border: "1px solid #4b5565", borderRadius: 8, padding: ".65rem", background: "#202938", color: "#fff", font: "inherit" };

  return (
    <main style={{ width: "100%", maxWidth: 1180, margin: "0 auto", padding: "1rem", color: "#fff", fontFamily: "'Montserrat', sans-serif" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".8rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        <div>
          <div style={{ color: "#f2a0ad", fontSize: ".72rem", fontWeight: 900, letterSpacing: ".13em" }}>ADMINISTRACIÓN ECONÓMICA FEFUTIN</div>
          <h1 style={{ margin: ".25rem 0 0", fontSize: "clamp(1.4rem,4vw,2rem)" }}>Finanzas</h1>
          <p style={{ color: "#c4cad4", margin: ".35rem 0 0", fontSize: ".86rem" }}>Registro histórico, responsables y recaudación por concepto.</p>
        </div>
        <div style={{ display: "flex", gap: ".5rem" }}>
          <button type="button" onClick={load} disabled={loading} style={{ ...field, width: "auto", fontWeight: 800 }}>{loading ? "Actualizando…" : "Actualizar"}</button>
          <button type="button" onClick={onBack} style={{ ...field, width: "auto", background: "#b5122a", borderColor: "#b5122a", fontWeight: 900 }}>Volver</button>
        </div>
      </header>

      {error && <div role="alert" style={{ ...panel, borderColor: "#b5122a", color: "#ffd5dc", marginBottom: "1rem" }}>{error}</div>}

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: ".7rem", marginBottom: "1rem" }}>
        {[
          ["Total recaudado", money(totals.collected), "#b7f0cf"],
          ["Pagos pendientes", money(totals.pending), "#f6d58b"],
          ["Operaciones", totals.operations, "#fff"],
          ["Pagos acreditados", totals.approvedCount, "#b7f0cf"],
        ].map(([label, value, color]) => (
          <div key={label} style={panel}><div style={{ color: "#b9c1ce", fontSize: ".72rem", fontWeight: 800 }}>{label}</div><div style={{ color, fontSize: "1.45rem", fontWeight: 900, marginTop: ".35rem" }}>{value}</div></div>
        ))}
      </section>

      <section style={{ ...panel, marginBottom: "1rem" }}>
        <h2 style={{ fontSize: "1rem", margin: "0 0 .8rem" }}>Filtros del registro</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(155px,1fr))", gap: ".65rem" }}>
          <label style={{ color: "#c4cad4", fontSize: ".75rem" }}>Desde<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }} /></label>
          <label style={{ color: "#c4cad4", fontSize: ".75rem" }}>Hasta<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }} /></label>
          <label style={{ color: "#c4cad4", fontSize: ".75rem" }}>Concepto<select value={conceptFilter} onChange={(event) => setConceptFilter(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }}><option value="all">Todos los conceptos</option>{concepts.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label style={{ color: "#c4cad4", fontSize: ".75rem" }}>Estado<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }}><option value="all">Todos los estados</option><option value="approved">Acreditados</option><option value="pending">Pendientes</option><option value="rejected">Rechazados</option><option value="cancelled">Cancelados</option><option value="refunded">Reintegrados</option></select></label>
        </div>
      </section>

      <section style={{ ...panel, marginBottom: "1rem" }}>
        <h2 style={{ fontSize: "1rem", margin: "0 0 .8rem" }}>Recaudación por concepto</h2>
        {byConcept.length ? <div style={{ display: "grid", gap: ".55rem" }}>{byConcept.map(([name, amount]) => <div key={name} style={{ display: "flex", justifyContent: "space-between", gap: "1rem", borderBottom: "1px solid #394456", paddingBottom: ".5rem" }}><span>{name}</span><strong>{money(amount)}</strong></div>)}</div> : <p style={{ color: "#aeb7c5", margin: 0 }}>No hay importes acreditados para los filtros seleccionados.</p>}
      </section>

      <section style={panel}>
        <h2 style={{ fontSize: "1rem", margin: "0 0 .8rem" }}>Libro de movimientos</h2>
        {loading ? <p style={{ color: "#c4cad4" }}>Cargando movimientos…</p> : filteredRows.length === 0 ? <p style={{ color: "#c4cad4" }}>No hay movimientos para los filtros seleccionados.</p> : (
          <div style={{ display: "grid", gap: ".7rem" }}>
            {filteredRows.map((row) => (
              <article key={row.id} style={{ border: "1px solid #394456", background: "#202938", borderRadius: 10, padding: ".85rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: ".8rem", flexWrap: "wrap", alignItems: "center" }}>
                  <div><strong>{dateLabel(row.paid_at || row.initiated_at)}</strong><div style={{ color: "#aeb7c5", fontSize: ".72rem", marginTop: ".2rem" }}>Operación {row.id.slice(0, 8)} · Inició: {row.payerName}</div></div>
                  <div style={{ textAlign: "right" }}><strong style={{ fontSize: "1.05rem" }}>{money(row.amount)}</strong><div style={{ color: row.status === "approved" ? "#b7f0cf" : row.status === "pending" ? "#f6d58b" : "#ffd1d8", fontSize: ".72rem", fontWeight: 900 }}>{paymentStatus[row.status] || row.status}</div></div>
                </div>
                {row.items.length ? <div style={{ marginTop: ".7rem", borderTop: "1px solid #394456", paddingTop: ".65rem", display: "grid", gap: ".45rem" }}>{row.items.map((item) => <div key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: ".6rem", fontSize: ".8rem" }}><div><strong>{item.concept_name || "Sin concepto"}</strong><div style={{ color: "#b9c1ce", fontSize: ".72rem" }}>{item.player ? [item.player.last_name, item.player.first_name].filter(Boolean).join(", ") : "Jugador"} · {item.clubName}{item.categoryLabel ? " · " + item.categoryLabel : ""}</div>{item.conceptDescription && <div style={{ color: "#aeb7c5", fontSize: ".7rem", marginTop: ".15rem" }}>{item.conceptDescription}</div>}<div style={{ color: "#8f9bad", fontSize: ".7rem" }}>Cargo generado por: {item.createdByName}</div></div><strong>{money(item.itemAmount)}</strong></div>)}</div> : <p style={{ color: "#aeb7c5", fontSize: ".78rem" }}>Sin detalle de conceptos disponible.</p>}
              </article>
            ))}
          </div>
        )}
        <p style={{ color: "#8f9bad", fontSize: ".7rem", margin: ".9rem 0 0" }}>La recaudación suma exclusivamente operaciones acreditadas. El historial muestra hasta 500 operaciones recientes.</p>
      </section>
    </main>
  );
}

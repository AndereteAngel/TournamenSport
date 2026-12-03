import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

const money = (value) => new Intl.NumberFormat("es-AR", {
  style: "currency", currency: "ARS", maximumFractionDigits: 0,
}).format(Number(value || 0));

const dateLabel = (value) => value
  ? new Date(value).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })
  : "—";

const monthLabel = (value) => new Date(value + "-01T12:00:00").toLocaleDateString("es-AR", {
  month: "long", year: "numeric",
});

const paymentStatus = {
  approved: "Acreditado", pending: "Pendiente", rejected: "Rechazado",
  cancelled: "Cancelado", refunded: "Reintegrado",
};

export function FefutinFinance({ currentUser, onBack }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [clubFilter, setClubFilter] = useState("all");
  const [conceptFilter, setConceptFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: payments, error: paymentsError } = await supabase
        .from("fefutin_payments")
        .select("id,amount,currency,status,payer_user_id,initiated_at,paid_at")
        .order("initiated_at", { ascending: false })
        .limit(1000);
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
          .select("id,concept_id,concept_code,concept_name,created_by,club_id")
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
        if (!charge) return;
        if (!itemsByPayment.has(item.payment_id)) itemsByPayment.set(item.payment_id, []);
        itemsByPayment.get(item.payment_id).push({
          id: item.charge_id,
          amount: Number(item.amount || 0),
          concept: overview?.concept_name || charge.concept_name || conceptById.get(charge.concept_id)?.name || conceptByCode.get(charge.concept_code)?.name || "Sin concepto",
          description: conceptById.get(charge.concept_id)?.description || conceptByCode.get(charge.concept_code)?.description || "",
          club: overview?.club_name || "Club no disponible",
          player: overview ? [overview.player_last_name, overview.player_first_name].filter(Boolean).join(", ") : "",
          category: overview?.category_label || "",
          createdBy: profileById.get(charge.created_by)?.username || "No disponible",
        });
      });

      setRows((payments || []).map((payment) => ({
        ...payment,
        payer: profileById.get(payment.payer_user_id)?.username || "Usuario no disponible",
        items: itemsByPayment.get(payment.id) || [],
      })));
    } catch (err) {
      setError(err?.message || "No se pudo cargar la información financiera.");
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const approvedRows = useMemo(() => rows.filter((row) => row.status === "approved"), [rows]);

  const clubTotals = useMemo(() => {
    const totals = new Map();
    approvedRows.forEach((row) => row.items.forEach((item) => {
      if (!item.club || item.club === "Club no disponible") return;
      totals.set(item.club, (totals.get(item.club) || 0) + item.amount);
    }));
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [approvedRows]);

  const monthlyTotals = useMemo(() => {
    const totals = new Map();
    approvedRows.forEach((row) => {
      const date = row.paid_at || row.initiated_at;
      if (!date) return;
      const key = date.slice(0, 7);
      totals.set(key, (totals.get(key) || 0) + Number(row.amount || 0));
    });
    return [...totals.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [approvedRows]);

  const annualTotals = useMemo(() => {
    const totals = new Map();
    approvedRows.forEach((row) => {
      const date = row.paid_at || row.initiated_at;
      if (!date) return;
      const key = date.slice(0, 4);
      totals.set(key, (totals.get(key) || 0) + Number(row.amount || 0));
    });
    return [...totals.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [approvedRows]);
  const currentDate = new Date();
  const currentMonthKey = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}`;
  const currentYearKey = String(currentDate.getFullYear());
  const currentMonthTotal = monthlyTotals.find(([key]) => key === currentMonthKey)?.[1] || 0;
  const currentYearTotal = annualTotals.find(([key]) => key === currentYearKey)?.[1] || 0;

  const clubs = useMemo(() => [...new Set(rows.flatMap((row) => row.items.map((item) => item.club).filter((club) => club && club !== "Club no disponible")))].sort((a, b) => a.localeCompare(b, "es")), [rows]);
  const concepts = useMemo(() => [...new Set(rows.flatMap((row) => row.items.map((item) => item.concept).filter(Boolean)))].sort((a, b) => a.localeCompare(b, "es")), [rows]);

  const filteredRows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es");
    return rows.filter((row) => {
      const date = row.paid_at || row.initiated_at || "";
      if (dateFilter && date.slice(0, 10) !== dateFilter) return false;
      if (clubFilter !== "all" && !row.items.some((item) => item.club === clubFilter)) return false;
      if (conceptFilter !== "all" && !row.items.some((item) => item.concept === conceptFilter)) return false;
      if (term) {
        const haystack = [row.payer, row.id, ...row.items.flatMap((item) => [item.club, item.concept, item.player, item.description])].join(" ").toLocaleLowerCase("es");
        if (!haystack.includes(term)) return false;
      }
      return true;
    });
  }, [rows, search, dateFilter, clubFilter, conceptFilter]);

  if (!["admin", "directivo"].includes(currentUser?.role)) return null;

  const panel = { background: "#171C27", border: "1px solid #343c4b", borderRadius: 16, padding: "1rem", color: "#fff", minWidth: 0 };
  const field = { width: "100%", boxSizing: "border-box", border: "1px solid #4b5565", borderRadius: 9, padding: ".7rem", background: "#202938", color: "#fff", font: "inherit" };
  const sectionTitle = { margin: "0 0 .85rem", fontSize: "1rem", fontWeight: 900 };
  const subText = { color: "#aeb7c5", fontSize: ".76rem" };

  return (
    <main style={{ width: "100%", maxWidth: 1180, margin: "0 auto", padding: "1rem", color: "#fff", fontFamily: "'Montserrat', sans-serif" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".8rem", flexWrap: "wrap", marginBottom: "1.2rem" }}>
        <div>
          <div style={{ color: "#f2a0ad", fontSize: ".72rem", fontWeight: 900, letterSpacing: ".13em" }}>ADMINISTRACIÓN FEFUTIN</div>
          <h1 style={{ margin: ".25rem 0 0", fontSize: "clamp(1.5rem,4vw,2rem)" }}>Finanzas</h1>
          <p style={{ color: "#c4cad4", margin: ".35rem 0 0", fontSize: ".86rem" }}>Control de gastos, recaudación e historial institucional.</p>
        </div>
        <div style={{ display: "flex", gap: ".5rem" }}>
          <button type="button" onClick={load} disabled={loading} style={{ ...field, width: "auto", fontWeight: 800 }}>{loading ? "Actualizando…" : "Actualizar"}</button>
          <button type="button" onClick={onBack} style={{ ...field, width: "auto", background: "#b5122a", borderColor: "#b5122a", fontWeight: 900 }}>Volver</button>
        </div>
      </header>

      {error && <div role="alert" style={{ ...panel, borderColor: "#b5122a", color: "#ffd5dc", marginBottom: "1rem" }}>{error}</div>}

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,235px),1fr))", gap: ".8rem", marginBottom: "1rem" }}>
        <article style={{ ...panel, borderTop: "3px solid #b5122a" }}>
          <div style={{ fontSize: ".76rem", color: "#c4cad4", fontWeight: 800 }}>GASTOS POR EQUIPO O CLUB</div>
          <div style={{ fontSize: "1.15rem", fontWeight: 900, marginTop: ".5rem" }}>Registro de egresos</div>
          <p style={{ ...subText, lineHeight: 1.5, marginBottom: 0 }}>Todavía no hay un registro de gastos conectado a la base financiera. No se muestran importes estimados ni ficticios.</p>
        </article>

        <article style={panel}>
          <div style={{ fontSize: ".76rem", color: "#c4cad4", fontWeight: 800 }}>RECAUDACIÓN POR CLUB</div>
          <div style={{ fontSize: "1.65rem", fontWeight: 900, marginTop: ".35rem", color: "#b7f0cf" }}>{money(clubTotals.reduce((sum, item) => sum + item[1], 0))}</div>
          <div style={{ display: "grid", gap: ".45rem", marginTop: ".8rem" }}>
            {clubTotals.length ? clubTotals.slice(0, 6).map(([club, amount]) => <div key={club} style={{ display: "flex", justifyContent: "space-between", gap: ".7rem", borderBottom: "1px solid #394456", paddingBottom: ".4rem", fontSize: ".8rem" }}><span>{club}</span><strong>{money(amount)}</strong></div>) : <span style={subText}>Sin recaudación acreditada identificada por club.</span>}
          </div>
        </article>

        <article style={panel}>
          <div style={{ fontSize: ".76rem", color: "#c4cad4", fontWeight: 800 }}>RECAUDACIÓN GENERAL · MENSUAL</div>
          <div style={{ fontSize: "1.65rem", fontWeight: 900, marginTop: ".35rem", color: "#b7f0cf" }}>{money(currentMonthTotal)}</div>
          <div style={{ display: "grid", gap: ".45rem", marginTop: ".8rem" }}>
            {monthlyTotals.length ? monthlyTotals.slice(0, 6).map(([month, amount]) => <div key={month} style={{ display: "flex", justifyContent: "space-between", gap: ".7rem", borderBottom: "1px solid #394456", paddingBottom: ".4rem", fontSize: ".8rem" }}><span style={{ textTransform: "capitalize" }}>{monthLabel(month)}</span><strong>{money(amount)}</strong></div>) : <span style={subText}>Sin recaudación acreditada.</span>}
          </div>
        </article>

        <article style={panel}>
          <div style={{ fontSize: ".76rem", color: "#c4cad4", fontWeight: 800 }}>RECAUDACIÓN GENERAL · ANUAL</div>
          <div style={{ fontSize: "1.65rem", fontWeight: 900, marginTop: ".35rem", color: "#b7f0cf" }}>{money(currentYearTotal)}</div>
          <div style={{ display: "grid", gap: ".45rem", marginTop: ".8rem" }}>
            {annualTotals.length ? annualTotals.map(([year, amount]) => <div key={year} style={{ display: "flex", justifyContent: "space-between", gap: ".7rem", borderBottom: "1px solid #394456", paddingBottom: ".4rem", fontSize: ".8rem" }}><span>{year}</span><strong>{money(amount)}</strong></div>) : <span style={subText}>Sin recaudación acreditada.</span>}
          </div>
        </article>
      </section>

      <button type="button" onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen} style={{ ...panel, width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", textAlign: "left", cursor: "pointer", borderColor: historyOpen ? "#b5122a" : "#343c4b" }}>
        <span><strong style={{ display: "block", fontSize: "1rem" }}>Historial de movimientos</strong><span style={{ ...subText, display: "block", marginTop: ".25rem" }}>Consultar cada pago, quién lo realizó, club, concepto y fecha</span></span>
        <span aria-hidden="true" style={{ width: 42, height: 42, borderRadius: 12, display: "grid", placeItems: "center", background: "#b5122a", fontSize: "1.5rem", flexShrink: 0 }}>⌕</span>
      </button>

      {historyOpen && <section style={{ ...panel, marginTop: ".8rem" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".8rem", marginBottom: ".8rem" }}>
          <h2 style={sectionTitle}>Historial completo</h2>
          <button type="button" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen} style={{ ...field, width: "auto", display: "flex", alignItems: "center", gap: ".4rem", fontWeight: 800 }}><span aria-hidden="true">⌕</span> Buscar</button>
        </div>
        {filtersOpen && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(165px,1fr))", gap: ".65rem", marginBottom: "1rem" }}>
          <label style={{ ...subText }}>Fecha<input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }} /></label>
          <label style={{ ...subText }}>Club o equipo<select value={clubFilter} onChange={(event) => setClubFilter(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }}><option value="all">Todos los clubes</option>{clubs.map((club) => <option key={club} value={club}>{club}</option>)}</select></label>
          <label style={{ ...subText }}>Concepto<select value={conceptFilter} onChange={(event) => setConceptFilter(event.target.value)} style={{ ...field, display: "block", marginTop: ".3rem" }}><option value="all">Todos los conceptos</option>{concepts.map((concept) => <option key={concept} value={concept}>{concept}</option>)}</select></label>
          <label style={{ ...subText }}>Buscar texto<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pagador, club o detalle…" style={{ ...field, display: "block", marginTop: ".3rem" }} /></label>
          <button type="button" onClick={() => { setDateFilter(""); setClubFilter("all"); setConceptFilter("all"); setSearch(""); }} style={{ ...field, alignSelf: "end", fontWeight: 800 }}>Limpiar filtros</button>
        </div>}
        {loading ? <p style={subText}>Cargando movimientos…</p> : filteredRows.length === 0 ? <p style={subText}>No hay movimientos para la búsqueda seleccionada.</p> : <div style={{ display: "grid", gap: ".7rem" }}>
          {filteredRows.map((row) => <article key={row.id} style={{ border: "1px solid #394456", background: "#202938", borderRadius: 11, padding: ".85rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: ".8rem", flexWrap: "wrap" }}>
              <div><strong>{dateLabel(row.paid_at || row.initiated_at)}</strong><div style={{ ...subText, marginTop: ".25rem" }}>Pagó: {row.payer}</div><div style={{ ...subText, marginTop: ".15rem" }}>Operación {row.id.slice(0, 8)}</div></div>
              <div style={{ textAlign: "right" }}><strong style={{ fontSize: "1.05rem" }}>{money(row.amount)}</strong><div style={{ color: row.status === "approved" ? "#b7f0cf" : row.status === "pending" ? "#f6d58b" : "#ffd1d8", fontSize: ".72rem", fontWeight: 900 }}>{paymentStatus[row.status] || row.status}</div></div>
            </div>
            {row.items.length ? (
              <div style={{ marginTop: ".7rem", borderTop: "1px solid #394456", paddingTop: ".65rem", display: "grid", gap: ".55rem" }}>
                {row.items.map((item) => (
                  <div key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: ".6rem", fontSize: ".8rem" }}>
                    <div>
                      <strong>{item.concept}</strong>
                      <div style={{ ...subText, marginTop: ".15rem" }}>
                        {item.club}{item.player ? " · " + item.player : ""}{item.category ? " · " + item.category : ""}
                      </div>
                      {item.description ? <div style={{ ...subText, marginTop: ".15rem" }}>{item.description}</div> : null}
                      <div style={{ color: "#8f9bad", fontSize: ".7rem", marginTop: ".15rem" }}>Cargo registrado por: {item.createdBy}</div>
                    </div>
                    <strong>{money(item.amount)}</strong>
                  </div>
                ))}
              </div>
            ) : <p style={{ ...subText, marginBottom: 0 }}>Sin detalle de concepto o club asociado.</p>}
          </article>)}
        </div>}
        <p style={{ color: "#8f9bad", fontSize: ".7rem", margin: ".9rem 0 0" }}>Se muestran hasta 1.000 operaciones recientes. La recaudación suma únicamente pagos acreditados.</p>
      </section>}
    </main>
  );
}

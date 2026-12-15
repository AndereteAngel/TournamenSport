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
  const [clubList, setClubList] = useState([]);
  const [selectedClubId, setSelectedClubId] = useState("");
  const [clubSearch, setClubSearch] = useState("");
  const [detailFrom, setDetailFrom] = useState("");
  const [detailTo, setDetailTo] = useState("");
  const [detailConcept, setDetailConcept] = useState("all");
  const [detailSearch, setDetailSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [clubFilter, setClubFilter] = useState("all");
  const [conceptFilter, setConceptFilter] = useState("all");
  const [reviewingPaymentId, setReviewingPaymentId] = useState("");
  const [reviewMessage, setReviewMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: payments, error: paymentsError } = await supabase
        .from("fefutin_payments")
        .select("id,provider,amount,currency,status,payer_user_id,initiated_at,paid_at,metadata,provider_status_detail")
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
      const { data: clubRows, error: clubsError } = await supabase
        .from("fefutin_clubs").select("id,name,logo_path").order("name");
      if (clubsError) throw clubsError;
      const clubById = new Map((clubRows || []).map((club) => [club.id, club]));
      setClubList(clubRows || []);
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
          clubId: charge.club_id || null,
          club: clubById.get(charge.club_id)?.name || overview?.club_name || "Club no disponible",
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

  const reviewTransfer = async (paymentId, decision) => {
    if (reviewingPaymentId) return;
    let reason = null;
    if (decision === "approve" && !window.confirm("¿Confirmás que el dinero ingresó en la cuenta de FEFUTIN? Los fichajes quedarán acreditados.")) return;
    if (decision === "reject") {
      reason = window.prompt("Indicá el motivo del rechazo (mínimo 5 caracteres):");
      if (!reason || reason.trim().length < 5) return;
    }
    setReviewingPaymentId(paymentId);
    setReviewMessage("");
    const { data, error: rpcError } = await supabase.rpc("review_fefutin_transfer", {
      p_payment_id: paymentId,
      p_decision: decision,
      p_rejection_reason: reason,
    });
    if (rpcError || data?.error) {
      setReviewMessage(rpcError?.message || data?.error || "No se pudo procesar la transferencia.");
    } else {
      setReviewMessage(decision === "approve" ? "Transferencia acreditada y fichajes actualizados." : "Transferencia rechazada. Los cargos siguen pendientes.");
      await load();
    }
    setReviewingPaymentId("");
  };

  useEffect(() => { load(); }, [load]);

  const approvedRows = useMemo(() => rows.filter((row) => row.status === "approved"), [rows]);

  const clubTotals = useMemo(() => {
    const totals = new Map((clubList || []).map((club) => [club.id, {
      id: club.id, name: club.name, logoPath: club.logo_path || "", amount: 0,
    }]));
    approvedRows.forEach((row) => row.items.forEach((item) => {
      if (!item.clubId) return;
      if (!totals.has(item.clubId)) totals.set(item.clubId, {
        id: item.clubId, name: item.club, logoPath: "", amount: 0,
      });
      totals.get(item.clubId).amount += item.amount;
    }));
    return [...totals.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "es"));
  }, [approvedRows, clubList]);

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
  const selectedClub = clubTotals.find((club) => club.id === selectedClubId) || null;
  const visibleClubTotals = useMemo(() => {
    const term = clubSearch.trim().toLocaleLowerCase("es");
    return term ? clubTotals.filter((club) => club.name.toLocaleLowerCase("es").includes(term)) : clubTotals;
  }, [clubTotals, clubSearch]);
  const selectedClubMovements = useMemo(() => {
    const term = detailSearch.trim().toLocaleLowerCase("es");
    return approvedRows.flatMap((row) => {
      const date = row.paid_at || row.initiated_at || "";
      const day = date.slice(0, 10);
      if (detailFrom && day < detailFrom) return [];
      if (detailTo && day > detailTo) return [];
      const matchingItems = row.items.filter((item) => {
        if (item.clubId !== selectedClubId) return false;
        if (detailConcept !== "all" && item.concept !== detailConcept) return false;
        if (!term) return true;
        return [row.payer, item.concept, item.description, item.player, item.createdBy, item.category]
          .join(" ").toLocaleLowerCase("es").includes(term);
      });
      return matchingItems.map((item) => ({ ...row, item }));
    });
  }, [approvedRows, selectedClubId, detailFrom, detailTo, detailConcept, detailSearch]);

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
  const field = { width: "100%", minWidth: 0, maxWidth: "100%", height: 44, boxSizing: "border-box", border: "1px solid #4b5565", borderRadius: 9, padding: ".65rem .75rem", background: "#202938", color: "#fff", font: "inherit" };
  const subText = { color: "#aeb7c5", fontSize: ".76rem" };
  const filterGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,205px),1fr))", gap: ".7rem", width: "100%", minWidth: 0 };
  const filterLabel = { ...subText, display: "block", minWidth: 0, width: "100%" };
  const filterControl = { ...field, display: "block", marginTop: ".35rem" };
  const sectionTitle = { margin: "0 0 .85rem", fontSize: "1rem", fontWeight: 900 };

  return (
    <main style={{ width: "100%", maxWidth: 1180, margin: "0 auto", padding: "1rem", color: "#fff", fontFamily: "'Montserrat', sans-serif" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".8rem", flexWrap: "wrap", marginBottom: "1.2rem" }}>
        <div>
          <div style={{ color: "#ff0000", fontSize: ".72rem", fontWeight: 900, letterSpacing: ".13em" }}>ADMINISTRACIÓN FEFUTIN</div>
          <h1 style={{ margin: ".25rem 0 0", fontSize: "clamp(1.5rem,4vw,2rem)" }}>Finanzas</h1>
          <p style={{ color: "#c4cad4", margin: ".35rem 0 0", fontSize: ".86rem" }}>Control de gastos, recaudación e historial institucional.</p>
        </div>
        <div style={{ display: "flex", gap: ".5rem" }}>
          <button type="button" onClick={load} disabled={loading} style={{ ...field, width: "auto", fontWeight: 800 }}>{loading ? "Actualizando…" : "Actualizar"}</button>
          <button type="button" onClick={onBack} style={{ ...field, width: "auto", background: "#ff0000", borderColor: "#ff0000", fontWeight: 900 }}>Volver</button>
        </div>
      </header>

      {error && <div role="alert" style={{ ...panel, borderColor: "#ff0000", color: "#ffd5dc", marginBottom: "1rem" }}>{error}</div>}

      {(() => {
        const transfers = rows.filter((row) => row.provider === "transfer" && row.status === "pending");
        return (
          <section style={{ ...panel, marginBottom: "1rem", borderColor: transfers.length ? "#ff0000" : "#343c4b" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".7rem", flexWrap: "wrap" }}>
              <div>
                <div style={{ color: "#ff0000", fontSize: ".72rem", fontWeight: 900, letterSpacing: ".1em" }}>CONTROL DE TRANSFERENCIAS</div>
                <h2 style={{ margin: ".25rem 0 0", fontSize: "1.05rem" }}>Pendientes de verificación</h2>
              </div>
              <strong style={{ fontSize: "1.3rem" }}>{transfers.length}</strong>
            </div>
            {reviewMessage && <p role="status" style={{ color: "#ffe2a8", fontSize: ".8rem" }}>{reviewMessage}</p>}
            {transfers.length ? <div style={{ display: "grid", gap: ".7rem", marginTop: ".8rem" }}>
              {transfers.map((row) => (
                <article key={row.id} style={{ background: "#202938", border: "1px solid #394456", borderRadius: 11, padding: ".85rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap" }}>
                    <div><strong>{row.items[0]?.club || "Club sin identificar"}</strong><div style={subText}>Solicitó: {row.payer} · {dateLabel(row.initiated_at)}</div><div style={subText}>Referencia: {row.id.slice(0, 8)}</div></div>
                    <strong style={{ fontSize: "1.1rem" }}>{money(row.amount)}</strong>
                  </div>
                  <div style={{ display: "grid", gap: ".25rem", marginTop: ".65rem" }}>
                    {row.items.map((item) => <div key={item.id} style={{ ...subText, display: "flex", justifyContent: "space-between", gap: ".5rem" }}><span>{item.player || item.concept}</span><strong>{money(item.amount)}</strong></div>)}
                  </div>
                  <div style={{ display: "flex", gap: ".55rem", flexWrap: "wrap", marginTop: ".8rem" }}>
                    <button type="button" disabled={Boolean(reviewingPaymentId)} onClick={() => reviewTransfer(row.id, "approve")} style={{ border: 0, borderRadius: 8, background: "#168b52", color: "#fff", padding: ".65rem .85rem", fontWeight: 900 }}>{reviewingPaymentId === row.id ? "Procesando…" : "Confirmar ingreso y acreditar"}</button>
                    <button type="button" disabled={Boolean(reviewingPaymentId)} onClick={() => reviewTransfer(row.id, "reject")} style={{ border: "1px solid #e16b7a", borderRadius: 8, background: "transparent", color: "#ffd1d8", padding: ".65rem .85rem", fontWeight: 800 }}>Rechazar</button>
                  </div>
                </article>
              ))}
            </div> : <p style={{ ...subText, marginBottom: 0, marginTop: ".7rem" }}>No hay transferencias pendientes de verificación.</p>}
          </section>
        );
      })()}

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,235px),1fr))", gap: ".8rem", marginBottom: "1rem" }}>
        <article style={{ ...panel, borderTop: "3px solid #ff0000" }}>
          <div style={{ fontSize: ".76rem", color: "#c4cad4", fontWeight: 800 }}>GASTOS POR EQUIPO O CLUB</div>
          <div style={{ fontSize: "1.15rem", fontWeight: 900, marginTop: ".5rem" }}>Registro de egresos</div>
          <p style={{ ...subText, lineHeight: 1.5, marginBottom: 0 }}>Todavía no hay un registro de gastos conectado a la base financiera. No se muestran importes estimados ni ficticios.</p>
        </article>

        <article style={{ ...panel, gridColumn: "1 / -1" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: ".8rem", flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: ".76rem", color: "#c4cad4", fontWeight: 800 }}>RECAUDACIÓN POR CLUB</div>
              <div style={{ fontSize: "1.65rem", fontWeight: 900, marginTop: ".35rem", color: "#b7f0cf" }}>{money(clubTotals.reduce((sum, item) => sum + item.amount, 0))}</div>
            </div>
            <span style={subText}>Seleccioná un equipo para ver sus movimientos</span>
          </div>
          <div style={{ marginTop: ".9rem", marginBottom: ".75rem", display: "flex", alignItems: "center", gap: ".6rem", flexWrap: "wrap" }}>
            <label style={{ ...filterLabel, flex: "1 1 240px" }}>Buscar club o equipo
              <input value={clubSearch} onChange={(event) => setClubSearch(event.target.value)} placeholder="Escribí el nombre del club…" style={filterControl} />
            </label>
            <span style={{ ...subText, alignSelf: "end", paddingBottom: ".75rem" }}>{visibleClubTotals.length} de {clubTotals.length} clubes</span>
            {clubSearch && <button type="button" onClick={() => setClubSearch("")} style={{ ...field, width: "auto", alignSelf: "end", padding: ".55rem .8rem" }}>Limpiar</button>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,165px),1fr))", gap: ".65rem" }}>
            {visibleClubTotals.map((club) => {
              const logoUrl = club.logoPath ? supabase.storage.from("fefutin-clubs").getPublicUrl(club.logoPath).data.publicUrl : "";
              const active = selectedClubId === club.id;
              return <button key={club.id} type="button" onClick={() => {
                setSelectedClubId(active ? "" : club.id);
                setDetailFrom(""); setDetailTo(""); setDetailConcept("all"); setDetailSearch("");
              }} aria-pressed={active} style={{ display: "flex", alignItems: "center", gap: ".75rem", minWidth: 0, padding: ".75rem", border: active ? "2px solid #ff0000" : "1px solid #414b5d", borderRadius: 13, background: active ? "#2b202b" : "#202938", color: "#fff", textAlign: "left", cursor: "pointer" }}>
                <span style={{ width: 54, height: 54, flexShrink: 0, display: "grid", placeItems: "center", borderRadius: 10, background: "#fff", overflow: "hidden" }}>
                  {logoUrl ? <img src={logoUrl} alt={"Escudo de " + club.name} style={{ width: "88%", height: "88%", objectFit: "contain" }} /> : <span style={{ color: "#171c27", fontSize: ".62rem", fontWeight: 900 }}>FEFUTIN</span>}
                </span>
                <span style={{ minWidth: 0 }}>
                  <strong style={{ display: "block", fontSize: ".82rem", overflowWrap: "anywhere" }}>{club.name}</strong>
                  <strong style={{ display: "block", marginTop: ".3rem", color: "#b7f0cf", fontSize: ".96rem" }}>{money(club.amount)}</strong>
                  <span style={{ display: "block", color: "#aeb7c5", fontSize: ".68rem", marginTop: ".15rem" }}>{active ? "Ver detalle abierto" : "Ver movimientos →"}</span>
                </span>
              </button>;
            })}
            {!clubTotals.length && <span style={subText}>Todavía no hay clubes registrados.</span>}
            {clubTotals.length > 0 && visibleClubTotals.length === 0 && <span style={subText}>No encontramos clubes con ese nombre.</span>}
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

      {selectedClub && <section style={{ ...panel, marginBottom: "1rem", borderColor: "#ff0000" }}>
        <div style={{ display: "flex", alignItems: "center", gap: ".85rem", flexWrap: "wrap", marginBottom: "1rem" }}>
          {selectedClub.logoPath ? <img src={supabase.storage.from("fefutin-clubs").getPublicUrl(selectedClub.logoPath).data.publicUrl} alt={"Escudo de " + selectedClub.name} style={{ width: 68, height: 68, objectFit: "contain", background: "#fff", borderRadius: 12, padding: 5 }} /> : null}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ color: "#ff0000", fontSize: ".7rem", fontWeight: 900, letterSpacing: ".1em" }}>DETALLE DE RECAUDACIÓN</div>
            <h2 style={{ margin: ".2rem 0", fontSize: "1.25rem" }}>{selectedClub.name}</h2>
            <strong style={{ color: "#b7f0cf", fontSize: "1.45rem" }}>{money(selectedClub.amount)}</strong>
          </div>
          <button type="button" onClick={() => setSelectedClubId("")} style={{ ...field, width: "auto" }}>Cerrar detalle</button>
        </div>
        <div style={{ ...filterGrid, marginBottom: "1rem" }}>
          <label style={filterLabel}>Desde<input type="date" value={detailFrom} onChange={(event) => setDetailFrom(event.target.value)} style={filterControl} /></label>
          <label style={filterLabel}>Hasta<input type="date" value={detailTo} onChange={(event) => setDetailTo(event.target.value)} style={filterControl} /></label>
          <label style={filterLabel}>Concepto<select value={detailConcept} onChange={(event) => setDetailConcept(event.target.value)} style={filterControl}><option value="all">Todos los conceptos</option>{concepts.map((concept) => <option key={concept} value={concept}>{concept}</option>)}</select></label>
          <label style={filterLabel}>Buscar movimiento<input value={detailSearch} onChange={(event) => setDetailSearch(event.target.value)} placeholder="Quién pagó, jugador, concepto…" style={filterControl} /></label>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".7rem", marginBottom: ".65rem" }}>
          <strong>Movimientos acreditados</strong>
          <button type="button" onClick={() => { setDetailFrom(""); setDetailTo(""); setDetailConcept("all"); setDetailSearch(""); }} style={{ ...field, width: "auto", padding: ".45rem .65rem", fontSize: ".75rem" }}>Limpiar filtros</button>
        </div>
        {selectedClubMovements.length ? <div style={{ display: "grid", gap: ".6rem" }}>
          {selectedClubMovements.map((movement, index) => <article key={movement.id + "-" + movement.item.id + "-" + index} style={{ background: "#202938", border: "1px solid #394456", borderRadius: 10, padding: ".8rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap" }}>
              <div><strong>{movement.item.concept}</strong><div style={{ ...subText, marginTop: ".2rem" }}>{dateLabel(movement.paid_at || movement.initiated_at)}</div></div>
              <strong style={{ color: "#b7f0cf" }}>{money(movement.item.amount)}</strong>
            </div>
            <div style={{ ...subText, marginTop: ".45rem", lineHeight: 1.55 }}>
              Pagó: <strong style={{ color: "#fff" }}>{movement.payer}</strong>
              {movement.item.player ? <> · Jugador: {movement.item.player}</> : null}
              {movement.item.category ? <> · Categoría: {movement.item.category}</> : null}
            </div>
            {movement.item.description ? <div style={{ ...subText, marginTop: ".2rem" }}>{movement.item.description}</div> : null}
            <div style={{ color: "#8f9bad", fontSize: ".68rem", marginTop: ".3rem" }}>Cargo registrado por: {movement.item.createdBy} · Operación {movement.id.slice(0, 8)}</div>
          </article>)}
        </div> : <p style={subText}>No hay movimientos acreditados que coincidan con estos filtros.</p>}
      </section>}

      <button type="button" onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen} style={{ ...panel, width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", textAlign: "left", cursor: "pointer", borderColor: historyOpen ? "#ff0000" : "#343c4b" }}>
        <span><strong style={{ display: "block", fontSize: "1rem" }}>Historial de movimientos</strong><span style={{ ...subText, display: "block", marginTop: ".25rem" }}>Consultar cada pago, quién lo realizó, club, concepto y fecha</span></span>
        <span aria-hidden="true" style={{ width: 42, height: 42, borderRadius: 12, display: "grid", placeItems: "center", background: "#ff0000", fontSize: "1.5rem", flexShrink: 0 }}>⌕</span>
      </button>

      {historyOpen && <section style={{ ...panel, marginTop: ".8rem" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".8rem", marginBottom: ".8rem" }}>
          <h2 style={sectionTitle}>Historial completo</h2>
          <button type="button" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen} style={{ ...field, width: "auto", display: "flex", alignItems: "center", gap: ".4rem", fontWeight: 800 }}><span aria-hidden="true">⌕</span> Buscar</button>
        </div>
        {filtersOpen && <div style={{ ...filterGrid, marginBottom: "1rem" }}>
          <label style={filterLabel}>Fecha<input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} style={filterControl} /></label>
          <label style={filterLabel}>Club o equipo<select value={clubFilter} onChange={(event) => setClubFilter(event.target.value)} style={filterControl}><option value="all">Todos los clubes</option>{clubs.map((club) => <option key={club} value={club}>{club}</option>)}</select></label>
          <label style={filterLabel}>Concepto<select value={conceptFilter} onChange={(event) => setConceptFilter(event.target.value)} style={filterControl}><option value="all">Todos los conceptos</option>{concepts.map((concept) => <option key={concept} value={concept}>{concept}</option>)}</select></label>
          <label style={filterLabel}>Buscar texto<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pagador, club o detalle…" style={filterControl} /></label>
          <button type="button" onClick={() => { setDateFilter(""); setClubFilter("all"); setConceptFilter("all"); setSearch(""); }} style={{ ...field, width: "100%", alignSelf: "end", fontWeight: 800 }}>Limpiar filtros</button>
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

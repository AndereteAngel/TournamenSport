import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

const panelStyle = {
  background: "#080808",
  color: "#fff",
  border: "1px solid #ff0000",
  borderRadius: "12px",
  padding: "1rem",
};
const buttonStyle = {
  border: "1px solid #fff",
  borderRadius: "8px",
  padding: ".65rem .9rem",
  background: "#ff0000",
  color: "#fff",
  fontWeight: 900,
  cursor: "pointer",
};

export function ReferenteTorneoSolicitudes({ currentUser, onBack, onSubmitted }) {
  const [requests, setRequests] = useState([]);
  const [availableTurns, setAvailableTurns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sendingId, setSendingId] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [clubs, setClubs] = useState([]);
  const [selectedClubId, setSelectedClubId] = useState("");
  const [categoryStatuses, setCategoryStatuses] = useState({});
  const [selectedCategoriesByTurn, setSelectedCategoriesByTurn] = useState({});
  const isDirectivo = currentUser?.role === "directivo";

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const turnsResult = await supabase.rpc("get_fefutin_tournament_turns");
      if (turnsResult.error) throw turnsResult.error;

      let requestsResult;
      let targetClubForStatuses = null;
      if (isDirectivo) {
        const clubsResult = await supabase.rpc("get_fefutin_active_clubs");
        if (clubsResult.error) throw clubsResult.error;
        const availableClubs = clubsResult.data || [];
        setClubs(availableClubs);
        const targetClubId = selectedClubId || availableClubs[0]?.club_id || "";
        targetClubForStatuses = targetClubId || null;
        if (!selectedClubId && targetClubId) setSelectedClubId(targetClubId);
        requestsResult = targetClubId
          ? await supabase.rpc("get_fefutin_my_tournament_requests", { p_club_id: targetClubId })
          : { data: [], error: null };
      } else {
        requestsResult = await supabase.rpc("get_fefutin_my_tournament_requests");
      }

      if (requestsResult.error) throw requestsResult.error;

      const statusesResult = await supabase.rpc("get_fefutin_my_tournament_category_statuses",
        isDirectivo ? { p_club_id: targetClubForStatuses } : {}
      );
      if (statusesResult.error) throw statusesResult.error;
      setCategoryStatuses(Object.fromEntries((statusesResult.data || []).map((item) => [item.tournament_category_id, String(item.status || "").toLowerCase()])));
      setSelectedCategoriesByTurn({});

      const allTurns = (turnsResult.data || []).map((turn) => ({
        tournamentId: turn.tournament_id,
        tournamentTitle: turn.tournament_title || "Torneo FEFUTIN",
        branchName: turn.branch_name || "Rama sin identificar",
        id: turn.turn_id,
        turno: turn.turno || "Día sin identificar",
        status: String(turn.turn_status || "").toLowerCase(),
        categories: (Array.isArray(turn.categories) ? turn.categories : [])
          .filter((category) => String(category?.name || "").trim()),
      }));

      setRequests(requestsResult.data || []);
      setAvailableTurns(allTurns);
    } catch (loadError) {
      console.error("Error al cargar la oferta normalizada de torneos:", loadError);
      setError(loadError.message || "No se pudieron cargar los torneos y las inscripciones.");
      setAvailableTurns([]);
    } finally {
      setLoading(false);
    }
  }, [isDirectivo, selectedClubId]);

  useEffect(() => { loadData(); }, [loadData]);

  const requestTournament = async (turn, categoryIds) => {
    if (sendingId || !turn?.tournamentId || !turn?.id || !Array.isArray(categoryIds) || !categoryIds.length) return;
    const requestKey = `${turn.tournamentId}-${turn.id}`;
    setSendingId(requestKey);
    setError("");
    setNotice("");
    try {
      if (isDirectivo && !selectedClubId) throw new Error("Elegí primero el club que querés inscribir.");
      const requestArgs = {
        p_tournament_id: turn.tournamentId,
        p_turn_id: turn.id,
        p_category_ids: categoryIds,
        p_club_id: isDirectivo ? selectedClubId : null,
      };
      const { error: requestError } = await supabase.rpc("submit_fefutin_club_category_participation_request", requestArgs);
      if (requestError) throw requestError;

      setNotice(`Solicitud enviada para ${turn.tournamentTitle} · ${turn.turno}. ${categoryIds.length} categoría(s) quedaron pendientes de aprobación.`);
      await loadData();
      onSubmitted?.();
    } catch (requestError) {
      console.error("Error al solicitar participación en el torneo:", requestError);
      setError(requestError.message || "No se pudo enviar la solicitud.");
    } finally {
      setSendingId(null);
    }
  };

  const toggleCategory = (turnKey, categoryId) => {
    setSelectedCategoriesByTurn((current) => {
      const selected = current[turnKey] || [];
      const next = selected.includes(categoryId)
        ? selected.filter((id) => id !== categoryId)
        : [...selected, categoryId];
      return { ...current, [turnKey]: next };
    });
  };

  return (
    <div className="tc-form-screen" style={{ width: "100%", maxWidth: "100%", padding: 0, minHeight: "70vh", boxSizing: "border-box" }}>
      <section className="cr-card" style={{ ...panelStyle, width: "100%", boxSizing: "border-box", padding: "clamp(1rem, 3vw, 2rem)" }}>
        <button type="button" className="tc-form-back" onClick={onBack}>← Volver al inicio</button>
        <p style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".12em", fontSize: ".72rem", margin: "1.25rem 0 .35rem" }}>{isDirectivo ? "GESTIÓN DE CLUBES" : "ÁREA DEL REFERENTE"}</p>
        <h2 className="cr-title" style={{ color: "#fff", margin: "0 0 .5rem" }}>TORNEOS</h2>
        <p style={{ color: "#d1d5db", lineHeight: 1.55, marginTop: 0 }}>
          Consultá los torneos en los que tu club ya participa y todas las competencias creadas. Si la inscripción está abierta, podés solicitar participar en las categorías de ese día.
        </p>
        {error && <p role="alert" style={{ color: "#fecaca", background: "#ff0000", border: "1px solid #ff0000", borderRadius: "8px", padding: ".75rem", whiteSpace: "pre-wrap" }}>{error}</p>}
        {notice && <p role="status" style={{ color: "#bbf7d0", background: "#052e16", border: "1px solid #166534", borderRadius: "8px", padding: ".75rem" }}>{notice}</p>}

        {isDirectivo && (
          <label style={{ display: "grid", gap: ".4rem", marginTop: "1rem", color: "#fff", fontWeight: 800, fontSize: ".85rem" }}>
            CLUB A INSCRIBIR
            <select value={selectedClubId} onChange={(event) => setSelectedClubId(event.target.value)} style={{ ...panelStyle, background: "#fff", color: "#171c27", padding: ".75rem", borderRadius: "8px" }}>
              <option value="">Elegí un club habilitado</option>
              {clubs.map((club) => <option key={club.club_id} value={club.club_id}>{club.club_name}</option>)}
            </select>
          </label>
        )}
        <section style={{ ...panelStyle, borderColor: "#444", marginTop: "1rem" }}>
          <h3 style={{ color: "#fff", margin: 0 }}>MIS TORNEOS Y OTROS TORNEOS</h3>
          <p style={{ color: "#aaa", fontSize: ".82rem", margin: ".3rem 0 0" }}>
            Los torneos se mantienen visibles aunque la inscripción esté cerrada. Cada tarjeta indica la situación de tu club.
          </p>
          {isDirectivo && !selectedClubId && !loading ? <p style={{ color: "#facc15" }}>No hay clubes habilitados para inscribir. Primero debe aprobarse el alta institucional.</p> : loading ? <p style={{ color: "#ccc" }}>Cargando torneos e inscripciones...</p> : (
            <div style={{ display: "grid", gap: ".85rem", width: "100%", marginTop: "1rem" }}>
              {availableTurns.map((turn) => {
                const request = requests.find((item) =>
                  String(item.tournament_id) === String(turn.tournamentId) &&
                  String(item.turn_id) === String(turn.id)
                );
                const isPending = request?.status === "pendiente";
                const isOpen = turn.status === "inscripcion" && turn.categories.some((category) => String(category.status || "").toLowerCase() === "inscripcion");
                const categories = turn.categories.map((category) => category.name);
                const requestKey = `${turn.tournamentId}-${turn.id}`;
                const selectableCategories = turn.categories.filter((category) =>
                  String(category.status || "").toLowerCase() === "inscripcion" &&
                  !["pendiente", "aprobado"].includes(categoryStatuses[category.tournament_category_id])
                );
                const pendingCategories = turn.categories.filter((category) =>
                  categoryStatuses[category.tournament_category_id] === "pendiente"
                );
                const enrolledCategories = turn.categories.filter((category) =>
                  categoryStatuses[category.tournament_category_id] === "aprobado"
                );
                const selectedIds = (selectedCategoriesByTurn[requestKey] || []).filter((id) =>
                  selectableCategories.some((category) => category.tournament_category_id === id)
                );
                const allSelectableIds = selectableCategories.map((category) => category.tournament_category_id);

                return (
                  <article key={requestKey} style={{ display: "grid", gap: ".65rem", padding: ".9rem", border: "1px solid #444", borderRadius: "9px", background: "#111", minWidth: 0 }}>
                    <strong style={{ color: "#fff", display: "block", overflowWrap: "anywhere" }}>{turn.tournamentTitle}</strong>
                    <span style={{ color: "#ffb3bf", fontSize: ".82rem" }}>{turn.branchName} · {turn.turno}</span>
                    <span style={{ color: "#ddd", fontSize: ".82rem" }}>{categories.join(" · ")}</span>
                    {enrolledCategories.length > 0 && (
                      <span style={{ color: "#86efac", fontSize: ".8rem" }}>
                        ✓ YA INSCRIPTO: {enrolledCategories.map((category) => category.name).join(" · ")}
                      </span>
                    )}
                    {pendingCategories.length > 0 && (
                      <span style={{ color: "#fde68a", fontSize: ".8rem" }}>
                        SOLICITUD PENDIENTE: {pendingCategories.map((category) => category.name).join(" · ")}
                      </span>
                    )}
                    {request?.status === "desestimado" && (
                      <span style={{ color: "#fca5a5", fontSize: ".8rem" }}>
                        SOLICITUD ANTERIOR DESESTIMADA · Podés volver a pedir las categorías que sigan abiertas.
                      </span>
                    )}
                    {isPending ? (
                      <span style={{ color: "#fde68a", fontSize: ".82rem" }}>
                        Esperá la resolución de las categorías pendientes antes de enviar otra solicitud para este día.
                      </span>
                    ) : isOpen && selectableCategories.length > 0 ? (
                      <div style={{ display: "grid", gap: ".65rem" }}>
                        <strong style={{ color: "#fff", fontSize: ".82rem" }}>ELEGÍ LAS CATEGORÍAS</strong>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: ".45rem" }}>
                          {selectableCategories.map((category) => {
                            const categoryId = category.tournament_category_id;
                            return (
                              <label key={categoryId} style={{ display: "flex", alignItems: "center", gap: ".5rem", padding: ".6rem", border: "1px solid #555", borderRadius: "7px", color: "#fff", background: "#1b1b1b", fontSize: ".84rem" }}>
                                <input
                                  type="checkbox"
                                  checked={selectedIds.includes(categoryId)}
                                  onChange={() => toggleCategory(requestKey, categoryId)}
                                  style={{ width: "18px", height: "18px", accentColor: "#ff0000" }}
                                />
                                {category.name}
                              </label>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          style={{ ...buttonStyle, display: "block", width: "100%", minHeight: "44px", boxSizing: "border-box", fontSize: ".86rem" }}
                          disabled={Boolean(sendingId)}
                          onClick={() => requestTournament(turn, allSelectableIds)}
                        >
                          {sendingId === requestKey ? "ENVIANDO..." : "SOLICITAR INSCRIPCIÓN · TODA LA TIRA"}
                        </button>
                        <button
                          type="button"
                          style={{ ...buttonStyle, background: "#171c27", borderColor: "#ff0000", display: "block", width: "100%", minHeight: "44px", boxSizing: "border-box", fontSize: ".86rem" }}
                          disabled={Boolean(sendingId) || selectedIds.length === 0}
                          onClick={() => requestTournament(turn, selectedIds)}
                        >
                          {sendingId === requestKey ? "ENVIANDO..." : `SOLICITAR CATEGORÍAS SELECCIONADAS (${selectedIds.length})`}
                        </button>
                      </div>
                    ) : isOpen ? (
                      <span style={{ color: "#aaa", fontSize: ".82rem" }}>No quedan categorías abiertas para solicitar en este día.</span>
                    ) : (
                      <span style={{ color: "#aaa", fontSize: ".82rem" }}>INSCRIPCIÓN CERRADA</span>
                    )}
                  </article>
                );
              })}
              {!availableTurns.length && (
                <p style={{ color: "#aaa", marginBottom: 0 }}>No hay torneos con categorías y días de inscripción abiertos en este momento.</p>
              )}
            </div>
          )}
        </section>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
          <button type="button" className="tc-form-back" onClick={loadData} disabled={loading}>↻ Actualizar torneos e inscripciones</button>
        </div>
      </section>
    </div>
  );
}

export function FefutinClubTournamentRequests({ onChanged }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);
  const [error, setError] = useState("");

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: loadError } = await supabase.rpc("get_fefutin_pending_club_tournament_requests");
    if (loadError) {
      console.error("Error al cargar solicitudes del nuevo esquema:", loadError);
      setError(loadError.message || "No se pudieron cargar las solicitudes.");
      setRequests([]);
    } else setRequests(data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadRequests();
    const intervalId = window.setInterval(loadRequests, 30000);
    return () => window.clearInterval(intervalId);
  }, [loadRequests]);

  const decideRequest = async (request, approve) => {
    if (processingId) return;
    const confirmed = window.confirm(
      approve
        ? `¿Aprobar la participación de ${request.club_name} en "${request.tournament_title}"? Se habilitarán únicamente las categorías solicitadas.`
        : `¿Desestimar la solicitud de ${request.club_name} para "${request.tournament_title}"?`
    );
    if (!confirmed) return;
    setProcessingId(request.id);
    setError("");
    const { error: decisionError } = await supabase.rpc("decide_fefutin_club_tournament_request", {
      p_request_id: request.id,
      p_approve: approve,
    });
    if (decisionError) {
      console.error("Error al resolver solicitud del nuevo esquema:", decisionError);
      setError(decisionError.message || "No se pudo resolver la solicitud.");
    } else {
      await loadRequests();
      onChanged?.();
    }
    setProcessingId(null);
  };

  return (
    <div style={{ borderTop: "1px solid #3a3a3a", marginTop: "1.75rem", paddingTop: "1.4rem" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".75rem", flexWrap: "wrap", marginBottom: ".9rem" }}>
        <div>
          <h3 style={{ color: "#fff", margin: 0 }}>SOLICITUDES DE PARTICIPACIÓN EN TORNEOS</h3>
          <p style={{ color: "#aaa", fontSize: ".82rem", margin: ".3rem 0 0" }}>Las aprobaciones habilitan al club en cada competencia activa del día solicitado.</p>
        </div>
        <button type="button" className="tc-form-back" onClick={loadRequests} disabled={loading}>↻ Actualizar solicitudes</button>
      </div>
      {error && <p role="alert" style={{ color: "#fecaca", background: "#ff0000", border: "1px solid #ff0000", borderRadius: "8px", padding: ".75rem", whiteSpace: "pre-wrap" }}>{error}</p>}
      {!loading && requests.length > 0 && (
        <div role="status" style={{ margin: ".75rem 0", padding: ".85rem", border: "1px solid #ff0000", borderRadius: "9px", background: "#ff0000", color: "#fff", fontWeight: 800 }}>
          🔔 Hay {requests.length} solicitud(es) nueva(s) esperando aprobación de Admin o Directivo.
        </div>
      )}
      {loading ? <p style={{ color: "#ddd" }}>Cargando solicitudes...</p> : requests.length === 0 ? (
        <p style={{ color: "#aaa", padding: ".5rem 0" }}>No hay solicitudes de participación pendientes.</p>
      ) : (
        <div style={{ display: "grid", gap: ".75rem" }}>
          {requests.map((request) => (
            <article key={request.id} style={{ border: "1px solid #ff0000", borderRadius: "10px", background: "#111", padding: ".9rem" }}>
              <strong style={{ color: "#fff", display: "block" }}>{request.club_name}</strong>
              <span style={{ color: "#ccc", display: "block", fontSize: ".8rem", marginTop: ".2rem" }}>Referente: {request.referente_name || "Sin nombre"} · {request.referente_email || "Sin email"}</span>
              <div style={{ margin: ".7rem 0", padding: ".7rem", background: "#1b1b1b", borderRadius: "8px" }}>
                <strong style={{ color: "#ffb3bf" }}>{request.tournament_title}</strong>
                <span style={{ display: "block", color: "#ffb3bf", fontSize: ".82rem", marginTop: ".2rem" }}>{request.turno || "Día sin identificar"}</span>
                <span style={{ display: "block", color: "#ddd", fontSize: ".78rem", marginTop: ".2rem" }}>{request.category_label}</span>
              </div>
              <small style={{ color: "#aaa" }}>Solicitada: {request.created_at ? new Date(request.created_at).toLocaleString("es-AR") : "—"}</small>
              <div style={{ display: "flex", gap: ".55rem", flexWrap: "wrap", marginTop: ".8rem" }}>
                <button type="button" className="cr-btn-gold" disabled={Boolean(processingId)} onClick={() => decideRequest(request, true)}>{processingId === request.id ? "PROCESANDO..." : "APROBAR CATEGORÍAS SOLICITADAS"}</button>
                <button type="button" className="tc-form-back" disabled={Boolean(processingId)} onClick={() => decideRequest(request, false)}>Desestimar</button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

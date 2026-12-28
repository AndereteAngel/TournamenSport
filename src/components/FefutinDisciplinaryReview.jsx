import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

const fieldStyle = { width: "100%", boxSizing: "border-box", padding: ".65rem", border: "1px solid #777", borderRadius: "8px", background: "#fff", color: "#171c27" };
const buttonStyle = { padding: ".65rem .9rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 800, cursor: "pointer" };

export function FefutinDisciplinaryReview({ onBack }) {
  const [cases, setCases] = useState([]);
  const [decisions, setDecisions] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data, error: rpcError } = await supabase.rpc("get_fefutin_pending_disciplinary_cases");
      if (rpcError) throw rpcError;
      setCases(data || []);
    } catch (err) {
      setError(err?.message || "No se pudieron cargar los casos disciplinarios.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadCases(); }, [loadCases]);

  const decide = async (item) => {
    const value = Number(decisions[item.case_id]?.dates || 0);
    if (!Number.isInteger(value) || value < 1 || value > 99) {
      setError("Ingresá una cantidad de jornadas entre 1 y 99.");
      return;
    }
    setSavingId(item.case_id);
    setError("");
    setNotice("");
    try {
      const { error: rpcError } = await supabase.rpc("decide_fefutin_disciplinary_case", {
        p_case_id: item.case_id,
        p_suspension_dates: value,
        p_reason: decisions[item.case_id]?.reason || null,
      });
      if (rpcError) throw rpcError;
      setNotice("Sanción registrada. Las fechas se descontarán cuando el club juegue jornadas de esta rama.");
      await loadCases();
    } catch (err) {
      setError(err?.message || "No se pudo registrar la sanción.");
    } finally {
      setSavingId("");
    }
  };

  return (
    <main style={{ width: "100%", maxWidth: "1100px", margin: "0 auto", padding: "1rem", boxSizing: "border-box", color: "#fff" }}>
      <button type="button" className="tc-form-back" onClick={onBack}>← Volver</button>
      <header style={{ margin: "1rem 0", padding: "1rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "12px", textAlign: "center" }}>
        <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".12em" }}>FEFUTIN · DISCIPLINA</small>
        <h2 style={{ color: "#fff", margin: ".4rem 0" }}>JUGADORES EN REVISIÓN DISCIPLINARIA</h2>
        <p style={{ color: "#ddd", margin: 0, fontSize: ".86rem" }}>Tarjeta roja o tres amarillas acumuladas. El directivo determina la cantidad de jornadas.</p>
      </header>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".7rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        <strong style={{ color: "#fff" }}>{cases.length} caso(s) pendiente(s)</strong>
        <button type="button" onClick={loadCases} disabled={loading} style={{ ...buttonStyle, background: "#171c27" }}>↻ Actualizar</button>
      </div>
      {error && <p role="alert" style={{ padding: ".8rem", background: "#45151b", border: "1px solid #ff0000", borderRadius: "8px", color: "#fff" }}>{error}</p>}
      {notice && <p role="status" style={{ padding: ".8rem", background: "#12351f", border: "1px solid #16a34a", borderRadius: "8px", color: "#fff" }}>{notice}</p>}
      {loading ? <p style={{ color: "#ddd", textAlign: "center", padding: "1.5rem" }}>Cargando revisiones...</p>
        : cases.length === 0 ? <div style={{ padding: "1.4rem", background: "#171c27", border: "1px solid #444", borderRadius: "12px", textAlign: "center", color: "#ddd" }}>No hay jugadores pendientes de dictamen disciplinario.</div>
        : <div style={{ display: "grid", gap: ".85rem" }}>
          {cases.map((item) => (
            <article key={item.case_id} style={{ padding: "1rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "12px", display: "grid", gap: ".65rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: ".6rem", flexWrap: "wrap", alignItems: "center" }}>
                <strong style={{ fontSize: "1.05rem" }}>{item.player_name}</strong>
                <span style={{ padding: ".25rem .55rem", borderRadius: "20px", background: "#ff0000", color: "#fff", fontSize: ".72rem", fontWeight: 900 }}>{item.offense_type === "roja" ? "TARJETA ROJA" : "3 AMARILLAS"}</span>
              </div>
              <div style={{ color: "#ddd", fontSize: ".86rem", lineHeight: 1.5 }}>
                <div><strong>Club:</strong> {item.club_name}</div>
                <div><strong>Rama:</strong> {item.branch_name}</div>
                <div><strong>Categoría:</strong> {item.category_name}</div>
                <div><strong>Fecha:</strong> {item.match_date || "No informada"}</div>
                {item.offense_type === "tres_amarillas" && <div><strong>Amarillas acumuladas:</strong> {item.yellow_count}</div>}
              </div>
              <details style={{ color: "#fff", borderTop: "1px solid #444", paddingTop: ".55rem" }}>
                <summary style={{ cursor: "pointer", fontSize: ".82rem", fontWeight: 800 }}>HISTORIAL DE TARJETAS ({Array.isArray(item.card_history) ? item.card_history.length : 0})</summary>
                <div style={{ display: "grid", gap: ".3rem", marginTop: ".55rem", color: "#ddd", fontSize: ".78rem" }}>
                  {(Array.isArray(item.card_history) ? item.card_history : []).map((event, index) => (
                    <div key={event.match_id + "-" + index}>
                      {event.card_type === "roja" ? "ROJA" : "AMARILLA"} · {event.category_name} · {event.match_date || "Fecha sin informar"}
                    </div>
                  ))}
                </div>
              </details>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(110px,.6fr) minmax(0,1.4fr)", gap: ".6rem" }}>
                <label style={{ display: "grid", gap: ".3rem", color: "#fff", fontSize: ".78rem", fontWeight: 800 }}>
                  JORNADAS
                  <input type="number" min="1" max="99" step="1" value={decisions[item.case_id]?.dates || ""} onChange={(event) => setDecisions((current) => ({ ...current, [item.case_id]: { ...current[item.case_id], dates: event.target.value } }))} style={fieldStyle} placeholder="Ej. 2" />
                </label>
                <label style={{ display: "grid", gap: ".3rem", color: "#fff", fontSize: ".78rem", fontWeight: 800 }}>
                  OBSERVACIÓN (OPCIONAL)
                  <input value={decisions[item.case_id]?.reason || ""} onChange={(event) => setDecisions((current) => ({ ...current, [item.case_id]: { ...current[item.case_id], reason: event.target.value } }))} style={fieldStyle} placeholder="Fundamento del dictamen" />
                </label>
              </div>
              <button type="button" style={buttonStyle} disabled={savingId === item.case_id} onClick={() => decide(item)}>
                {savingId === item.case_id ? "REGISTRANDO..." : "DICTAMINAR SANCIÓN"}
              </button>
            </article>
          ))}
        </div>}
    </main>
  );
}

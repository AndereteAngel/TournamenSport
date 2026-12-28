import {
  calculateGroupStandings,
  generatePlayoffBrackets,
} from "./utils/tournamentLogic";
import { Component, useEffect, useState } from "react";

import { CreateTournament } from "./components/CreateTournament";
import { FefutinNormalizedTournament } from "./components/FefutinNormalizedTournament";
import { GroupStageView } from "./components/GroupStageView";
import { Navbar } from "./components/Navbar";
import { RefereeCarnets } from "./components/RefereeCarnets";
import { TCIcon } from "./components/TCIcon";
import { TournamentNotice, useTournamentNotice } from "./components/TournamentNotice";
import { PlayoffBracket } from "./components/PlayoffBracket";
import { ChampionCelebration } from "./components/ChampionCelebration";
import { ReferenteInscripcion } from "./components/ReferenteInscripcion";
import { ReferenteEquipos } from "./components/ReferenteEquipos";
import { FefutinClubInviteGate } from "./components/FefutinClubInviteGate";
import { FefutinClubTournamentRequests, ReferenteTorneoSolicitudes } from "./components/FefutinClubTournamentRequests";
import { FefutinPlayerApprovals } from "./components/FefutinPlayerApprovals";
import { FefutinDisciplinaryReview } from "./components/FefutinDisciplinaryReview";
import { FefutinPayments, FefutinPaymentsHomeCard } from "./components/FefutinPayments";
import { FefutinFinance } from "./components/FefutinFinance";
import { FefutinTopScorers } from "./components/FefutinTopScorers";
import { FefutinSheetArchive } from "./components/FefutinSheetArchive";
import { FefutinRefereeJornadaSheets } from "./components/FefutinRefereeJornadaSheets";
import { FefutinMatchSheet } from "./components/FefutinMatchSheet";
import { FefutinTurnCompetition } from "./components/FefutinTurnCompetition";
import { supabase, setFefutinOperatorSession } from "./supabaseClient";
import { obtenerJornadasDeArbitro, normalizarJornadasDeTurno } from "./utils/refereeJornadas";

const FEFUTIN_DAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo", "entre semana", "fin de semana"];

// La categoría se guarda dentro de "game" al crear el torneo (ej.: "Fútbol · 2012").
// También leemos las columnas específicas si existen en torneos anteriores/nuevos.
const getTournamentCategory = (tournament) => {
  const explicitCategory = String(
    tournament?.category_detail || tournament?.category_type || ""
  ).trim();
  if (explicitCategory) return explicitCategory;

  const game = String(tournament?.game || "");
  const separatorIndex = game.lastIndexOf(" · ");
  if (separatorIndex >= 0) {
    const categoryFromGame = game.slice(separatorIndex + 3).trim();
    if (categoryFromGame) return categoryFromGame;
  }

  return "Sin categoría";
};

const getFefutinMatchDate = (round) => {
  const date = new Date(2026, 10, 21, 12, 0, 0);
  date.setDate(date.getDate() + (Math.max(1, Number(round) || 1) - 1) * 7);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const adminTournamentButtonStyle = {
  width: "auto",
  maxWidth: "fit-content",
  padding: "0.45rem 0.75rem",
  fontSize: "0.68rem",
  lineHeight: 1.2,
  borderWidth: "2px",
  borderBottomWidth: "3px",
  borderRadius: "8px",
  boxShadow: "0 3px 0 #422200, 0 5px 10px rgba(255,156,0,0.2)",
};


class RefereePreJornadaErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error("Error en Pre-jornada:", error);
  }

  render() {
    if (this.state.error) {
      return (
        <main style={{ background:"#171c27", color:"#fff", border:"2px solid #ff0000", borderRadius:"12px", padding:"1rem", margin:"1rem auto", maxWidth:"900px" }}>
          <h2 style={{ color:"#fff" }}>ERROR EN PRE-JORNADA</h2>
          <p>La pantalla detectó un error y evitó quedar completamente negra.</p>
          <pre style={{ whiteSpace:"pre-wrap", overflowWrap:"anywhere", background:"#fff", color:"#171c27", padding:"1rem", borderRadius:"8px" }}>{String(this.state.error?.message || this.state.error)}</pre>
          <button type="button" onClick={this.props.onBack} style={{ background:"#fff", color:"#171c27", border:"1px solid #ff0000", borderRadius:"8px", padding:".7rem 1rem" }}>← Volver</button>
        </main>
      );
    }
    return this.props.children;
  }
}

function RefereePreJornada({ onBack }) {
  const [turnos, setTurnos] = useState([]);
  const [ramasDisponibles, setRamasDisponibles] = useState([]);
  const [jornadas, setJornadas] = useState([]);
  const [arbitros, setArbitros] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [ramaSeleccionada, setRamaSeleccionada] = useState("");
  const [turnoSeleccionado, setTurnoSeleccionado] = useState("fin de semana");
  const [jornadaKey, setJornadaKey] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [fechaJornada, setFechaJornada] = useState("");

  useEffect(() => {
    let activo = true;
    const cargar = async () => {
      setCargando(true);
      setMensaje("");
      try {
        const [
          { data: turnRows, error: turnError },
          { data: carnetRows, error: carnetError },
          { data: branchRows, error: branchError },
        ] = await Promise.all([
          supabase.rpc("get_fefutin_tournament_turn_ids"),
          supabase.rpc("get_fefutin_referee_carnets"),
          supabase.from("fefutin_branches").select("name").eq("active", true).order("name"),
        ]);
        if (turnError) throw turnError;
        if (carnetError) throw carnetError;
        if (branchError) throw branchError;

        const activeReferees = (carnetRows || []).filter(
          (carnet) => carnet.referee_number && carnet.first_name && carnet.last_name &&
            carnet.locality && carnet.birth_date && carnet.photo_path
        );
        const competitions = await Promise.all(
          (turnRows || []).map(async (turn) => {
            const { data, error } = await supabase.rpc("get_fefutin_turn_competition", {
              p_turn_id: turn.id,
            });
            if (error) {
              console.warn("No se pudo leer el turno FEFUTIN", turn.id, error.message);
              return null;
            }
            return data;
          })
        );
        if (!activo) return;

        const jornadasMap = new Map();
        (competitions || []).filter(Boolean).forEach((competition) => {
          const categories = Array.isArray(competition.categories) ? competition.categories : [];
          categories.forEach((category) => {
            (Array.isArray(category.rounds) ? category.rounds : []).forEach((round) => {
              const turnJourneyId = round.turn_journey_id;
              if (!turnJourneyId) return;
              const key = String(turnJourneyId);
              if (!jornadasMap.has(key)) {
                jornadasMap.set(key, {
                  key,
                  turn_journey_id: turnJourneyId,
                  turn_id: competition.turn_id,
                  tournament_id: competition.tournament_id,
                  torneo: competition.tournament_title || "Torneo FEFUTIN",
                  rama: competition.branch_name || "Rama sin identificar",
                  turno: competition.turno || "Día sin identificar",
                  journey_number: round.round_number ?? null,
                  scheduled_date: round.scheduled_date || null,
                  partidos: [],
                  categoriasSet: new Set(),
                });
              }
              const journey = jornadasMap.get(key);
              if (!journey.scheduled_date && round.scheduled_date) {
                journey.scheduled_date = round.scheduled_date;
              }
              if (journey.journey_number == null && round.round_number != null) {
                journey.journey_number = round.round_number;
              }
              (Array.isArray(round.matches) ? round.matches : []).forEach((match) => {
                if (!match?.id || !match.team1 || !match.team2) return;
                if (journey.partidos.some((item) => String(item.id) === String(match.id))) return;
                journey.partidos.push({
                  ...match,
                  categoria: match.category || match.categoria || category.name || "Sin categoría",
                });
                journey.categoriasSet.add(
                  match.category || match.categoria || category.name || "Sin categoría"
                );
              });
            });
          });
        });

        const normalizedJourneys = [...jornadasMap.values()]
          .filter((journey) => journey.partidos.length > 0)
          .map((journey) => ({
            ...journey,
            categorias: [...journey.categoriasSet].sort((a, b) =>
              a.localeCompare(b, "es", { numeric: true })
            ),
          }))
          .sort((a, b) =>
            String(a.scheduled_date || "").localeCompare(String(b.scheduled_date || "")) ||
            Number(a.journey_number || 0) - Number(b.journey_number || 0)
          );

        const availableBranches = [...new Set((branchRows || []).map((branch) => String(branch.name || "").trim()).filter(Boolean))];
        const branchesWithJourneys = [...new Set(normalizedJourneys.map((journey) => journey.rama).filter(Boolean))];
        setTurnos(competitions.filter(Boolean));
        setRamasDisponibles(availableBranches);
        setJornadas(normalizedJourneys);
        setArbitros(activeReferees);
        // Abrir inicialmente la rama que ya tiene jornadas publicadas.
        // Evita aterrizar en una rama configurada sin fixture cuando existe
        // una competencia normalizada lista para preparar.
        setRamaSeleccionada((current) => current && availableBranches.includes(current)
          ? current
          : branchesWithJourneys[0] || "");
      } catch (error) {
        if (!activo) return;
        setMensaje("No se pudieron cargar las jornadas y árbitros: " + String(error?.message || error));
      } finally {
        if (activo) setCargando(false);
      }
    };
    cargar();
    return () => { activo = false; };
  }, []);

  const ramas = ramasDisponibles;
  const torneosFiltrados = turnos.filter((turn) =>
    turn.branch_name === ramaSeleccionada && turn.turno === turnoSeleccionado
  );
  const jornadasFiltradas = jornadas.filter((journey) =>
    journey.rama === ramaSeleccionada && journey.turno === turnoSeleccionado
  );
  const jornada = jornadasFiltradas.find((item) => item.key === jornadaKey) || null;

  useEffect(() => {
    setFechaJornada(jornada?.scheduled_date || "");
  }, [jornada?.key, jornada?.scheduled_date]);

  const obtenerEstadoDesignacion = (item) => {
    const ids = [...new Set(item.partidos.map((match) => String(match.referee_id || "").trim()))];
    if (ids.length === 1 && ids[0]) {
      return {
        refereeId: ids[0],
        referee: arbitros.find((profile) => String(profile.id) === ids[0]) || null,
        parcial: false,
      };
    }
    return { refereeId: "", referee: null, parcial: ids.some(Boolean) };
  };

  const designarJornada = async (refereeId) => {
    if (!jornada || guardando) return;
    setGuardando(true);
    setMensaje("");
    try {
      const { data, error } = await supabase.rpc("assign_fefutin_referee_to_turn_journey", {
        p_turn_journey_id: jornada.turn_journey_id,
        p_referee_id: refereeId,
      });
      if (error) throw error;

      setJornadas((current) => current.map((item) =>
        item.key === jornada.key
          ? {
              ...item,
              partidos: item.partidos.map((match) => ({ ...match, referee_id: refereeId })),
            }
          : item
      ));
      const referee = arbitros.find((profile) => profile.id === refereeId);
      setMensaje(
        "Árbitro " + (referee?.username || "asignado") +
        " designado para toda la jornada: " + Number(data || jornada.partidos.length) +
        " partido(s) en " + jornada.categorias.length + " categoría(s)."
      );
    } catch (error) {
      setMensaje("No se pudo completar la designación de la jornada: " + String(error?.message || error));
    } finally {
      setGuardando(false);
    }
  };

  const guardarFechaJornada = async () => {
    if (!jornada || guardando || !fechaJornada) return;
    setGuardando(true);
    setMensaje("");
    try {
      const { data, error } = await supabase.rpc("set_fefutin_turn_journey_date", {
        p_turn_journey_id: jornada.turn_journey_id,
        p_scheduled_date: fechaJornada,
      });
      if (error) throw error;

      setJornadas((current) => current.map((item) =>
        item.key === jornada.key
          ? {
              ...item,
              scheduled_date: fechaJornada,
              partidos: item.partidos.map((match) => ({
                ...match,
                scheduled_date: fechaJornada,
                match_date: fechaJornada,
              })),
            }
          : item
      ));
      setMensaje(
        "Fecha de competencia guardada para toda la jornada: " +
        Number(data || jornada.partidos.length) + " partido(s) en " +
        jornada.categorias.length + " categoría(s)."
      );
    } catch (error) {
      setMensaje("No se pudo guardar la fecha de competencia: " + String(error?.message || error));
    } finally {
      setGuardando(false);
    }
  };

  const estilo = {
    background: "#171c27",
    color: "#fff",
    border: "1px solid #ff0000",
    borderRadius: "12px",
    padding: "1rem",
    width: "100%",
    boxSizing: "border-box",
  };
  const selector = {
    background: "#fff",
    color: "#171c27",
    border: "1px solid #ff0000",
    borderRadius: "9px",
    padding: ".7rem",
    width: "100%",
    marginTop: ".5rem",
  };

  if (cargando) {
    return <section style={{ ...estilo, textAlign: "center" }}>
      <h2>PRE-JORNADA</h2>
      <p>Cargando jornadas normalizadas y árbitros…</p>
    </section>;
  }

  return <main style={{ maxWidth: "1000px", margin: "0 auto", paddingBottom: "2rem", color: "#fff" }}>
    <section style={{ ...estilo, marginBottom: "1rem" }}>
      <h2 style={{ textAlign: "center", marginTop: 0 }}>PRE-JORNADA · DESIGNACIONES</h2>
      <label style={{ display: "block", marginTop: ".8rem" }}>1. Rama
        <select value={ramaSeleccionada} onChange={(event) => {
          setRamaSeleccionada(event.target.value);
          setJornadaKey("");
          setMensaje("");
        }} style={selector}>
          <option value="">Elegí la rama</option>
          {ramas.map((rama) => <option key={rama} value={rama}>{rama}</option>)}
        </select>
      </label>
      {ramaSeleccionada && <label style={{ display: "block", marginTop: ".8rem" }}>2. Día
        <select value={turnoSeleccionado} onChange={(event) => {
          setTurnoSeleccionado(event.target.value);
          setJornadaKey("");
          setMensaje("");
        }} style={selector}>
          {FEFUTIN_DAYS.map((dia) => <option key={dia} value={dia}>{dia.charAt(0).toLocaleUpperCase("es") + dia.slice(1)}</option>)}
        </select>
      </label>}
    </section>

    {ramaSeleccionada && <>
      <h3 style={{ margin: ".5rem 0 1rem", textAlign: "center" }}>
        {ramaSeleccionada} · {turnoSeleccionado} · Todas las categorías
      </h3>
      {!jornada && torneosFiltrados.length > 0 && (
        <section style={{ marginBottom: "1rem" }}>
          <h4 style={{ margin: "0 0 .65rem", textAlign: "center", color: "#ff0000" }}>TORNEOS CONFIGURADOS</h4>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: ".8rem" }}>
            {torneosFiltrados.map((turn) => {
              const categories = Array.isArray(turn.categories) ? turn.categories : [];
              const matchCount = categories.reduce((total, category) =>
                total + (Array.isArray(category.rounds) ? category.rounds.reduce((roundTotal, round) =>
                  roundTotal + (Array.isArray(round.matches) ? round.matches.length : 0), 0) : 0), 0);
              const roundCount = new Set(categories.flatMap((category) =>
                (Array.isArray(category.rounds) ? category.rounds : [])
                  .map((round) => round.turn_journey_id).filter(Boolean))).size;
              const categoryDetails = categories.map((category) => {
                const clubs = (Array.isArray(category.clubs) ? category.clubs : [])
                  .map((club) => club.club_name).filter(Boolean);
                return category.name + (clubs.length ? ": " + clubs.join(", ") : ": sin clubes aprobados");
              }).join(" | ");
              return (
                <article key={turn.turn_id} style={{ ...estilo, textAlign: "left" }}>
                  <strong style={{ display: "block", fontSize: ".98rem" }}>{turn.tournament_title || "Torneo FEFUTIN"}</strong>
                  <span style={{ display: "block", color: "#d1d5db", fontSize: ".8rem", marginTop: ".35rem" }}>
                    {categories.length} categoría(s) · {turn.turn_status || "Sin estado"}
                  </span>
                  <p style={{ color: "#fff", fontSize: ".82rem", lineHeight: 1.5, margin: ".55rem 0" }}>
                    {categories.length ? categoryDetails : "Todavía no hay categorías cargadas para este día."}
                  </p>
                  <span style={{ display: "block", color: "#d1d5db", fontSize: ".78rem" }}>
                    {roundCount} jornada(s) · {matchCount} partido(s)
                  </span>
                </article>
              );
            })}
          </div>
        </section>
      )}
      {!jornadasFiltradas.length ? (
        <p style={{ ...estilo, textAlign: "center" }}>
          {torneosFiltrados.length
            ? "El torneo está configurado, pero todavía no tiene jornadas con partidos para designar."
            : "No hay un torneo configurado para esta rama y día."}
        </p>
      ) : !jornada ? (
        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: ".8rem" }}>
          {jornadasFiltradas.map((item) => {
            const assignment = obtenerEstadoDesignacion(item);
            const dateLabel = item.scheduled_date
              ? new Date(item.scheduled_date + "T12:00:00").toLocaleDateString("es-AR")
              : "Fecha pendiente";
            return <button key={item.key} type="button" onClick={() => {
              setJornadaKey(item.key);
              setMensaje("");
            }} style={{ ...estilo, textAlign: "center", cursor: "pointer" }}>
              <span style={{ display: "block", color: "#ff0000", fontWeight: 800, marginBottom: ".4rem" }}>
                JORNADA {item.journey_number ?? "—"} · {dateLabel}
              </span>
              <strong style={{ display: "block", fontSize: ".95rem" }}>{item.torneo}</strong>
              <span style={{ display: "block", fontSize: ".8rem", color: "#d1d5db", marginTop: ".45rem" }}>
                {item.categorias.join(" · ")}
              </span>
              <span style={{ display: "block", fontSize: ".82rem", color: "#d1d5db", marginTop: ".55rem" }}>
                {item.partidos.length} partido(s) · Árbitro: {assignment.referee?.username || (assignment.parcial ? "Designación parcial" : "Sin designar")}
              </span>
              <span style={{ display: "block", fontWeight: 800, marginTop: ".65rem", color: "#fff" }}>
                {assignment.refereeId ? "🔒 Jornada designada" : "Designar jornada completa →"}
              </span>
            </button>;
          })}
        </section>
      ) : (
        <section style={{ display: "grid", gap: ".85rem" }}>
          <button type="button" onClick={() => {
            setJornadaKey("");
            setMensaje("");
          }} style={{ justifySelf: "start", background: "transparent", color: "#fff", border: "1px solid #ff0000", borderRadius: "8px", padding: ".55rem .8rem" }}>
            ← Volver a las jornadas
          </button>
          <section style={{ ...estilo, textAlign: "center" }}>
            <div style={{ fontSize: ".8rem", color: "#ff0000", fontWeight: 800, marginBottom: ".5rem" }}>
              {ramaSeleccionada} · {turnoSeleccionado} · {jornada.categorias.join(" · ")}
            </div>
            <h3 style={{ margin: ".2rem 0 .5rem" }}>
              JORNADA {jornada.journey_number ?? "—"}
            </h3>
            <p style={{ color: "#d1d5db", marginTop: 0 }}>
              {jornada.scheduled_date
                ? new Date(jornada.scheduled_date + "T12:00:00").toLocaleDateString("es-AR")
                : "Fecha pendiente"} · {jornada.partidos.length} partidos
            </p>
            <div style={{ margin: "1rem auto 1.2rem", maxWidth: "360px", textAlign: "left" }}>
              <label style={{ display: "block", fontWeight: 800 }}>
                FECHA DE COMPETENCIA
                <input
                  type="date"
                  value={fechaJornada}
                  disabled={guardando}
                  onChange={(event) => setFechaJornada(event.target.value)}
                  style={{ ...selector, minHeight: "44px", maxWidth: "100%", boxSizing: "border-box" }}
                />
              </label>
              <button
                type="button"
                disabled={guardando || !fechaJornada || fechaJornada === jornada.scheduled_date}
                onClick={guardarFechaJornada}
                style={{
                  marginTop: ".55rem",
                  width: "100%",
                  minHeight: "42px",
                  border: 0,
                  borderRadius: "9px",
                  background: "#ff0000",
                  color: "#fff",
                  fontWeight: 800,
                  opacity: guardando || !fechaJornada || fechaJornada === jornada.scheduled_date ? .55 : 1,
                  cursor: guardando || !fechaJornada || fechaJornada === jornada.scheduled_date ? "not-allowed" : "pointer",
                }}
              >
                {guardando ? "GUARDANDO…" : "GUARDAR FECHA"}
              </button>
              <small style={{ display: "block", color: "#d1d5db", marginTop: ".45rem" }}>
                La fecha se aplica a todos los partidos y categorías de esta jornada, sin cambiar el día configurado del torneo ni su número.
              </small>
            </div>
            <h4 style={{ margin: "0 0 .5rem" }}>DESIGNAR ÁRBITRO PARA TODA LA JORNADA</h4>
            {(() => {
              const assignment = obtenerEstadoDesignacion(jornada);
              return <>
                <p style={{ fontSize: ".85rem", color: "#d1d5db" }}>
                  {assignment.referee
                    ? "Árbitro actualmente designado: " + (assignment.referee.first_name || "") + " " + (assignment.referee.last_name || assignment.referee.username) + ". Podés cambiarlo mientras los partidos no estén cerrados."
                    : assignment.parcial
                      ? "La jornada tiene asignaciones incompletas. Elegí un árbitro para unificar todos los partidos."
                      : "Elegí entre todos los árbitros habilitados. La asignación se aplicará a todos los partidos de esta jornada."}
                </p>
                {arbitros.length ? (
                  <select
                    value={assignment.refereeId}
                    disabled={guardando}
                    onChange={(event) => {
                      if (event.target.value) designarJornada(event.target.value);
                    }}
                    style={{ ...selector, marginTop: ".35rem", minHeight: "44px", opacity: guardando ? .65 : 1 }}
                  >
                    <option value="">Seleccionar árbitro…</option>
                    {arbitros.map((referee) => {
                      const ultimaJornada = jornadas
                        .filter((item) => item.key !== jornada.key && item.partidos.some(
                          (match) => String(match.referee_id || "") === String(referee.id)
                        ))
                        .sort((a, b) => String(b.scheduled_date || "").localeCompare(String(a.scheduled_date || "")))[0];
                      const nombre = [referee.first_name, referee.last_name].filter(Boolean).join(" ") || referee.username;
                      const ultimaFecha = ultimaJornada?.scheduled_date
                        ? new Date(ultimaJornada.scheduled_date + "T12:00:00").toLocaleDateString("es-AR")
                        : "";
                      const ultima = ultimaJornada
                        ? "Jornada " + (ultimaJornada.journey_number ?? "—") + (ultimaFecha ? " · " + ultimaFecha : "")
                        : "Sin jornadas dirigidas";
                      return (
                        <option key={referee.id} value={referee.id}>
                          {nombre} | {referee.locality || "Localidad no informada"} | {ultima}
                        </option>
                      );
                    })}
                  </select>
                ) : <p>No hay árbitros aprobados, activos y con carnet completo para designar.</p>}
              </>;
            })()}
            <div style={{ marginTop: "1rem", textAlign: "left" }}>
              <strong>Partidos incluidos:</strong>
              <ul style={{ paddingLeft: "1.2rem", color: "#d1d5db" }}>
                {jornada.partidos.map((match) => (
                  <li key={match.id}>
                    {match.categoria}: {match.team1} vs. {match.team2}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </section>
      )}
    </>}
    {mensaje && <p role="status" style={{ color: "#fff", background: "#ff0000", padding: ".75rem", borderRadius: "8px", marginTop: "1rem" }}>{mensaje}</p>}
    <button type="button" className="tc-form-back" onClick={onBack} style={{ marginTop: "1.2rem" }}>← Volver</button>
  </main>;
}

function RefereeStats({ onBack, canManageAccess = false, onDeactivateReferee }) {
  const [perfiles, setPerfiles] = useState([]);
  const [carnets, setCarnets] = useState([]);
  const [fotosCarnets, setFotosCarnets] = useState({});
  const [torneos, setTorneos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [arbitroSeleccionado, setArbitroSeleccionado] = useState(null);
  const [arbitroDesignacionAbierto, setArbitroDesignacionAbierto] = useState(null);
  const [arbitroParaDesignar, setArbitroParaDesignar] = useState(null);
  const [mesCalendario, setMesCalendario] = useState(() => {
    const hoy = new Date();
    return new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  });
  const [diaCalendarioSeleccionado, setDiaCalendarioSeleccionado] = useState(null);
  const [partidoParaDesignar, setPartidoParaDesignar] = useState("");
  const [guardandoDesignacion, setGuardandoDesignacion] = useState(false);
  const [mensajeDesignacion, setMensajeDesignacion] = useState("");

  const cargarEstadisticas = async () => {
    setLoading(true);
    setError("");
    const [
      { data: perfilesData, error: perfilesError },
      { data: torneosData, error: torneosError },
      { data: carnetsData, error: carnetsError },
    ] = await Promise.all([
      supabase.from("profiles")
        .select("id, username, role, approval_status, deactivated_at")
        .order("username", { ascending: true }),
      supabase.from("tournaments").select("*"),
      supabase.rpc("get_fefutin_referee_carnets"),
    ]);

    if (perfilesError || torneosError) {
      console.error("Error al cargar estadísticas arbitrales:", { perfilesError, torneosError });
      setError(perfilesError
        ? "No se pudo cargar la lista de árbitros. Revisá los permisos de lectura de profiles en Supabase."
        : "No se pudieron cargar los torneos para calcular las estadísticas.");
      setLoading(false);
      return;
    }

    if (carnetsError) {
      console.warn("No se pudieron cargar los nombres de los carnets; se usará el nombre del perfil:", carnetsError);
    }
    setPerfiles(perfilesData || []);
    setCarnets(carnetsData || []);
    setTorneos(torneosData || []);
    setLoading(false);
  };

  useEffect(() => {
    cargarEstadisticas();
  }, []);

  useEffect(() => {
    let activo = true;
    const cargarFotosCarnets = async () => {
      const rutas = (carnets || []).filter((carnet) => carnet?.id && carnet?.photo_path);
      const entradas = await Promise.all(rutas.map(async (carnet) => {
        const { data, error } = await supabase.storage
          .from("fefutin-carnets")
          .createSignedUrl(carnet.photo_path, 300);
        return [carnet.id, error ? "" : data?.signedUrl || ""];
      }));
      if (activo) setFotosCarnets(Object.fromEntries(entradas));
    };
    cargarFotosCarnets();
    return () => { activo = false; };
  }, [carnets]);

  const estadisticasPorId = {};
  const registrarPartido = (match, tournament) => {
    const refereeId = match?.referee_id;
    const scoreLocal = Number(match?.score1);
    const scoreVisitante = Number(match?.score2);
    const team1 = String(match?.team1 || "").trim();
    const team2 = String(match?.team2 || "").trim();

    if (!refereeId ||
        match?.score1 === null || match?.score1 === undefined ||
        match?.score2 === null || match?.score2 === undefined ||
        !Number.isFinite(scoreLocal) || !Number.isFinite(scoreVisitante) ||
        !team1 || !team2 ||
        team1.toLocaleLowerCase("es") === "pasaje directo" ||
        team2.toLocaleLowerCase("es") === "pasaje directo") return;

    if (!estadisticasPorId[refereeId]) {
      const perfil = perfiles.find((item) => item.id === refereeId);
      const carnet = carnets.find((item) => item.id === refereeId);
      estadisticasPorId[refereeId] = {
        id: refereeId,
        nombre: [carnet?.first_name, carnet?.last_name].filter(Boolean).join(" ") || perfil?.username || carnet?.username || "Árbitro",
        partidos: 0,
        victoriasLocales: 0,
        victoriasVisitantes: 0,
        empates: 0,
        golesLocal: 0,
        golesVisitante: 0,
        golesTotales: 0,
        porRama: {},
      };
    }

    const stats = estadisticasPorId[refereeId];
    const rama = String(tournament?.game || "").split(" · ")[1] || "Sin rama";
    stats.partidos += 1;
    if (scoreLocal > scoreVisitante) stats.victoriasLocales += 1;
    else if (scoreVisitante > scoreLocal) stats.victoriasVisitantes += 1;
    else stats.empates += 1;
    stats.golesLocal += scoreLocal;
    stats.golesVisitante += scoreVisitante;
    stats.golesTotales += scoreLocal + scoreVisitante;
    stats.porRama[rama] = (stats.porRama[rama] || 0) + 1;
  };

  torneos.forEach((tournament) => {
    (Array.isArray(tournament.groups) ? tournament.groups : []).forEach((group) => {
      (Array.isArray(group?.matches) ? group.matches : []).forEach((match) => registrarPartido(match, tournament));
    });
    (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).forEach((round) => {
      (Array.isArray(round) ? round : []).forEach((match) => registrarPartido(match, tournament));
    });
  });

  perfiles
    .filter((perfil) => perfil.role === "arbitro" && perfil.approval_status === "aprobado" && !perfil.deactivated_at)
    .forEach((perfil) => {
      if (!estadisticasPorId[perfil.id]) {
        const carnet = carnets.find((item) => item.id === perfil.id);
        estadisticasPorId[perfil.id] = {
          id: perfil.id,
          nombre: [carnet?.first_name, carnet?.last_name].filter(Boolean).join(" ") || perfil.username || carnet?.username || "Árbitro",
          partidos: 0,
          victoriasLocales: 0,
          victoriasVisitantes: 0,
          empates: 0,
          golesLocal: 0,
          golesVisitante: 0,
          golesTotales: 0,
          porRama: {},
        };
      }
    });

  const estadisticas = Object.values(estadisticasPorId)
    .sort((a, b) => b.partidos - a.partidos || a.nombre.localeCompare(b.nombre, "es"));
  const arbitroActual = estadisticas.find((item) => item.id === arbitroSeleccionado);

  const [detalleTarjetaArbitro, setDetalleTarjetaArbitro] = useState(null);
  const imprimirPlanillaJornada = (jornada) => {
    const ventana = window.open("", "_blank", "width=900,height=700");
    if (!ventana) {
      setError("El navegador bloqueó la ventana de impresión. Permití las ventanas emergentes para imprimir la planilla.");
      return;
    }
    const escaparHtml = (valor) => String(valor == null ? "" : valor).replace(/[&<>"']/g, (caracter) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    })[caracter]);
    const filas = jornada.detallesPartidos.map((partido) =>
      "<tr><td>" + escaparHtml(partido.categoria) + "</td><td>" +
      escaparHtml(partido.team1 + " " + (partido.resultadoCargado ? partido.score1 + " - " + partido.score2 : "— - —") + " " + partido.team2) +
      "</td><td class=\"points\">" + (partido.resultadoCargado ? partido.puntosTeam1 : "—") +
      "</td><td class=\"points\">" + (partido.resultadoCargado ? partido.puntosTeam2 : "—") + "</td></tr>"
    ).join("");
    const documento = "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>Planilla de jornada FEFUTIN</title>" +
      "<style>@page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#171c27;margin:0}" +
      ".top{border-bottom:4px solid #ff0000;padding-bottom:12px;margin-bottom:18px}.brand{color:#ff0000;font-size:13px;font-weight:900;letter-spacing:3px}" +
      "h1{font-size:23px;margin:8px 0 4px}.meta{font-size:12px;color:#555}.match{font-size:17px;font-weight:800;margin:18px 0 6px}" +
      "table{width:100%;border-collapse:collapse;margin-top:18px;font-size:12px}th{background:#171c27;color:#fff;text-align:left;padding:10px 8px}" +
      "td{padding:10px 8px;border-bottom:1px solid #d7dbe1}td.points,th.points{text-align:center;font-weight:800;width:12%}" +
      ".totals{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:18px}.total{border:1px solid #ff0000;border-radius:8px;padding:12px}" +
      ".total span{display:block;color:#555;font-size:11px;text-transform:uppercase}.total strong{display:block;font-size:22px;margin-top:4px}" +
      ".foot{margin-top:24px;padding-top:10px;border-top:1px solid #ddd;color:#777;font-size:10px}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>" +
      "<header class=\"top\"><div class=\"brand\">FEFUTIN</div><h1>PLANILLA OFICIAL DE JORNADA</h1>" +
      "<div class=\"meta\">" + escaparHtml(jornada.torneo) + " · Rama " + escaparHtml(jornada.rama) + " · " + escaparHtml(jornada.etapa) + "</div>" +
      "<div class=\"match\">" + escaparHtml(jornada.team1) + " vs. " + escaparHtml(jornada.team2) + "</div></header>" +
      "<table><thead><tr><th>Categoría</th><th>Resultado</th><th class=\"points\">" + escaparHtml(jornada.team1) + "</th><th class=\"points\">" + escaparHtml(jornada.team2) + "</th></tr></thead><tbody>" + filas + "</tbody></table>" +
      "<div class=\"totals\"><div class=\"total\"><span>Total " + escaparHtml(jornada.team1) + "</span><strong>" + jornada.puntosTeam1 + " puntos</strong></div>" +
      "<div class=\"total\"><span>Total " + escaparHtml(jornada.team2) + "</span><strong>" + jornada.puntosTeam2 + " puntos</strong></div></div>" +
      "<div class=\"foot\">Puntuación institucional por partido: ganado 3 puntos · empatado 2 puntos · perdido 1 punto. El árbitro no recibe puntos.</div></body></html>";
    ventana.document.open();
    ventana.document.write(documento);
    ventana.document.close();
    window.setTimeout(() => { ventana.focus(); ventana.print(); }, 300);
  };

  const imprimirPlanillaGenericaJornada = (jornada) => {
    const ventana = window.open("", "_blank", "width=900,height=700");
    if (!ventana) {
      setError("El navegador bloqueó la ventana de impresión. Permití las ventanas emergentes para imprimir la planilla.");
      return;
    }
    const escaparHtml = (valor) => String(valor == null ? "" : valor).replace(/[&<>"']/g, (caracter) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    })[caracter]);
    const filas = jornada.detallesPartidos.map((partido) =>
      "<tr><td>" + escaparHtml(partido.categoria) + "</td><td>" + escaparHtml(partido.team1) +
      " <span class=\"blank\"></span> - <span class=\"blank\"></span> " + escaparHtml(partido.team2) +
      "</td><td class=\"write\"></td></tr>"
    ).join("");
    const nombreArbitro = arbitroActual?.nombre || "________________________________";
    const carnetArbitro = carnets.find((item) => item.id === arbitroSeleccionado);
    const matricula = carnetArbitro?.referee_number || "________________";
    const documento = "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>Planilla en blanco de jornada FEFUTIN</title>" +
      "<style>@page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#171c27;margin:0}" +
      ".top{border-bottom:4px solid #ff0000;padding-bottom:12px;margin-bottom:16px}.brand{color:#ff0000;font-size:13px;font-weight:900;letter-spacing:3px}" +
      "h1{font-size:22px;margin:8px 0 5px}.meta{font-size:11px;color:#555;line-height:1.6}.match{font-size:17px;font-weight:900;margin-top:12px}" +
      "table{width:100%;border-collapse:collapse;margin-top:16px;font-size:11px}th{background:#171c27;color:#fff;text-align:left;padding:9px 7px}" +
      "td{height:42px;padding:8px 7px;border-bottom:1px solid #cfd3da}.write{width:18%;border-left:1px solid #d7dbe1}" +
      ".blank{display:inline-block;width:24px;height:20px;border-bottom:1px solid #171c27;vertical-align:middle}.ref{margin-top:12px;font-size:11px}" +
      ".signatures{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-top:42px;page-break-inside:avoid}.signature{padding-top:9px;border-top:1px solid #171c27;text-align:center;font-size:11px;line-height:1.8}" +
      ".signature strong{display:block;font-size:12px}.note{margin-top:22px;font-size:9px;color:#666;border-top:1px solid #ddd;padding-top:8px}" +
      "@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>" +
      "<header class=\"top\"><div class=\"brand\">FEFUTIN</div><h1>PLANILLA DE JORNADA · PARA COMPLETAR</h1>" +
      "<div class=\"meta\">" + escaparHtml(jornada.torneo) + " · Rama " + escaparHtml(jornada.rama) + "<br>" + escaparHtml(jornada.etapa) + "</div>" +
      "<div class=\"match\">" + escaparHtml(jornada.team1) + " vs. " + escaparHtml(jornada.team2) + "</div>" +
      "<div class=\"meta\" style=\"margin-top:8px\"><strong>CATEGORÍAS INCLUIDAS:</strong> " + escaparHtml(jornada.categorias.join(" · ")) + "</div>" +
      "<div class=\"ref\">Árbitro: " + escaparHtml(nombreArbitro) + " · Matrícula: " + escaparHtml(matricula) + "</div></header>" +
      "<table><thead><tr><th>Categoría</th><th>Resultado (goles)</th><th>Observaciones</th></tr></thead><tbody>" + filas + "</tbody></table>" +
      "<section class=\"signatures\"><div class=\"signature\"><strong>REFERENTE LOCAL</strong>" + escaparHtml(jornada.team1) +
      "<br>Nombre y apellido: __________________________<br>Firma: __________________________</div>" +
      "<div class=\"signature\"><strong>REFERENTE VISITANTE</strong>" + escaparHtml(jornada.team2) +
      "<br>Nombre y apellido: __________________________<br>Firma: __________________________</div></section>" +
      "<div class=\"note\">Planilla genérica para completar durante la jornada. Los resultados y las firmas deben verificarse al cierre de cada encuentro.</div></body></html>";
    ventana.document.open();
    ventana.document.write(documento);
    ventana.document.close();
    window.setTimeout(() => { ventana.focus(); ventana.print(); }, 300);
  };
  const obtenerPartidosDeArbitro = (refereeId) => torneos.flatMap((tournament) => {
    const grupos = (Array.isArray(tournament.groups) ? tournament.groups : []).flatMap((group, groupIndex) =>
      (Array.isArray(group?.matches) ? group.matches : []).filter((match) =>
        match?.referee_id === refereeId &&
        match?.score1 !== null && match?.score1 !== undefined &&
        match?.score2 !== null && match?.score2 !== undefined &&
        Number.isFinite(Number(match.score1)) && Number.isFinite(Number(match.score2)) &&
        String(match.team1 || "").trim() && String(match.team2 || "").trim() &&
        String(match.team1).trim().toLocaleLowerCase("es") !== "pasaje directo" &&
        String(match.team2).trim().toLocaleLowerCase("es") !== "pasaje directo"
      ).map((match, matchIndex) => ({
        ...match,
        torneo: tournament.title || "Torneo sin nombre",
        rama: String(tournament.game || "").split(" · ")[1] || "Sin rama",
        categoria: getTournamentCategory(tournament),
        instancia: group?.name || `Grupo ${groupIndex + 1}`,
        fechaOrden: match.result_loaded_at ? new Date(match.result_loaded_at).getTime() : 0,
        clave: `${tournament.id}-grupo-${groupIndex}-partido-${matchIndex}`,
      }))
    );
    const playoffs = (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).flatMap((round, roundIndex) =>
      (Array.isArray(round) ? round : []).filter((match) =>
        match?.referee_id === refereeId &&
        match?.score1 !== null && match?.score1 !== undefined &&
        match?.score2 !== null && match?.score2 !== undefined &&
        Number.isFinite(Number(match.score1)) && Number.isFinite(Number(match.score2)) &&
        String(match.team1 || "").trim() && String(match.team2 || "").trim() &&
        String(match.team1).trim().toLocaleLowerCase("es") !== "pasaje directo" &&
        String(match.team2).trim().toLocaleLowerCase("es") !== "pasaje directo"
      ).map((match, matchIndex) => ({
        ...match,
        torneo: tournament.title || "Torneo sin nombre",
        rama: String(tournament.game || "").split(" · ")[1] || "Sin rama",
        categoria: getTournamentCategory(tournament),
        instancia: `Eliminatorias · Ronda ${roundIndex + 1}`,
        fechaOrden: match.result_loaded_at ? new Date(match.result_loaded_at).getTime() : 0,
        clave: `${tournament.id}-playoff-${roundIndex}-partido-${matchIndex}`,
      }))
    );
    return [...grupos, ...playoffs];
  }).sort((a, b) => b.fechaOrden - a.fechaOrden);

  const obtenerDiaCalendarioDePartido = (fecha) => {
    if (!fecha) return null;
    const instante = new Date(fecha);
    if (Number.isNaN(instante.getTime())) return null;
    const partes = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(instante);
    const valores = Object.fromEntries(partes.map((parte) => [parte.type, parte.value]));
    return `${valores.year}-${valores.month}-${valores.day}`;
  };

  const partidosDisponibles = torneos.flatMap((tournament) => {
    const partidosGrupo = (Array.isArray(tournament.groups) ? tournament.groups : []).flatMap((group, groupIndex) =>
      (Array.isArray(group?.matches) ? group.matches : []).map((match, matchIndex) => ({
        tournamentId: tournament.id,
        tournamentTitle: tournament.title || "Torneo sin nombre",
        rama: String(tournament.game || "").split(" · ")[1] || "Sin rama",
        instancia: group?.name || `Grupo ${groupIndex + 1}`,
        team1: match?.team1 || "",
        team2: match?.team2 || "",
        refereeId: match?.referee_id || "",
        key: `${tournament.id}::grupo::${groupIndex}::${matchIndex}`,
        phase: "grupo",
        groupIndex,
        matchIndex,
      })).filter((match) => match.team1 && match.team2 &&
        String(match.team1).trim().toLocaleLowerCase("es") !== "pasaje directo" &&
        String(match.team2).trim().toLocaleLowerCase("es") !== "pasaje directo")
    );
    const partidosPlayoff = (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).flatMap((round, roundIndex) =>
      (Array.isArray(round) ? round : []).map((match, matchIndex) => ({
        tournamentId: tournament.id,
        tournamentTitle: tournament.title || "Torneo sin nombre",
        rama: String(tournament.game || "").split(" · ")[1] || "Sin rama",
        instancia: `Eliminatorias · Ronda ${roundIndex + 1}`,
        team1: match?.team1 || "",
        team2: match?.team2 || "",
        refereeId: match?.referee_id || "",
        key: `${tournament.id}::playoff::${roundIndex}::${matchIndex}`,
        phase: "playoff",
        roundIndex,
        matchIndex,
      })).filter((match) => match.team1 && match.team2 &&
        String(match.team1).trim().toLocaleLowerCase("es") !== "pasaje directo" &&
        String(match.team2).trim().toLocaleLowerCase("es") !== "pasaje directo")
    );
    return [...partidosGrupo, ...partidosPlayoff];
  });

  const guardarDesignacion = async () => {
    if (!canManageAccess || !arbitroParaDesignar || !partidoParaDesignar) return;
    const [tournamentId, phase, firstIndex, secondIndex] = partidoParaDesignar.split("::");
    const tournament = torneos.find((item) => String(item.id) === tournamentId);
    if (!tournament) {
      setMensajeDesignacion("No se encontró el torneo seleccionado. Actualizá la ficha e intentá nuevamente.");
      return;
    }
    const groups = Array.isArray(tournament.groups) ? tournament.groups.map((group) => ({
      ...group,
      matches: Array.isArray(group?.matches) ? [...group.matches] : [],
    })) : [];
    const playoffs = Array.isArray(tournament.playoffs) ? tournament.playoffs.map((round) => Array.isArray(round) ? [...round] : []) : [];
    if (phase === "grupo" && groups[Number(firstIndex)]?.matches?.[Number(secondIndex)]) {
      groups[Number(firstIndex)].matches[Number(secondIndex)] = {
        ...groups[Number(firstIndex)].matches[Number(secondIndex)],
        referee_id: arbitroParaDesignar,
      };
    } else if (phase === "playoff" && playoffs[Number(firstIndex)]?.[Number(secondIndex)]) {
      playoffs[Number(firstIndex)][Number(secondIndex)] = {
        ...playoffs[Number(firstIndex)][Number(secondIndex)],
        referee_id: arbitroSeleccionado,
      };
    } else {
      setMensajeDesignacion("No se encontró el partido seleccionado.");
      return;
    }
    setGuardandoDesignacion(true);
    setMensajeDesignacion("");
    const { error: updateError } = await supabase.from("tournaments")
      .update({ groups, playoffs })
      .eq("id", tournament.id);
    setGuardandoDesignacion(false);
    if (updateError) {
      console.error("Error al guardar designación arbitral:", updateError);
      setMensajeDesignacion(updateError.message || "No se pudo guardar la designación.");
      return;
    }
    setTorneos((previous) => previous.map((item) => item.id === tournament.id ? { ...item, groups, playoffs } : item));
    setPartidoParaDesignar("");
    setArbitroDesignacionAbierto(null);
    setArbitroParaDesignar(null);
    setMensajeDesignacion("Designación guardada correctamente.");
  };
  const partidosDirigidos = arbitroSeleccionado
    ? torneos.flatMap((tournament) => {
        const partidosGrupos = (Array.isArray(tournament.groups) ? tournament.groups : []).flatMap((group, groupIndex) =>
          (Array.isArray(group?.matches) ? group.matches : [])
            .filter((match) =>
              match?.referee_id === arbitroSeleccionado &&
              match?.score1 !== null && match?.score1 !== undefined &&
              match?.score2 !== null && match?.score2 !== undefined &&
              Number.isFinite(Number(match.score1)) &&
              Number.isFinite(Number(match.score2)) &&
              String(match.team1 || "").trim() &&
              String(match.team2 || "").trim() &&
              String(match.team1 || "").trim().toLocaleLowerCase("es") !== "pasaje directo" &&
              String(match.team2 || "").trim().toLocaleLowerCase("es") !== "pasaje directo"
            )
            .map((match, matchIndex) => ({
              ...match,
              torneo: tournament.title || "Torneo sin nombre",
              rama: String(tournament.game || "").split(" · ")[1] || "Sin rama",
              instancia: group?.name || `Grupo ${groupIndex + 1}`,
              orden: match.result_loaded_at ? new Date(match.result_loaded_at).getTime() : 0,
              clave: `${tournament.id || tournament.title}-grupo-${groupIndex}-partido-${matchIndex}`,
            }))
        );

        const partidosPlayoffs = (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).flatMap((round, roundIndex) =>
          (Array.isArray(round) ? round : [])
            .filter((match) =>
              match?.referee_id === arbitroSeleccionado &&
              match?.score1 !== null && match?.score1 !== undefined &&
              match?.score2 !== null && match?.score2 !== undefined &&
              Number.isFinite(Number(match.score1)) &&
              Number.isFinite(Number(match.score2)) &&
              String(match.team1 || "").trim() &&
              String(match.team2 || "").trim() &&
              String(match.team1 || "").trim().toLocaleLowerCase("es") !== "pasaje directo" &&
              String(match.team2 || "").trim().toLocaleLowerCase("es") !== "pasaje directo"
            )
            .map((match, matchIndex) => ({
              ...match,
              torneo: tournament.title || "Torneo sin nombre",
              rama: String(tournament.game || "").split(" · ")[1] || "Sin rama",
              instancia: `Eliminatorias · Ronda ${roundIndex + 1}`,
              orden: match.result_loaded_at ? new Date(match.result_loaded_at).getTime() : 0,
              clave: `${tournament.id || tournament.title}-playoff-${roundIndex}-partido-${matchIndex}`,
            }))
        );

        return [...partidosGrupos, ...partidosPlayoffs];
      }).sort((a, b) => b.orden - a.orden)
    : [];

  const actividadCalendario = {};
  const obtenerDiaArgentina = (fecha) => {
    if (!fecha) return null;
    const instante = new Date(fecha);
    if (Number.isNaN(instante.getTime())) return null;
    const partes = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(instante);
    const valores = Object.fromEntries(partes.map((parte) => [parte.type, parte.value]));
    return `${valores.year}-${valores.month}-${valores.day}`;
  };

  if (arbitroSeleccionado) {
    const registrarActividadCalendario = (match) => {
      if (match?.referee_id !== arbitroSeleccionado ||
          match?.score1 === null || match?.score1 === undefined ||
          match?.score2 === null || match?.score2 === undefined) return;
      const dia = obtenerDiaArgentina(match.result_loaded_at);
      if (!dia) return;
      actividadCalendario[dia] = (actividadCalendario[dia] || 0) + 1;
    };

    torneos.forEach((tournament) => {
      (Array.isArray(tournament.groups) ? tournament.groups : []).forEach((group) => {
        (Array.isArray(group?.matches) ? group.matches : []).forEach(registrarActividadCalendario);
      });
      (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).forEach((round) => {
        (Array.isArray(round) ? round : []).forEach(registrarActividadCalendario);
      });
    });
  }

  const anioCalendario = mesCalendario.getFullYear();
  const numeroMesCalendario = mesCalendario.getMonth();
  const cantidadDiasMes = new Date(anioCalendario, numeroMesCalendario + 1, 0).getDate();
  const primerDiaSemana = (new Date(anioCalendario, numeroMesCalendario, 1).getDay() + 6) % 7;
  const claveDiaCalendario = (dia) => `${anioCalendario}-${String(numeroMesCalendario + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  const fechaHoyCalendario = obtenerDiaArgentina(new Date().toISOString());
  const cantidadActividadDiaSeleccionado = diaCalendarioSeleccionado
    ? actividadCalendario[diaCalendarioSeleccionado] || 0
    : 0;

  const tarjetaMetrica = (etiqueta, valor, color = "#fff") => (
    <div style={{ background: "#171c27", border: "1px solid #ff0000", borderRadius: "12px", padding: "0.9rem", textAlign: "center" }}>
      <div style={{ color: "#c7cbd1", fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase" }}>{etiqueta}</div>
      <div style={{ color, fontSize: "1.65rem", fontWeight: 900, marginTop: "0.25rem" }}>{valor}</div>
    </div>
  );

  if (loading || error) {
    return (
      <div className="referee-stat-card" style={{ width: "100%", maxWidth: "1100px", margin: "0 auto", textAlign: "center" }}>
        <h2 className="cr-title">ÁRBITROS · ESTADÍSTICAS</h2>
        <p style={{ color: error ? "#ff0000" : "#d1d5db" }}>{error || "Cargando estadísticas arbitrales..."}</p>
        {error && <button type="button" className="cr-btn-gold" onClick={cargarEstadisticas}>Reintentar</button>}
        <div><button type="button" className="tc-form-back" onClick={onBack} style={{ marginTop: "1rem" }}>← Volver</button></div>
      </div>
    );
  }

  if (arbitroActual) {
    return (
      <div style={{ width: "100%", maxWidth: "1100px", margin: "0 auto", paddingBottom: "2rem" }}>
        <section className="referee-stat-card" style={{ marginBottom: "1rem" }}>
          
          <h2 className="cr-title" style={{ marginBottom: "4px" }}>{arbitroActual.nombre}</h2>
          <p style={{ color: "#d1d5db", margin: 0, fontSize: "0.82rem" }}>Ficha individual · Estadísticas arbitrales</p>
        </section>

        <section className="referee-stat-card" style={{ marginBottom: "1rem", padding: "1rem", background: "linear-gradient(145deg, #202633 0%, #11151d 78%)", border: "1px solid #343d4b", borderTop: "3px solid #ff0000", borderRadius: "14px", boxShadow: "0 7px 18px rgba(0,0,0,.24)" }}>
          <button type="button" aria-expanded={detalleTarjetaArbitro === "ficha:individual"} onClick={() => setDetalleTarjetaArbitro(detalleTarjetaArbitro === "ficha:individual" ? null : "ficha:individual")} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.8rem", background: "transparent", border: 0, color: "#fff", padding: 0, cursor: "pointer", textAlign: "left", appearance: "none" }}>
            <span style={{ display: "flex", alignItems: "center", gap: "0.8rem", minWidth: 0 }}>
              
              <span style={{ display: "block", minWidth: 0, flex: 1, background: "#050505", border: "1px solid #343a46", borderRadius: "9px", padding: "0.7rem 0.8rem", textAlign: "center" }}>
                <strong style={{ display: "block", fontSize: "0.88rem", letterSpacing: "0.045em" }}>DATOS INDIVIDUALES</strong>
                <span style={{ display: "block", color: "#b8c0cc", fontSize: "0.72rem", marginTop: "0.28rem", lineHeight: 1.4 }}>{arbitroActual.partidos} partidos · {partidosDirigidos.length} resultados registrados</span>
              </span>
            </span>
            <span aria-hidden="true" style={{ width: "32px", height: "32px", flex: "0 0 32px", display: "grid", placeItems: "center", borderRadius: "50%", background: detalleTarjetaArbitro === "ficha:individual" ? "#ff0000" : "#303947", color: "#fff", fontSize: "1rem", transition: "background .2s" }}>{detalleTarjetaArbitro === "ficha:individual" ? "−" : "+"}</span>
          </button>
          {detalleTarjetaArbitro === "ficha:individual" && <>
          <p style={{ color: "#d1d5db", fontSize: "0.78rem", margin: "0.8rem 0" }}>Estadísticas, calendario de actividad y partidos dirigidos de este árbitro.</p>
          <section className="referee-stat-card" style={{ marginBottom: "1rem" }}>
          <h3 style={{ color: "#fff", marginTop: 0 }}>Resultados dirigidos</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: "0.75rem" }}>
            {tarjetaMetrica("Partidos", arbitroActual.partidos)}
            {tarjetaMetrica("Victorias locales", arbitroActual.victoriasLocales, "#86efac")}
            {tarjetaMetrica("Empates", arbitroActual.empates, "#facc15")}
            {tarjetaMetrica("Victorias visitantes", arbitroActual.victoriasVisitantes, "#93c5fd")}
          </div>
        </section>

        <section className="referee-stat-card" style={{ marginBottom: "1rem" }}>
          <h3 style={{ color: "#fff", marginTop: 0 }}>Goles en sus partidos</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: "0.75rem" }}>
            {tarjetaMetrica("Goles locales", arbitroActual.golesLocal)}
            {tarjetaMetrica("Goles visitantes", arbitroActual.golesVisitante)}
            {tarjetaMetrica("Goles totales", arbitroActual.golesTotales, "#facc15")}
          </div>
        </section>

        <section className="referee-stat-card">
          <h3 style={{ color: "#fff", marginTop: 0 }}>Partidos por rama</h3>
          {Object.keys(arbitroActual.porRama).length ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "0.65rem" }}>
              {Object.entries(arbitroActual.porRama).map(([rama, cantidad]) => (
                <div key={rama} style={{ background: "#171c27", borderRadius: "10px", padding: "0.8rem", color: "#fff", border: "1px solid #34313d" }}>
                  <strong>{rama}</strong><div style={{ color: "#d1d5db", marginTop: "0.25rem" }}>{cantidad} partidos</div>
                </div>
              ))}
            </div>
          ) : <p style={{ color: "#d1d5db" }}>Todavía no registra partidos.</p>}
        </section>

        <section className="referee-stat-card" style={{ marginTop: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <div>
              <h3 style={{ color: "#fff", margin: 0 }}>Actividad de carga</h3>
              <p style={{ color: "#d1d5db", fontSize: "0.78rem", margin: "0.25rem 0 0" }}>Días en los que registró resultados</p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <button type="button" className="tc-form-back" aria-label="Mes anterior" onClick={() => { setMesCalendario(new Date(anioCalendario, numeroMesCalendario - 1, 1)); setDiaCalendarioSeleccionado(null); }}>‹</button>
              <strong style={{ color: "#fff", minWidth: "135px", textAlign: "center", textTransform: "capitalize" }}>
                {mesCalendario.toLocaleDateString("es-AR", { month: "long", year: "numeric" })}
              </strong>
              <button type="button" className="tc-form-back" aria-label="Mes siguiente" onClick={() => { setMesCalendario(new Date(anioCalendario, numeroMesCalendario + 1, 1)); setDiaCalendarioSeleccionado(null); }}>›</button>
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "0.35rem", marginTop: "1rem" }}>
            {["L", "M", "M", "J", "V", "S", "D"].map((dia, index) => (
              <div key={`${dia}-${index}`} style={{ color: "#aeb4bf", textAlign: "center", fontSize: "0.72rem", fontWeight: 800, padding: "0.35rem 0" }}>{dia}</div>
            ))}
            {Array.from({ length: primerDiaSemana }, (_, index) => (
              <div key={`vacio-${index}`} />
            ))}
            {Array.from({ length: cantidadDiasMes }, (_, index) => {
              const dia = index + 1;
              const clave = claveDiaCalendario(dia);
              const cantidad = actividadCalendario[clave] || 0;
              const seleccionado = diaCalendarioSeleccionado === clave;
              const esHoy = fechaHoyCalendario === clave;
              return (
                <button
                  key={clave}
                  type="button"
                  onClick={() => setDiaCalendarioSeleccionado(seleccionado ? null : clave)}
                  aria-label={`${dia}: ${cantidad} resultados cargados`}
                  style={{
                    minWidth: 0,
                    aspectRatio: "1",
                    borderRadius: "9px",
                    border: seleccionado ? "2px solid #fff" : esHoy ? "1px solid #facc15" : cantidad ? "1px solid #ff0000" : "1px solid #343a46",
                    background: cantidad ? "#ff0000" : "#171c27",
                    color: "#fff",
                    fontWeight: cantidad ? 900 : 600,
                    cursor: "pointer",
                    padding: "0.2rem",
                    boxShadow: seleccionado ? "0 0 0 2px rgba(255,0,0,0.35)" : "none",
                  }}
                >
                  <span>{dia}</span>
                  {cantidad > 0 && <span style={{ display: "block", fontSize: "0.58rem", lineHeight: 1.1 }}>{cantidad}</span>}
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", marginTop: "0.8rem", color: "#d1d5db", fontSize: "0.72rem" }}>
            <span style={{ width: "11px", height: "11px", borderRadius: "3px", background: "#ff0000", display: "inline-block" }} />
            Día con resultados cargados
          </div>
          {diaCalendarioSeleccionado && (
            <p style={{ color: "#fff", margin: "0.8rem 0 0", fontSize: "0.82rem" }}>
              {new Date(`${diaCalendarioSeleccionado}T12:00:00`).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" })}: <strong>{cantidadActividadDiaSeleccionado} {cantidadActividadDiaSeleccionado === 1 ? "resultado cargado" : "resultados cargados"}</strong>
            </p>
          )}
          {Object.keys(actividadCalendario).length === 0 && (
            <p style={{ color: "#aeb4bf", fontSize: "0.75rem", margin: "0.8rem 0 0" }}>El calendario comenzará a marcar actividad con las próximas cargas de resultados. Los registros anteriores no tienen fecha de carga guardada.</p>
          )}
        </section>


        <section className="referee-stat-card" style={{ marginTop: "1rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.85rem" }}>
            <div>
              <h3 style={{ color: "#fff", margin: 0 }}>Partidos dirigidos</h3>
              <p style={{ color: "#d1d5db", fontSize: "0.78rem", margin: "0.25rem 0 0" }}>Encuentros con resultado cargado por este árbitro</p>
            </div>
            <strong style={{ color: "#fff", background: "#ff0000", borderRadius: "20px", padding: "0.3rem 0.7rem", fontSize: "0.8rem" }}>{partidosDirigidos.length}</strong>
          </div>
          {partidosDirigidos.length === 0 ? (
            <p style={{ color: "#aeb4bf", margin: 0 }}>Todavía no hay partidos con resultados cargados para este árbitro.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
              {partidosDirigidos.map((partido) => (
                <article key={partido.clave} style={{ background: "#171c27", border: "1px solid #343a46", borderLeft: "3px solid #ff0000", borderRadius: "10px", padding: "0.8rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.55rem" }}>
                    <strong style={{ color: "#fff", fontSize: "0.82rem" }}>{partido.torneo}</strong>
                    <span style={{ color: "#aeb4bf", fontSize: "0.7rem" }}>{partido.result_loaded_at && !Number.isNaN(new Date(partido.result_loaded_at).getTime()) ? new Date(partido.result_loaded_at).toLocaleDateString("es-AR") : "Fecha no registrada"}</span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", gap: "0.5rem" }}>
                    <strong style={{ color: "#fff", fontSize: "0.82rem", overflowWrap: "anywhere" }}>{partido.team1}</strong>
                    <span style={{ color: "#fff", background: "#080808", border: "1px solid #ff0000", borderRadius: "8px", padding: "0.35rem 0.6rem", fontWeight: 900, whiteSpace: "nowrap" }}>{partido.score1} - {partido.score2}</span>
                    <strong style={{ color: "#fff", fontSize: "0.82rem", textAlign: "right", overflowWrap: "anywhere" }}>{partido.team2}</strong>
                  </div>
                  <div style={{ color: "#aeb4bf", fontSize: "0.7rem", marginTop: "0.55rem" }}>{partido.rama} · {partido.instancia}</div>
                </article>
              ))}
            </div>
          )}
        </section>
          </>}
        </section>

        <section className="referee-stat-card" style={{ marginTop: "1rem", padding: "1rem", background: "linear-gradient(145deg, #202633 0%, #11151d 78%)", border: "1px solid #343d4b", borderTop: "3px solid #ff0000", borderRadius: "14px", boxShadow: "0 7px 18px rgba(0,0,0,.24)" }}>
          <button type="button" aria-expanded={detalleTarjetaArbitro === "ficha:jornada"} onClick={() => setDetalleTarjetaArbitro(detalleTarjetaArbitro === "ficha:jornada" ? null : "ficha:jornada")} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.8rem", background: "transparent", border: 0, color: "#fff", padding: 0, cursor: "pointer", textAlign: "left", appearance: "none" }}>
            <span style={{ display: "flex", alignItems: "center", gap: "0.8rem", minWidth: 0 }}>
              
              <span style={{ display: "block", minWidth: 0, flex: 1, background: "#050505", border: "1px solid #343a46", borderRadius: "9px", padding: "0.7rem 0.8rem", textAlign: "center" }}>
                <strong style={{ display: "block", fontSize: "0.88rem", letterSpacing: "0.045em" }}>DATOS POR JORNADA</strong>
                <span style={{ display: "block", color: "#b8c0cc", fontSize: "0.72rem", marginTop: "0.28rem", lineHeight: 1.4 }}>{obtenerJornadasDeArbitro(torneos, arbitroSeleccionado).length} jornadas registradas · Cruces y categorías</span>
              </span>
            </span>
            <span aria-hidden="true" style={{ width: "32px", height: "32px", flex: "0 0 32px", display: "grid", placeItems: "center", borderRadius: "50%", background: detalleTarjetaArbitro === "ficha:jornada" ? "#ff0000" : "#303947", color: "#fff", fontSize: "1rem", transition: "background .2s" }}>{detalleTarjetaArbitro === "ficha:jornada" ? "−" : "+"}</span>
          </button>
          {detalleTarjetaArbitro === "ficha:jornada" && <>
          <p style={{ color: "#d1d5db", fontSize: "0.78rem", margin: "0.8rem 0" }}>Resumen exclusivo de los cruces y jornadas dirigidos por este árbitro.</p>
          {(() => {
            const jornadas = obtenerJornadasDeArbitro(torneos, arbitroSeleccionado);
            return jornadas.length ? (
              <div style={{ display: "grid", gap: "0.65rem" }}>
                {jornadas.map((jornada) => (
                  <article key={jornada.key} style={{ background: "#171c27", border: "1px solid #343a46", borderLeft: "3px solid #ff0000", borderRadius: "10px", padding: "0.8rem" }}>
                    <strong style={{ display: "block", color: "#fff", fontSize: "0.82rem" }}>{jornada.torneo} · {jornada.rama}</strong>
                    <div style={{ color: "#ff0000", fontSize: "0.82rem", fontWeight: 800, marginTop: "0.3rem" }}>{jornada.team1} vs. {jornada.team2}</div>
                    <div style={{ color: "#aeb7c5", fontSize: "0.7rem", marginTop: "0.2rem" }}>{jornada.etapa}</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(90px, 1fr))", gap: "0.45rem", marginTop: "0.65rem" }}>
                      {tarjetaMetrica("Partidos", jornada.partidos)}
                      {tarjetaMetrica("Jugados", jornada.partidosJugados)}
                      {tarjetaMetrica("Categorías", jornada.categorias.length)}
                      {tarjetaMetrica("Goles", jornada.goles)}
                    </div>
                    <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.7rem" }}>
                      {jornada.detallesPartidos.map((partido) => (
                        <div key={partido.clave} style={{ display: "grid", gridTemplateColumns: "minmax(0, 0.8fr) minmax(0, 1.5fr)", gap: "0.35rem 0.6rem", alignItems: "center", padding: "0.55rem 0.6rem", background: "#080b10", border: "1px solid #343a46", borderRadius: "8px" }}>
                          <strong style={{ color: "#ff0000", fontSize: "0.72rem" }}>{partido.categoria}</strong>
                          <strong style={{ color: "#fff", fontSize: "0.75rem", textAlign: "right" }}>{partido.team1} {partido.resultadoCargado ? partido.score1 + " - " + partido.score2 : "— - —"} {partido.team2}</strong>
                          <span style={{ gridColumn: "1 / -1", color: "#d1d5db", fontSize: "0.68rem" }}>{jornada.team1}: <strong style={{ color: "#fff" }}>{partido.resultadoCargado ? partido.puntosTeam1 + " pts" : "Pendiente"}</strong> · {jornada.team2}: <strong style={{ color: "#fff" }}>{partido.resultadoCargado ? partido.puntosTeam2 + " pts" : "Pendiente"}</strong></span>
                        </div>
                      ))}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem", marginTop: "0.7rem" }}>
                      <div style={{ background: "#080b10", border: "1px solid #ff0000", borderRadius: "8px", padding: "0.65rem" }}>
                        <span style={{ display: "block", color: "#aeb7c5", fontSize: "0.65rem" }}>TOTAL {jornada.team1.toLocaleUpperCase("es")}</span>
                        <strong style={{ color: "#fff", fontSize: "1.05rem" }}>{jornada.puntosTeam1} puntos</strong>
                      </div>
                      <div style={{ background: "#080b10", border: "1px solid #ff0000", borderRadius: "8px", padding: "0.65rem" }}>
                        <span style={{ display: "block", color: "#aeb7c5", fontSize: "0.65rem" }}>TOTAL {jornada.team2.toLocaleUpperCase("es")}</span>
                        <strong style={{ color: "#fff", fontSize: "1.05rem" }}>{jornada.puntosTeam2} puntos</strong>
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "0.55rem", marginTop: "0.75rem" }}>
                      <button type="button" onClick={() => imprimirPlanillaGenericaJornada(jornada)} style={{ width: "100%", padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ff0000", background: "#ff0000", color: "#fff", fontSize: "0.72rem", fontWeight: 900, cursor: "pointer" }}>
                        🖨 IMPRIMIR PLANILLA EN BLANCO
                      </button>
                      <button type="button" onClick={() => imprimirPlanillaJornada(jornada)} style={{ width: "100%", padding: "0.65rem 0.8rem", borderRadius: "8px", border: "1px solid #ff0000", background: "#ff0000", color: "#fff", fontSize: "0.72rem", fontWeight: 900, cursor: "pointer" }}>
                        🖨 IMPRIMIR PLANILLA CON RESULTADOS
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p style={{ color: "#aeb4bf", margin: 0 }}>Todavía no tiene jornadas designadas para este árbitro.</p>;
          })()}
          </>}
        </section>

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
          <button type="button" className="tc-form-back" onClick={() => setArbitroSeleccionado(null)}>← Volver a todos</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", maxWidth: "1100px", margin: "0 auto", paddingBottom: "2rem" }}>
      <section className="referee-stat-card" style={{ marginBottom: "1rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
          <div>
            <h2 className="cr-title" style={{ marginBottom: "4px" }}>ÁRBITROS · ESTADÍSTICAS</h2>
            <p style={{ color: "#d1d5db", margin: 0, fontSize: "0.82rem" }}>Consultá y compará el rendimiento de todos los árbitros</p>
          </div>
          <button type="button" onClick={cargarEstadisticas} className="tc-form-back">↻ Actualizar</button>
        </div>
      </section>

      {estadisticas.length === 0 ? (
        <section className="referee-stat-card"><p style={{ color: "#d1d5db" }}>Todavía no hay árbitros aprobados para mostrar.</p></section>
      ) : (
        <div className="referee-stats-grid" style={{ display: "grid", gap: "0.9rem", alignItems: "stretch" }}>
          {estadisticas.map((arbitro) => (
            <article
              key={arbitro.id}
              className="referee-stat-card referee-mini-card"
              style={{ position: "relative", minWidth: 0, width: "100%", minHeight: "218px", boxSizing: "border-box", textAlign: "left", color: "#fff", display: "flex", flexDirection: "column", gap: "0.75rem", background: "linear-gradient(145deg, #202633 0%, #11151d 78%)", border: "1px solid #343d4b", borderTop: "3px solid #ff0000", padding: "1rem", borderRadius: "14px", boxShadow: "0 7px 18px rgba(0,0,0,.24)" }}
            >
              <button
                type="button"
                onClick={() => setArbitroSeleccionado(arbitro.id)}
                aria-label={"Ver credencial de " + arbitro.nombre}
                className="referee-stat-card-button"
                style={{ width: "100%", minWidth: 0, textAlign: "left", color: "#fff", cursor: "pointer", display: "flex", flexDirection: "column", gap: "0.65rem", background: "transparent", border: 0, padding: 0 }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.6rem", paddingBottom: "0.65rem", paddingRight: "2.5rem", borderBottom: "1px solid #343d4b" }}>
                  <span style={{ color: "#ff0000", fontSize: "0.65rem", fontWeight: 900, letterSpacing: "0.12em" }}>FEFUTIN</span>
                  <span style={{ color: "#aeb7c5", fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.08em" }}>CREDENCIAL DE ÁRBITRO</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "76px minmax(0,1fr)", alignItems: "start", gap: "0.85rem", padding: "0.45rem 0" }}>
                  <div style={{ width: "76px", height: "96px", flex: "0 0 76px", display: "grid", placeItems: "center", overflow: "hidden", borderRadius: "8px", background: "#080b10", border: "2px solid #ff0000", color: "#fff", fontSize: "1.8rem" }}>
                    {fotosCarnets[arbitro.id]
                      ? <img src={fotosCarnets[arbitro.id]} alt={"Foto de " + arbitro.nombre} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      : <span aria-hidden="true">⚽</span>}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: "block", color: "#aeb7c5", fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.1em", marginBottom: "0.25rem" }}>ÁRBITRO</span>
                    <strong style={{ display: "block", color: "#fff", fontSize: "clamp(0.9rem, 1.3vw, 1.08rem)", lineHeight: 1.25, overflowWrap: "anywhere" }}>{arbitro.nombre}</strong>
                    <div style={{ display: "grid", gap: "0.28rem", marginTop: "0.5rem" }}>
                      <span style={{ color: "#ff0000", fontSize: "0.62rem", fontWeight: 900, letterSpacing: "0.06em" }}>MATRÍCULA</span>
                      <strong style={{ color: "#fff", fontSize: "0.78rem", overflowWrap: "anywhere" }}>{carnets.find((item) => item.id === arbitro.id)?.referee_number || "A completar"}</strong>
                      <span style={{ color: "#aeb7c5", fontSize: "0.72rem", overflowWrap: "anywhere" }}>{carnets.find((item) => item.id === arbitro.id)?.locality || "Localidad a completar"}</span>
                      <span style={{ color: "#aeb7c5", fontSize: "0.68rem" }}>Nacimiento: {carnets.find((item) => item.id === arbitro.id)?.birth_date ? new Date(carnets.find((item) => item.id === arbitro.id).birth_date + "T12:00:00").toLocaleDateString("es-AR") : "A completar"}</span>
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.7rem", background: "#080b10", border: "1px solid #343d4b", borderRadius: "10px", padding: "0.7rem 0.85rem" }}>
                  <div>
                    <strong style={{ display: "block", color: "#fff", fontSize: "1.8rem", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{obtenerJornadasDeArbitro(torneos, arbitro.id).length}</strong>
                    <span style={{ display: "block", color: "#ff0000", fontSize: "0.64rem", fontWeight: 900, letterSpacing: "0.08em", marginTop: "0.25rem" }}>JORNADAS DIRIGIDAS</span>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <strong style={{ display: "block", color: "#fff", fontSize: "1.2rem", lineHeight: 1 }}>{arbitro.partidos}</strong>
                    <span style={{ display: "block", color: "#aeb7c5", fontSize: "0.6rem", fontWeight: 800, marginTop: "0.25rem" }}>PARTIDOS</span>
                  </div>
                </div>
                <span className="referee-mini-detail" style={{ color: "#ff0000", fontSize: "0.66rem", fontWeight: 800, letterSpacing: "0.08em", borderTop: "1px solid #343d4b", paddingTop: "0.65rem", marginTop: "auto", display: "flex", justifyContent: "space-between" }}>VER CREDENCIAL <span aria-hidden="true">→</span></span>
              </button>

              {canManageAccess && (
                <div style={{ display: "grid", gap: "0.5rem", marginTop: "auto" }}>
                  <button
                    type="button"
                    className="cr-btn-gold"
                    onClick={() => {
                      const abrir = arbitroDesignacionAbierto !== arbitro.id;
                      setArbitroDesignacionAbierto(abrir ? arbitro.id : null);
                      setArbitroParaDesignar(abrir ? arbitro.id : null);
                      setPartidoParaDesignar("");
                      setMensajeDesignacion("");
                    }}
                    style={{ width: "100%", padding: "0.65rem 0.75rem", fontSize: "0.78rem" }}
                  >
                    {arbitroDesignacionAbierto === arbitro.id ? "Cerrar designación" : "＋ Designar partido"}
                  </button>
                  {arbitroDesignacionAbierto === arbitro.id && (
                    <div style={{ display: "grid", gap: "0.5rem", padding: "0.7rem", borderRadius: "9px", background: "#080808", border: "1px solid #ff0000" }}>
                      <strong style={{ color: "#fff", fontSize: "0.78rem" }}>Asignar partido a {arbitro.nombre}</strong>
                      <select
                        aria-label={`Seleccionar partido para ${arbitro.nombre}`}
                        value={partidoParaDesignar}
                        onChange={(event) => setPartidoParaDesignar(event.target.value)}
                        style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "0.7rem", borderRadius: "8px", border: "1px solid #ff0000", background: "#171c27", color: "#fff", fontSize: "0.75rem" }}
                      >
                        <option value="">Elegir torneo y partido...</option>
                        {partidosDisponibles.map((partido) => (
                          <option key={partido.key} value={partido.key}>
                            {partido.tournamentTitle} · {partido.rama} · {partido.instancia} · {partido.team1} vs. {partido.team2}{partido.refereeId ? " · Ya tiene árbitro (se reemplazará)" : " · Sin designar"}
                          </option>
                        ))}
                      </select>
                      {partidoParaDesignar && (
                        <p style={{ color: "#f1b5c0", fontSize: "0.7rem", margin: 0 }}>
                          {(() => { const seleccionado = partidosDisponibles.find((item) => item.key === partidoParaDesignar); const actual = seleccionado?.refereeId ? estadisticas.find((item) => item.id === seleccionado.refereeId)?.nombre || "otro árbitro" : "Sin árbitro asignado"; return `Actualmente: ${actual}. Se asignará a ${arbitro.nombre}.`; })()}
                        </p>
                      )}
                      <button type="button" className="cr-btn-gold" disabled={!partidoParaDesignar || guardandoDesignacion} onClick={guardarDesignacion} style={{ opacity: !partidoParaDesignar || guardandoDesignacion ? 0.55 : 1, padding: "0.6rem", fontSize: "0.75rem" }}>
                        {guardandoDesignacion ? "Guardando..." : "Confirmar designación"}
                      </button>
                      {mensajeDesignacion && <p role="status" style={{ color: mensajeDesignacion.includes("correctamente") ? "#86efac" : "#ff0000", fontSize: "0.72rem", margin: 0 }}>{mensajeDesignacion}</p>}
                      {partidosDisponibles.length === 0 && <p style={{ color: "#aeb4bf", fontSize: "0.72rem", margin: 0 }}>No hay partidos disponibles en los torneos cargados.</p>}
                    </div>
                  )}
                </div>
              )}
              {canManageAccess && (
                <button
                  type="button"
                  title="Dar de baja árbitro"
                  aria-label={`Dar de baja a ${arbitro.nombre}`}
                  onClick={async (event) => {
                    event.stopPropagation();
                    if (!onDeactivateReferee) return;
                    const resultado = await onDeactivateReferee(arbitro);
                    if (resultado) {
                      setArbitroSeleccionado(null);
                      await cargarEstadisticas();
                    }
                  }}
                  style={{ position: "absolute", top: "0.65rem", right: "0.65rem", width: "34px", height: "34px", display: "grid", placeItems: "center", borderRadius: "8px", border: "1px solid #ff0000", background: "#ff0000", color: "#fff", cursor: "pointer", zIndex: 2 }}
                >
                  <TCIcon name="trash" size={16} />
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      <p style={{ color: "#aaa", fontSize: "0.72rem", marginBottom: 0, marginTop: "1rem" }}>
        Se cuentan partidos con resultado completo y árbitro identificado. Los registros anteriores a la identificación del árbitro no se atribuyen retroactivamente.
      </p>

    </div>
  );
}


function AdminStats({ onBack }) {
  const [visitas, setVisitas] = useState([]);
  const [perfiles, setPerfiles] = useState([]);
  const [torneosStats, setTorneosStats] = useState([]);
  const [errorArbitrosStats, setErrorArbitrosStats] = useState("");
  const [loadingStats, setLoadingStats] = useState(true);
  const [errorStats, setErrorStats] = useState("");
  const [busquedaJugador, setBusquedaJugador] = useState("");
  const [jugadorExpandido, setJugadorExpandido] = useState(null);
  const [fechaFiltroVisitas, setFechaFiltroVisitas] = useState(() => {
    const hoy = new Date();
    return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`;
  });

  const cargarEstadisticas = async () => {
    setLoadingStats(true);
    setErrorStats("");

    const [
      { data: visitasData, error: visitasError },
      { data: perfilesData, error: perfilesError },
      { data: torneosData, error: torneosError },
    ] = await Promise.all([
      supabase
        .from("visitas")
        .select(
          "id, created_at, user_id, username, email, device, started_at, last_seen_at, duration_seconds"
        )
        .order("created_at", { ascending: false }),
      supabase
        .from("profiles")
        .select("id, username, email, created_at, role, approval_status, deactivated_at")
        .order("created_at", { ascending: false }),
      supabase
        .from("tournaments")
        .select("*"),
    ]);

    if (visitasError || perfilesError) {
      console.error("Error al obtener estadísticas:", {
        visitasError,
        perfilesError,
      });
      setErrorStats(
        perfilesError
          ? "No se pudo cargar la lista de jugadores registrados. Revisá los permisos de lectura de profiles en Supabase."
          : "No se pudieron cargar las estadísticas de visitas."
      );
      setLoadingStats(false);
      return;
    }

    setVisitas((visitasData || []).filter((visita) => visita.user_id));
    setPerfiles(perfilesData || []);
    setTorneosStats(torneosError ? [] : (torneosData || []));
    setErrorArbitrosStats(torneosError
      ? "No se pudieron consultar los torneos para calcular las estadísticas arbitrales."
      : "");
    if (torneosError) console.error("Error al obtener torneos para estadísticas arbitrales:", torneosError);
    setLoadingStats(false);
  };

  useEffect(() => {
    cargarEstadisticas();
  }, []);

  const formatearFecha = (fecha) => {
    if (!fecha) return "-";

    return new Date(fecha).toLocaleString("es-AR", {
      dateStyle: "short",
      timeStyle: "short",
    });
  };

  const formatearDuracion = (segundos) => {
    const total = Number(segundos || 0);

    if (total < 60) {
      return `${total}s`;
    }

    const minutos = Math.floor(total / 60);
    const segundosRestantes = total % 60;

    if (minutos < 60) {
      return `${minutos}m ${segundosRestantes}s`;
    }

    const horas = Math.floor(minutos / 60);
    const minutosRestantes = minutos % 60;

    return `${horas}h ${minutosRestantes}m`;
  };

  const esVisitaDeHoy = (visita) => {
    const fecha = new Date(visita.created_at);
    const ahora = new Date();

    return (
      fecha.getDate() === ahora.getDate() &&
      fecha.getMonth() === ahora.getMonth() &&
      fecha.getFullYear() === ahora.getFullYear()
    );
  };

  const visitasDeHoy = visitas
    .filter(esVisitaDeHoy)
    .sort(
      (a, b) =>
        new Date(b.started_at || b.created_at) -
        new Date(a.started_at || a.created_at)
    );

  const visitasHoy = visitasDeHoy.length;

  const visitasFechaSeleccionada = visitas
    .filter((visita) => {
      const fecha = new Date(visita.started_at || visita.created_at);
      if (Number.isNaN(fecha.getTime())) return false;
      const fechaLocal = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}-${String(fecha.getDate()).padStart(2, "0")}`;
      return fechaLocal === fechaFiltroVisitas;
    })
    .sort(
      (a, b) =>
        new Date(b.started_at || b.created_at) -
        new Date(a.started_at || a.created_at)
    );

  const usuariosRegistrados = perfiles.length;

  const visitasMobile = visitas.filter(
    (visita) => visita.device === "mobile"
  ).length;

  const visitasDesktop = visitas.filter(
    (visita) => visita.device === "desktop"
  ).length;

  const tiempoTotal = visitas.reduce(
    (total, visita) => total + Number(visita.duration_seconds || 0),
    0
  );

  const tiempoPromedio =
    visitas.length > 0 ? Math.round(tiempoTotal / visitas.length) : 0;

  const sesionesActivas = visitas
    .filter((visita) => {
      if (!visita.last_seen_at) return false;
      const diferencia = Date.now() - new Date(visita.last_seen_at).getTime();
      return diferencia >= 0 && diferencia <= 5 * 60 * 1000;
    })
    .sort(
      (a, b) =>
        new Date(b.last_seen_at).getTime() -
        new Date(a.last_seen_at).getTime()
    )
    .filter((visita, index, lista) => {
      const clave = visita.user_id || visita.id;
      return lista.findIndex((otra) => (otra.user_id || otra.id) === clave) === index;
    });

  const usuariosActivos = sesionesActivas.length;

  // =========================================================
  // VISITAS POR DÍA
  // =========================================================

  const visitasPorDia = {};

  visitas.forEach((visita) => {
    const fecha = new Date(visita.created_at);

    const dia = fecha.toLocaleDateString("es-AR", {
      day: "2-digit",
      month: "2-digit",
    });

    visitasPorDia[dia] = (visitasPorDia[dia] || 0) + 1;
  });

  const diasOrdenados = Object.entries(visitasPorDia).slice(0, 14);

  // =========================================================
  // VISITAS POR HORA
  // =========================================================

  const visitasPorHora = Array.from({ length: 24 }, () => 0);

  visitas.forEach((visita) => {
    const hora = new Date(visita.created_at).getHours();

    visitasPorHora[hora]++;
  });

  // =========================================================
  // JUGADORES REGISTRADOS: salen de profiles, no de visitas.
  // Así aparecen también quienes todavía nunca entraron.
  // =========================================================

  const actividadPorUsuario = {};

  visitas
    .filter((visita) => visita.user_id)
    .forEach((visita) => {
      const id = visita.user_id;

      if (!actividadPorUsuario[id]) {
        actividadPorUsuario[id] = {
          visitas: 0,
          tiempo: 0,
          ultimaVisita: null,
          device: visita.device || "",
        };
      }

      actividadPorUsuario[id].visitas += 1;
      actividadPorUsuario[id].tiempo += Number(visita.duration_seconds || 0);

      if (
        !actividadPorUsuario[id].ultimaVisita ||
        new Date(visita.created_at) >
          new Date(actividadPorUsuario[id].ultimaVisita)
      ) {
        actividadPorUsuario[id].ultimaVisita = visita.last_seen_at || visita.created_at;
        actividadPorUsuario[id].device = visita.device || actividadPorUsuario[id].device;
      }
    });

  const jugadores = [...perfiles]
    .map((perfil) => {
      const actividad = actividadPorUsuario[perfil.id] || {};

      return {
        id: perfil.id,
        username: perfil.username || "Jugador",
        email: perfil.email || "",
        creadoEn: perfil.created_at || null,
        visitas: actividad.visitas || 0,
        tiempo: actividad.tiempo || 0,
        ultimaVisita: actividad.ultimaVisita || null,
        device: actividad.device || "",
      };
    })
    .sort((a, b) =>
      a.username.localeCompare(b.username, "es", { sensitivity: "base" })
    );

  const jugadoresFiltrados = jugadores.filter((jugador) => {
    const busqueda = busquedaJugador.trim().toLocaleLowerCase("es");
    if (!busqueda) return true;
    return (
      jugador.username.toLocaleLowerCase("es").includes(busqueda) ||
      jugador.email.toLocaleLowerCase("es").includes(busqueda)
    );
  });

  // Estadísticas arbitrales: se leen los marcadores ya guardados en cada partido.
  // referee_id identifica al árbitro que realizó la última carga/corrección del resultado.
  const estadisticasArbitrosPorId = {};
  const registrarPartidoArbitrado = (match, tournament) => {
    const refereeId = match?.referee_id;
    const scoreLocal = Number(match?.score1);
    const scoreVisitante = Number(match?.score2);
    const team1 = String(match?.team1 || "").trim();
    const team2 = String(match?.team2 || "").trim();

    if (!refereeId ||
        match?.score1 === null || match?.score1 === undefined ||
        match?.score2 === null || match?.score2 === undefined ||
        !Number.isFinite(scoreLocal) || !Number.isFinite(scoreVisitante) ||
        !team1 || !team2 ||
        team1.toLocaleLowerCase("es") === "pasaje directo" ||
        team2.toLocaleLowerCase("es") === "pasaje directo") return;

    if (!estadisticasArbitrosPorId[refereeId]) {
      const perfil = perfiles.find((item) => item.id === refereeId);
      estadisticasArbitrosPorId[refereeId] = {
        id: refereeId,
        nombre: perfil?.username || "Árbitro",
        partidos: 0,
        golesLocal: 0,
        golesVisitante: 0,
        golesTotales: 0,
        porRama: {},
      };
    }

    const stats = estadisticasArbitrosPorId[refereeId];
    const partesJuego = String(tournament?.game || "").split(" · ");
    const rama = partesJuego[1] || "Sin rama";
    stats.partidos += 1;
    stats.golesLocal += scoreLocal;
    stats.golesVisitante += scoreVisitante;
    stats.golesTotales += scoreLocal + scoreVisitante;
    stats.porRama[rama] = (stats.porRama[rama] || 0) + 1;
  };

  torneosStats.forEach((tournament) => {
    (Array.isArray(tournament.groups) ? tournament.groups : []).forEach((group) => {
      (Array.isArray(group?.matches) ? group.matches : []).forEach((match) => {
        registrarPartidoArbitrado(match, tournament);
      });
    });
    (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).forEach((round) => {
      (Array.isArray(round) ? round : []).forEach((match) => {
        registrarPartidoArbitrado(match, tournament);
      });
    });
  });

  // También mostramos árbitros aprobados que todavía no registraron partidos.
  perfiles
    .filter((perfil) => perfil.role === "arbitro" && perfil.approval_status === "aprobado")
    .forEach((perfil) => {
      if (!estadisticasArbitrosPorId[perfil.id]) {
        estadisticasArbitrosPorId[perfil.id] = {
          id: perfil.id,
          nombre: perfil.username || "Árbitro",
          partidos: 0,
          golesLocal: 0,
          golesVisitante: 0,
          golesTotales: 0,
          porRama: {},
        };
      }
    });

  const estadisticasArbitros = Object.values(estadisticasArbitrosPorId)
    .sort((a, b) => b.partidos - a.partidos || a.nombre.localeCompare(b.nombre, "es"));

  if (loadingStats) {
    return (
      <div
        className="cr-card tc-stats-screen"
        style={{
          maxWidth: "1000px",
          margin: "auto",
          textAlign: "center",
        }}
      >
        <h2 className="cr-title"><TCIcon name="chart" /> Estadísticas</h2>

        <p style={{ color: "#9ca3af" }}>Cargando estadísticas...</p>
      </div>
    );
  }

  if (errorStats) {
    return (
      <div
        className="cr-card tc-stats-screen"
        style={{
          maxWidth: "1000px",
          margin: "auto",
          textAlign: "center",
        }}
      >
        <h2 className="cr-title"><TCIcon name="chart" /> Estadísticas</h2>

        <p style={{ color: "#ff0000" }}>{errorStats}</p>

        <button
          onClick={onBack}
          className="cr-btn-gold"
          style={{ marginTop: "1rem" }}
        >
          ← Volver
        </button>
      </div>
    );
  }

  return (
    <div
      className="tc-stats-screen"
      style={{
        width: "100%",
        maxWidth: "1100px",
        margin: "0 auto",
        paddingBottom: "2rem",
      }}
    >
      {/* HEADER */}

      <div
        className="cr-card"
        style={{
          marginBottom: "1rem",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
            flexWrap: "wrap",
          }}
        >
          <div>
            <h2 className="cr-title" style={{ marginBottom: "4px" }}>
              <TCIcon name="chart" /> Estadísticas
            </h2>

            <p
              style={{
                color: "#9ca3af",
                margin: 0,
                fontSize: "0.8rem",
              }}
            >
              Panel privado de FEFUTIN
            </p>
          </div>

          <div
            style={{
              display: "flex",
              gap: "0.5rem",
            }}
          >
            <button
              onClick={cargarEstadisticas}
              style={{
                padding: "0.5rem 0.8rem",
                background: "#1b5fa8",
                border: "1px solid #3b82f6",
                color: "#fff",
                borderRadius: "7px",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              <TCIcon name="refresh" /> Actualizar
            </button>

            <button
              onClick={onBack}
              style={{
                padding: "0.5rem 0.8rem",
                background: "transparent",
                border: "1px solid #4b5563",
                color: "#d1d5db",
                borderRadius: "7px",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              ← Volver
            </button>
          </div>
        </div>
      </div>

      {/* RESUMEN */}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
          gap: "0.75rem",
          marginBottom: "1rem",
        }}
      >
        {[
          ["eye", "Sesiones registradas", visitas.length],
          ["calendar", "Sesiones hoy", visitasHoy],
          ["users", "Jugadores", usuariosRegistrados],
          ["bolt", "Activos", usuariosActivos],
          ["clock", "Tiempo promedio", formatearDuracion(tiempoPromedio)],
        ].map(([icono, titulo, valor]) => (
          <div
            key={titulo}
            className="cr-card"
            style={{
              padding: "1rem",
              textAlign: "center",
            }}
          >
            <div className="tc-stat-icon"><TCIcon name={icono} size={23} /></div>

            <div
              style={{
                color: "#9ca3af",
                fontSize: "0.7rem",
                textTransform: "uppercase",
                fontWeight: "bold",
                marginTop: "4px",
              }}
            >
              {titulo}
            </div>

            <div
              style={{
                color: "#ffd700",
                fontSize: "1.4rem",
                fontWeight: 900,
                marginTop: "4px",
              }}
            >
              {valor}
            </div>
          </div>
        ))}
      </div>

      {/* ESTADÍSTICAS DE ÁRBITROS */}
      <div className="cr-card" style={{ marginBottom: "1rem" }}>
        <h3 style={{ color: "#fff", marginTop: 0, marginBottom: "0.45rem" }}>
          <TCIcon name="chart" /> Estadísticas de árbitros
        </h3>
        <p style={{ color: "#9ca3af", fontSize: "0.75rem", marginTop: 0 }}>
          Se cuentan los partidos con resultado completo y árbitro identificado. Los resultados cargados antes de registrar al árbitro no se atribuyen retroactivamente.
        </p>

        {errorArbitrosStats ? (
          <p style={{ color: "#ff0000" }}>{errorArbitrosStats}</p>
        ) : estadisticasArbitros.length === 0 ? (
          <p style={{ color: "#9ca3af" }}>Todavía no hay partidos registrados por árbitros.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", minWidth: "620px", borderCollapse: "collapse", color: "#fff", fontSize: "0.8rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #4b5563", color: "#d1d5db", textAlign: "left" }}>
                  <th style={{ padding: "0.65rem 0.45rem" }}>Árbitro</th>
                  <th style={{ padding: "0.65rem 0.45rem", textAlign: "center" }}>Partidos</th>
                  <th style={{ padding: "0.65rem 0.45rem" }}>Ramas</th>
                  <th style={{ padding: "0.65rem 0.45rem", textAlign: "center" }}>Goles local</th>
                  <th style={{ padding: "0.65rem 0.45rem", textAlign: "center" }}>Goles visitante</th>
                  <th style={{ padding: "0.65rem 0.45rem", textAlign: "center" }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {estadisticasArbitros.map((arbitro) => (
                  <tr key={arbitro.id} style={{ borderBottom: "1px solid #2d2b3b" }}>
                    <td style={{ padding: "0.7rem 0.45rem", fontWeight: 800 }}>{arbitro.nombre}</td>
                    <td style={{ padding: "0.7rem 0.45rem", textAlign: "center", color: "#facc15", fontWeight: 900 }}>{arbitro.partidos}</td>
                    <td style={{ padding: "0.7rem 0.45rem", color: "#d1d5db" }}>
                      {Object.entries(arbitro.porRama).length
                        ? Object.entries(arbitro.porRama).map(([rama, cantidad]) => `${rama}: ${cantidad}`).join(" · ")
                        : "Sin partidos"}
                    </td>
                    <td style={{ padding: "0.7rem 0.45rem", textAlign: "center" }}>{arbitro.golesLocal}</td>
                    <td style={{ padding: "0.7rem 0.45rem", textAlign: "center" }}>{arbitro.golesVisitante}</td>
                    <td style={{ padding: "0.7rem 0.45rem", textAlign: "center", color: "#facc15", fontWeight: 900 }}>{arbitro.golesTotales}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* DISPOSITIVOS */}

      <div
        className="cr-card"
        style={{
          marginBottom: "1rem",
        }}
      >
        <h3
          style={{
            color: "#fff",
            marginTop: 0,
            marginBottom: "1rem",
          }}
        >
          <TCIcon name="devices" /> Dispositivos
        </h3>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "1rem",
          }}
        >
          <div
            style={{
              padding: "1rem",
              background: "#121019",
              borderRadius: "8px",
              textAlign: "center",
            }}
          >
            <div className="tc-stat-icon"><TCIcon name="mobile" size={25} /></div>

            <strong
              style={{
                color: "#fff",
                display: "block",
                marginTop: "5px",
              }}
            >
              Mobile
            </strong>

            <span style={{ color: "#9ca3af" }}>{visitasMobile} visitas</span>
          </div>

          <div
            style={{
              padding: "1rem",
              background: "#121019",
              borderRadius: "8px",
              textAlign: "center",
            }}
          >
            <div className="tc-stat-icon"><TCIcon name="desktop" size={25} /></div>

            <strong
              style={{
                color: "#fff",
                display: "block",
                marginTop: "5px",
              }}
            >
              Desktop
            </strong>

            <span style={{ color: "#9ca3af" }}>{visitasDesktop} visitas</span>
          </div>
        </div>
      </div>

      {/* VISITAS POR DÍA */}

      <div
        className="cr-card"
        style={{
          marginBottom: "1rem",
        }}
      >
        <h3
          style={{
            color: "#fff",
            marginTop: 0,
            marginBottom: "1rem",
          }}
        >
          <TCIcon name="calendar" /> Visitas por día
        </h3>

        {diasOrdenados.length === 0 ? (
          <p style={{ color: "#9ca3af" }}>Todavía no hay datos.</p>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.45rem",
            }}
          >
            {diasOrdenados.map(([dia, cantidad]) => (
              <div
                key={dia}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.75rem",
                }}
              >
                <span
                  style={{
                    width: "55px",
                    color: "#d1d5db",
                    fontSize: "0.8rem",
                  }}
                >
                  {dia}
                </span>

                <div
                  style={{
                    flex: 1,
                    height: "22px",
                    background: "#121019",
                    borderRadius: "5px",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(
                        100,
                        (cantidad /
                          Math.max(
                            1,
                            Math.max(...Object.values(visitasPorDia))
                          )) *
                          100
                      )}%`,
                      height: "100%",
                      background: "linear-gradient(90deg, #1b5fa8, #60a5fa)",
                    }}
                  />
                </div>

                <strong
                  style={{
                    width: "30px",
                    textAlign: "right",
                    color: "#ffd700",
                  }}
                >
                  {cantidad}
                </strong>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* VISITAS POR HORA */}

      <div
        className="cr-card"
        style={{
          marginBottom: "1rem",
        }}
      >
        <h3
          style={{
            color: "#fff",
            marginTop: 0,
            marginBottom: "1rem",
          }}
        >
          🕐 Visitas por horario
        </h3>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(55px, 1fr))",
            gap: "0.4rem",
          }}
        >
          {visitasPorHora.map((cantidad, hora) => (
            <div
              key={hora}
              style={{
                background: "#121019",
                borderRadius: "6px",
                padding: "0.5rem 0.2rem",
                textAlign: "center",
              }}
            >
              <div
                style={{
                  color: "#9ca3af",
                  fontSize: "0.65rem",
                }}
              >
                {String(hora).padStart(2, "0")}h
              </div>

              <strong
                style={{
                  color: cantidad > 0 ? "#ffd700" : "#4b5563",
                  fontSize: "0.9rem",
                }}
              >
                {cantidad}
              </strong>
            </div>
          ))}
        </div>
      </div>

      {/* JUGADORES REGISTRADOS */}

      <div className="cr-card" style={{ marginBottom: "1rem" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            flexWrap: "wrap",
            marginBottom: "1rem",
          }}
        >
          <h3 style={{ color: "#fff", margin: 0 }}><TCIcon name="users" /> Jugadores registrados</h3>
          <span style={{ color: "#9ca3af", fontSize: "0.8rem" }}>
            {jugadores.length} cuentas
          </span>
        </div>

        <input
          type="search"
          value={busquedaJugador}
          onChange={(e) => setBusquedaJugador(e.target.value)}
          placeholder="Buscar por alias o correo..."
          aria-label="Buscar jugador por alias o correo"
          style={{
            width: "100%",
            boxSizing: "border-box",
            padding: "0.75rem",
            marginBottom: "1rem",
            borderRadius: "8px",
            border: "1px solid #3b82f6",
            background: "#121019",
            color: "#fff",
            outline: "none",
          }}
        />

        {jugadoresFiltrados.length === 0 ? (
          <p style={{ color: "#9ca3af" }}>
            {jugadores.length === 0
              ? "No hay jugadores registrados."
              : "No hay jugadores que coincidan con la búsqueda."}
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {jugadoresFiltrados.map((jugador, index) => (
              <div
                key={jugador.id}
                style={{
                  background: "#121019",
                  border: "1px solid #2d2b3b",
                  borderRadius: "8px",
                  padding: "0.75rem",
                  display: "grid",
                  gridTemplateColumns: "30px minmax(0, 1fr) repeat(2, auto)",
                  gap: "0.75rem",
                  alignItems: "center",
                }}
              >
                <strong style={{ color: "#ffd700" }}>#{index + 1}</strong>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ color: "#fff", display: "block", overflowWrap: "anywhere" }}>
                    {jugador.username}
                  </strong>
                  <span style={{ color: "#60a5fa", fontSize: "0.75rem", display: "block", overflowWrap: "anywhere" }}>
                    <TCIcon name="mail" size={13} /> {jugador.email || "Email no registrado"}
                  </span>
                  <span style={{ color: "#9ca3af", fontSize: "0.7rem", display: "block", marginTop: "3px" }}>
                    Registro: {formatearFecha(jugador.creadoEn)}
                  </span>
                  <span style={{ color: "#9ca3af", fontSize: "0.7rem", display: "block", marginTop: "2px" }}>
                    Última visita: {formatearFecha(jugador.ultimaVisita)}
                  </span>
                </div>
                <div style={{ textAlign: "center" }}>
                  <span style={{ color: "#9ca3af", fontSize: "0.65rem", display: "block" }}>Visitas</span>
                  <strong style={{ color: "#60a5fa" }}>{jugador.visitas}</strong>
                </div>
                <div style={{ textAlign: "center" }}>
                  <span style={{ color: "#9ca3af", fontSize: "0.65rem", display: "block" }}>Dispositivo</span>
                  <span>{jugador.device === "mobile" ? <TCIcon name="mobile" size={16} /> : jugador.device === "desktop" ? <TCIcon name="desktop" size={16} /> : "—"}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setJugadorExpandido(
                      jugadorExpandido === jugador.id ? null : jugador.id
                    )
                  }
                  aria-expanded={jugadorExpandido === jugador.id}
                  style={{
                    gridColumn: "2 / -1",
                    justifySelf: "start",
                    padding: "0.45rem 0.7rem",
                    borderRadius: "6px",
                    border: "1px solid #3b82f6",
                    background: "rgba(27, 95, 168, 0.25)",
                    color: "#bfdbfe",
                    cursor: "pointer",
                    fontWeight: "bold",
                    fontSize: "0.75rem",
                  }}
                >
                  {jugadorExpandido === jugador.id
                    ? "▲ Ocultar actividad"
                    : <><TCIcon name="chart" size={14} /> Ver actividad</>}
                </button>
                {jugadorExpandido === jugador.id && (
                  <div
                    style={{
                      gridColumn: "1 / -1",
                      borderTop: "1px solid #2d2b3b",
                      paddingTop: "0.75rem",
                      marginTop: "0.25rem",
                    }}
                  >
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
                        gap: "0.5rem",
                        marginBottom: "0.75rem",
                      }}
                    >
                      <div style={{ background: "#1b1a25", borderRadius: "6px", padding: "0.6rem" }}>
                        <span style={{ color: "#9ca3af", fontSize: "0.7rem", display: "block" }}>Tiempo acumulado</span>
                        <strong style={{ color: "#ffd700" }}>{formatearDuracion(jugador.tiempo)}</strong>
                      </div>
                      <div style={{ background: "#1b1a25", borderRadius: "6px", padding: "0.6rem" }}>
                        <span style={{ color: "#9ca3af", fontSize: "0.7rem", display: "block" }}>Sesiones registradas</span>
                        <strong style={{ color: "#60a5fa" }}>{jugador.visitas}</strong>
                      </div>
                    </div>
                    {visitas
                      .filter((visita) => visita.user_id === jugador.id)
                      .sort(
                        (a, b) =>
                          new Date(b.started_at || b.created_at) -
                          new Date(a.started_at || a.created_at)
                      ).length === 0 ? (
                        <p style={{ color: "#9ca3af", fontSize: "0.8rem", marginBottom: 0 }}>
                          Este jugador todavía no tiene visitas registradas.
                        </p>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                          {visitas
                            .filter((visita) => visita.user_id === jugador.id)
                            .sort(
                              (a, b) =>
                                new Date(b.started_at || b.created_at) -
                                new Date(a.started_at || a.created_at)
                            )
                            .map((visita) => (
                              <div
                                key={visita.id}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  flexWrap: "wrap",
                                  gap: "0.5rem",
                                  padding: "0.6rem",
                                  borderRadius: "6px",
                                  background: "#121019",
                                }}
                              >
                                <div>
                                  <span style={{ color: "#d1d5db", display: "block", fontSize: "0.78rem" }}>
                                    <TCIcon name="calendar" size={13} /> {formatearFecha(visita.started_at || visita.created_at)}
                                  </span>
                                  <span style={{ color: "#9ca3af", fontSize: "0.7rem" }}>
                                    Última actividad: {formatearFecha(visita.last_seen_at)}
                                  </span>
                                </div>
                                <div style={{ textAlign: "right" }}>
                                  <span style={{ color: "#60a5fa", display: "block", fontSize: "0.75rem" }}>
                                    {visita.device === "mobile" ? <><TCIcon name="mobile" size={13} /> Móvil</> : visita.device === "desktop" ? <><TCIcon name="desktop" size={13} /> PC</> : "Dispositivo —"}
                                  </span>
                                  <span style={{ color: "#9ca3af", fontSize: "0.7rem" }}>
                                    Duración: {formatearDuracion(visita.duration_seconds)}
                                  </span>
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ACTIVIDAD RECIENTE */}

      <div className="cr-card" style={{ marginBottom: "1rem" }}>
        <h3 style={{ color: "#fff", marginTop: 0, marginBottom: "1rem" }}>
          <TCIcon name="bolt" /> Quiénes están conectados
        </h3>
        <p style={{ color: "#9ca3af", fontSize: "0.75rem", marginTop: "-0.5rem" }}>
          Actividad registrada durante los últimos 5 minutos.
        </p>

        {sesionesActivas.length === 0 ? (
          <p style={{ color: "#9ca3af" }}>No hay actividad reciente registrada.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {sesionesActivas.map((visita) => (
              <div
                key={visita.user_id || visita.id}
                style={{
                  background: "#121019",
                  border: "1px solid #2d2b3b",
                  borderRadius: "8px",
                  padding: "0.75rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <strong style={{ color: "#fff", display: "block" }}>
                    {visita.username || "Visitante anónimo"}
                  </strong>
                  <span style={{ color: "#9ca3af", fontSize: "0.75rem" }}>
                    {visita.email || (visita.user_id ? "Email no registrado" : "Sin iniciar sesión")}
                  </span>
                </div>
                <span style={{ color: "#34d399", fontSize: "0.75rem" }}>
                  ● Activo · {formatearFecha(visita.last_seen_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* HISTORIAL DE VISITAS POR FECHA */}

      <div className="cr-card">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            flexWrap: "wrap",
            marginBottom: "1rem",
          }}
        >
          <h3 style={{ color: "#fff", margin: 0 }}>
            <TCIcon name="calendar" /> Historial de visitas ({visitasFechaSeleccionada.length})
          </h3>
          <label style={{ color: "#d1d5db", fontSize: "0.8rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
            Fecha:
            <input
              type="date"
              value={fechaFiltroVisitas}
              onChange={(e) => setFechaFiltroVisitas(e.target.value)}
              aria-label="Filtrar historial por fecha"
              style={{
                padding: "0.5rem",
                borderRadius: "6px",
                border: "1px solid #3b82f6",
                background: "#121019",
                color: "#fff",
                colorScheme: "dark",
              }}
            />
          </label>
        </div>

        {visitasFechaSeleccionada.length === 0 ? (
          <p style={{ color: "#9ca3af" }}>No hay visitas registradas para esta fecha.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {visitasFechaSeleccionada.map((visita) => (
              <div
                key={visita.id}
                style={{
                  background: "#121019",
                  border: "1px solid #2d2b3b",
                  borderRadius: "8px",
                  padding: "0.75rem",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <strong style={{ color: "#fff", display: "block" }}>
                    {visita.username || "Visitante anónimo"}
                  </strong>
                  <span style={{ color: "#9ca3af", fontSize: "0.75rem", overflowWrap: "anywhere" }}>
                    {visita.email || (visita.user_id ? "Email no registrado" : "Sin iniciar sesión")}
                  </span>
                </div>
                <div style={{ textAlign: "right" }}>
                  <span style={{ color: "#60a5fa", fontSize: "0.75rem", display: "block" }}>
                    {formatearFecha(visita.started_at || visita.created_at)}
                  </span>
                  <span style={{ color: "#9ca3af", fontSize: "0.7rem" }}>
                    {visita.device === "mobile" ? <><TCIcon name="mobile" size={13} /> Móvil</> : visita.device === "desktop" ? <><TCIcon name="desktop" size={13} /> PC</> : "Dispositivo desconocido"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function FefutinVisitorPromoCarousel() {
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);

  const slides = [
    {
      eyebrow: "FEFUTIN · TODO EN UN LUGAR",
      title: "SEGUÍ CADA COMPETENCIA",
      description: "Consultá torneos, fixtures, resultados y tablas desde una sola app.",
      symbol: "⚽",
      accent: "red",
      footer: "TORNEOS · FIXTURES · RESULTADOS",
    },
    {
      eyebrow: "EL GOL TIENE SU LUGAR",
      title: "TABLA DE GOLEADORES",
      description: "Descubrí cómo se vive la emoción del gol en nuestras competencias.",
      symbol: "🥅",
      accent: "gold",
      footer: "ESTADÍSTICAS DE COMPETENCIA",
    },
    {
      eyebrow: "UNA GRAN FAMILIA",
      title: "MÁS DE 50 CLUBES",
      description: "Clubes y comunidades unidos por la pasión y el crecimiento del fútbol.",
      symbol: "🛡️",
      accent: "white",
      footer: "MÁS CLUBES · MÁS ENCUENTROS · MÁS PASIÓN",
    },
    {
      eyebrow: "PASIÓN, FORMACIÓN Y COMPETENCIA",
      title: "HISTORIA QUE NOS RESPALDA",
      description: "Una trayectoria que nos impulsa a seguir construyendo competencia permanente.",
      symbol: "🏆",
      accent: "red",
      footer: "TRADICIÓN QUE SIGUE EN JUEGO",
    },
  ];

  useEffect(() => {
    if (paused) return undefined;
    const timer = window.setInterval(() => {
      setActiveSlide((current) => (current + 1) % slides.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [paused, slides.length]);

  const moveSlide = (direction) => {
    setActiveSlide((current) => (current + direction + slides.length) % slides.length);
  };

  return (
    <section
      className="fefutin-visitor-promo"
      aria-label="Conocé FEFUTIN"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setPaused(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setPaused(false);
      }}
    >
      <style>{`
        .fefutin-visitor-promo{position:relative;width:100%;margin:1.15rem 0 1.35rem;overflow:hidden;border:1px solid rgba(255,0,0,.8);border-radius:18px;background:linear-gradient(135deg,#10131a 0%,#171c27 65%,#ff0000 100%);box-shadow:0 12px 28px rgba(0,0,0,.24);color:#fff}
        .fefutin-visitor-promo-head{display:flex;align-items:center;justify-content:space-between;gap:.7rem;padding:.8rem 1rem .25rem}
        .fefutin-visitor-promo-label{font-size:.67rem;font-weight:900;letter-spacing:.16em;color:#ff0000}
        .fefutin-visitor-promo-controls{display:flex;gap:.4rem}
        .fefutin-visitor-promo-controls button{width:31px;height:31px;display:grid;place-items:center;padding:0;border:1px solid rgba(255,255,255,.3);border-radius:50%;background:#202632;color:#fff;font-size:1.1rem;cursor:pointer}
        .fefutin-visitor-promo-controls button:hover,.fefutin-visitor-promo-controls button:focus-visible{background:#ff0000;border-color:#fff;outline:none}
        .fefutin-visitor-promo-window{overflow:hidden}
        .fefutin-visitor-promo-track{display:flex;transition:transform 650ms cubic-bezier(.22,.75,.25,1);will-change:transform}
        .fefutin-visitor-promo-slide{position:relative;box-sizing:border-box;flex:0 0 100%;min-width:0;min-height:205px;display:grid;grid-template-columns:minmax(0,1fr) 112px;align-items:center;gap:1rem;padding:1.2rem 1.25rem 1.1rem}
        .fefutin-visitor-promo-slide:before{content:"";position:absolute;inset:auto -35px -80px auto;width:210px;height:210px;border:1px solid rgba(255,255,255,.08);border-radius:50%;pointer-events:none}
        .fefutin-visitor-promo-copy{position:relative;z-index:1;min-width:0}
        .fefutin-visitor-promo-eyebrow{display:block;margin-bottom:.45rem;color:#ff0000;font-size:.66rem;font-weight:900;letter-spacing:.11em}
        .fefutin-visitor-promo-title{display:block;margin:0;color:#fff;font-size:clamp(1.05rem,3.5vw,1.55rem);font-weight:1000;line-height:1.12;letter-spacing:.015em}
        .fefutin-visitor-promo-description{max-width:490px;margin:.55rem 0 0;color:#e5e7eb;font-size:.83rem;line-height:1.5}
        .fefutin-visitor-promo-footer{display:block;margin-top:.85rem;color:#ff0000;font-size:.61rem;font-weight:900;letter-spacing:.09em}
        .fefutin-visitor-promo-art{position:relative;z-index:1;width:104px;height:104px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.35);border-radius:24px;background:linear-gradient(145deg,rgba(255,0,0,.9),rgba(23,28,39,.96));box-shadow:0 10px 22px rgba(0,0,0,.3);font-size:3.15rem;transform:rotate(4deg)}
        .fefutin-visitor-promo-slide[data-accent="gold"] .fefutin-visitor-promo-art{background:linear-gradient(145deg,#6d4b12,#171c27);border-color:#e9c46a}
        .fefutin-visitor-promo-slide[data-accent="white"] .fefutin-visitor-promo-art{background:linear-gradient(145deg,#f8fafc,#9ca3af);color:#171c27;border-color:#fff}
        .fefutin-visitor-promo-bottom{display:flex;align-items:center;justify-content:center;gap:.42rem;padding:0 1rem .85rem}
        .fefutin-visitor-promo-dot{width:7px;height:7px;padding:0;border:0;border-radius:99px;background:#6b7280;cursor:pointer;transition:width 250ms ease,background 250ms ease}
        .fefutin-visitor-promo-dot[aria-current="true"]{width:23px;background:#ff0000}
        .fefutin-visitor-promo-dot:focus-visible{outline:2px solid #fff;outline-offset:3px}
        @media(max-width:480px){.fefutin-visitor-promo-slide{min-height:190px;grid-template-columns:minmax(0,1fr) 78px;gap:.6rem;padding:1rem .85rem}.fefutin-visitor-promo-art{width:72px;height:72px;border-radius:18px;font-size:2.35rem}.fefutin-visitor-promo-title{font-size:1.05rem}.fefutin-visitor-promo-description{font-size:.75rem}.fefutin-visitor-promo-footer{font-size:.55rem;line-height:1.35}.fefutin-visitor-promo-head{padding:.7rem .8rem .15rem}}
        @media(prefers-reduced-motion:reduce){.fefutin-visitor-promo-track,.fefutin-visitor-promo-dot{transition:none}}
      `}</style>
      <div className="fefutin-visitor-promo-head">
        <span className="fefutin-visitor-promo-label">DESCUBRÍ FEFUTIN</span>
        <div className="fefutin-visitor-promo-controls" aria-label="Controles del carrusel">
          <button type="button" onClick={() => moveSlide(-1)} aria-label="Card anterior">‹</button>
          <button type="button" onClick={() => moveSlide(1)} aria-label="Card siguiente">›</button>
        </div>
      </div>
      <div className="fefutin-visitor-promo-window" aria-live="off">
        <div className="fefutin-visitor-promo-track" style={{ transform: `translateX(-${activeSlide * 100}%)` }}>
          {slides.map((slide, index) => (
            <article className="fefutin-visitor-promo-slide" data-accent={slide.accent} key={slide.title} aria-hidden={activeSlide !== index}>
              <div className="fefutin-visitor-promo-copy">
                <span className="fefutin-visitor-promo-eyebrow">{slide.eyebrow}</span>
                <h3 className="fefutin-visitor-promo-title">{slide.title}</h3>
                <p className="fefutin-visitor-promo-description">{slide.description}</p>
                <span className="fefutin-visitor-promo-footer">{slide.footer}</span>
              </div>
              <div className="fefutin-visitor-promo-art" aria-hidden="true">{slide.symbol}</div>
            </article>
          ))}
        </div>
      </div>
      <div className="fefutin-visitor-promo-bottom" aria-label="Seleccionar card">
        {slides.map((slide, index) => (
          <button
            type="button"
            className="fefutin-visitor-promo-dot"
            key={slide.title}
            aria-label={`Mostrar card ${index + 1}: ${slide.title}`}
            aria-current={activeSlide === index ? "true" : "false"}
            onClick={() => setActiveSlide(index)}
          />
        ))}
      </div>
    </section>
  );
}

export function TournamenSportApp() {
  const {
    notice,
    showNotice,
    clearNotice,
    confirmation,
    confirmTournament,
    resolveConfirmation,
  } = useTournamentNotice();
  const [currentUser, setCurrentUser] = useState(null);
  const [refereeCarnetComplete, setRefereeCarnetComplete] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [pendingAccessRequests, setPendingAccessRequests] = useState([]);
  const [pendingPlayerApprovalsCount, setPendingPlayerApprovalsCount] = useState(0);
  const [pendingClubTournamentRequestsCount, setPendingClubTournamentRequestsCount] = useState(0);
  const [loadingAccessRequests, setLoadingAccessRequests] = useState(false);
  const [accessActionError, setAccessActionError] = useState("");
  const [processingAccessId, setProcessingAccessId] = useState(null);
  const [activeClubs, setActiveClubs] = useState([]);
  const [loadingActiveClubs, setLoadingActiveClubs] = useState(false);
  const [managedClubs, setManagedClubs] = useState([]);
  const [loadingManagedClubs, setLoadingManagedClubs] = useState(false);
  const [updatingClubStatusId, setUpdatingClubStatusId] = useState(null);
  const [activeInstitutionalUsers, setActiveInstitutionalUsers] = useState([]);
  const [loadingInstitutionalUsers, setLoadingInstitutionalUsers] = useState(false);
  const [deactivatingInstitutionalUserId, setDeactivatingInstitutionalUserId] = useState(null);
  const [removingClubTournamentId, setRemovingClubTournamentId] = useState(null);
  const [activeReferees, setActiveReferees] = useState([]);
  const [loadingActiveReferees, setLoadingActiveReferees] = useState(false);
  const [deactivatingRefereeId, setDeactivatingRefereeId] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [authInput, setAuthInput] = useState({ email: "", password: "" });
  const [authMode, setAuthMode] = useState("login");
  const [registerInput, setRegisterInput] = useState({ username: "", requestedRole: "arbitro" });
  const [activeView, setActiveView] = useState(() => {
    try { return sessionStorage.getItem("fefutin_last_view") || "home"; } catch { return "home"; }
  });
  const [autoGenerateFefutinTransfer, setAutoGenerateFefutinTransfer] = useState(false);
  const [managementInboxTab, setManagementInboxTab] = useState(null);
  const [showWhoWeAre, setShowWhoWeAre] = useState(false);
  const [showWelcome, setShowWelcome] = useState(() => { try { return sessionStorage.getItem("fefutin_welcome_seen") !== "1"; } catch { return true; } });
  
  const [activeTournament, setActiveTournament] = useState(() => { try { const saved = sessionStorage.getItem("fefutin_last_tournament"); return saved ? JSON.parse(saved) : null; } catch { return null; } });
  const [refereeMatchToOpen, setRefereeMatchToOpen] = useState(null);
  const [normalizedMatchToOpen, setNormalizedMatchToOpen] = useState(null);
  const [normalizedMatchReturnView, setNormalizedMatchReturnView] = useState("referee-designations");
  const [normalizedRefereeJourneyRows, setNormalizedRefereeJourneyRows] = useState([]);
  const [fefutinTurnsForActiveTournament, setFefutinTurnsForActiveTournament] = useState([]);
  const [activeFefutinTurn, setActiveFefutinTurn] = useState(null);
  const [topScorersReturnView, setTopScorersReturnView] = useState("groups");
  const [fefutinTournamentClubs, setFefutinTournamentClubs] = useState([]);
  const [referenteParticipations, setReferenteParticipations] = useState([]);
  const [operationalReferenteClub, setOperationalReferenteClub] = useState(null);
  const [referenteNormalizedNextJourneys, setReferenteNormalizedNextJourneys] = useState([]);
  const [loadingReferenteNextJourneys, setLoadingReferenteNextJourneys] = useState(false);
  const [referenteNextJourneysError, setReferenteNextJourneysError] = useState("");
  const [referenteOpenJourneyId, setReferenteOpenJourneyId] = useState(null);
  const [referenteSheetCategoryFilter, setReferenteSheetCategoryFilter] = useState("Todas");
  const [loadingFefutinTournamentClubs, setLoadingFefutinTournamentClubs] = useState(false);
  const [showChampionCard, setShowChampionCard] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [tournaments, setTournaments] = useState([]);
  const [tournamentCategoryFilter, setTournamentCategoryFilter] = useState("Todas");
  const [tournamentDivisionFilter, setTournamentDivisionFilter] = useState("Todas");
  const [activeDivisionTournamentIndex, setActiveDivisionTournamentIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [editingTournament, setEditingTournament] = useState(false);
  const [deletingTournamentId, setDeletingTournamentId] = useState(null);
  const [registeredProfiles, setRegisteredProfiles] = useState([]);
  const [loadingRegisteredProfiles, setLoadingRegisteredProfiles] = useState(false);
  const [registeredProfilesSearch, setRegisteredProfilesSearch] = useState("");
  const [selectedRegisteredProfileIds, setSelectedRegisteredProfileIds] = useState([]);
  // Recordar la pantalla y el torneo abierto durante la sesión del navegador.
  useEffect(() => {
    if (!authReady) return;
    try {
      sessionStorage.setItem("fefutin_last_view", activeView || "home");
      if (activeTournament) sessionStorage.setItem("fefutin_last_tournament", JSON.stringify(activeTournament));
      else sessionStorage.removeItem("fefutin_last_tournament");
    } catch (error) {
      console.warn("No se pudo guardar la última pantalla de FEFUTIN:", error);
    }
  }, [authReady, activeView, activeTournament]);

  const isOperationalReferente = currentUser?.operationalMode === "referente";

  useEffect(() => {
    let cancelled = false;
    const loadOperationalReferenteClub = async () => {
      if (!isOperationalReferente || !currentUser?.clubId) {
        setOperationalReferenteClub(null);
        return;
      }
      const { data, error } = await supabase
        .from("fefutin_clubs")
        .select("id, name, logo_path")
        .eq("id", currentUser.clubId)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        console.error("No se pudo cargar el club del referente invitado:", error);
        setOperationalReferenteClub(null);
        return;
      }
      setOperationalReferenteClub(data || null);
    };
    loadOperationalReferenteClub();
    return () => { cancelled = true; };
  }, [isOperationalReferente, currentUser?.clubId]);

  const isAdmin = currentUser?.role === "admin" && !isOperationalReferente;
  const isDirectivo = currentUser?.role === "directivo" && !isOperationalReferente;
  const isArbitro = currentUser?.role === "arbitro" && !isOperationalReferente;
  const isPendingReferee = currentUser?.role === "visitante" && currentUser?.requestedRole === "arbitro" && currentUser?.approvalStatus === "pendiente";
  useEffect(() => {
    let active = true;
    if (!isArbitro || !currentUser?.id) {
      setRefereeCarnetComplete(null);
      return () => { active = false; };
    }
    setRefereeCarnetComplete(null);
    supabase.rpc("get_fefutin_referee_carnets").then(({ data, error }) => {
      if (!active) return;
      if (error) {
        console.error("No se pudo verificar la ficha del árbitro:", error);
        setRefereeCarnetComplete(false);
        setActiveView("referee-carnets");
        return;
      }
      const carnet = (data || []).find((item) => item.id === currentUser.id);
      const complete = Boolean(
        carnet?.first_name && carnet?.last_name && carnet?.locality &&
        carnet?.birth_date && carnet?.photo_path && carnet?.referee_number
      );
      setRefereeCarnetComplete(complete);
      if (!complete) setActiveView("referee-carnets");
    });
    return () => { active = false; };
  }, [isArbitro, currentUser?.id]);

  useEffect(() => {
    if (isArbitro && refereeCarnetComplete === false && activeView !== "referee-carnets") {
      setActiveView("referee-carnets");
      setActiveTournament(null);
    }
  }, [isArbitro, refereeCarnetComplete, activeView]);


  const isReferente = isOperationalReferente || currentUser?.role === "referente";
  const isPublicVisitor = !currentUser || (currentUser?.role === "visitante" && !isOperationalReferente);

  // También cubre al visitante público sin sesión: una URL de retorno de pago
  // no debe dejarlo en una pantalla privada ni caer por defecto en Playoffs.
  useEffect(() => {
    // El visitante puede recorrer únicamente las pantallas públicas de torneos.
    // No se lo debe devolver al inicio al abrir una división sin tener aún
    // un torneo seleccionado; las vistas privadas siguen protegidas abajo.
    const publicTournamentViews = [
      "division-tournaments",
      "fefutin-turns",
      "fefutin-turn-competition",
      "groups",
      "playoffs",
    ];
    if (
      !authReady ||
      !isPublicVisitor ||
      activeTournament ||
      activeView === "home" ||
      activeView === "admin-login" ||
      publicTournamentViews.includes(activeView)
    ) return;
    setActiveView("home");
  }, [authReady, isPublicVisitor, activeTournament, activeView]);
  const canAccessClubManagement =
    isAdmin || isDirectivo ||
    (isReferente && currentUser?.approvalStatus === "aprobado");
  const canManageTournaments = isAdmin || isDirectivo;
  const canViewStatistics = isAdmin;
  const canViewRefereeStats = isAdmin || isDirectivo || isArbitro;
  const canDeleteTournaments = isAdmin || isDirectivo;
  const canManageAccess = isAdmin || isDirectivo;
  const pendingClubApprovalsCount = managedClubs.filter((club) => !club.is_active).length;
  const pendingNotificationCount = pendingAccessRequests.length + pendingPlayerApprovalsCount + pendingClubTournamentRequestsCount + pendingClubApprovalsCount;
  const [catalogSeeded, setCatalogSeeded] = useState(false);

  useEffect(() => {
    let active = true;
    if (!isArbitro || !currentUser?.id) {
      setNormalizedRefereeJourneyRows([]);
      return () => { active = false; };
    }
    supabase.rpc("get_fefutin_referee_journeys").then(({ data, error }) => {
      if (!active) return;
      if (error) {
        console.error("No se pudieron cargar las jornadas normalizadas del árbitro:", error);
        setNormalizedRefereeJourneyRows([]);
        return;
      }
      setNormalizedRefereeJourneyRows(data || []);
    });
    return () => { active = false; };
  }, [isArbitro, currentUser?.id]);

  const saveTeamsToCatalog = async (teams) => {
    const uniqueTeams = [...new Map(
      (teams || [])
        .map((name) => String(name || "").trim())
        .filter(Boolean)
        .map((name) => [name.toLocaleLowerCase("es"), name])
    ).values()];

    if (!uniqueTeams.length) return null;

    const { error } = await supabase
      .from("teams_catalog")
      .upsert(
        uniqueTeams.map((name) => ({ name })),
        { onConflict: "normalized_name", ignoreDuplicates: true }
      );

    if (error) console.error("No se pudo actualizar el catálogo histórico de equipos:", error);
    return error;
  };

  useEffect(() => {
    if (!isAdmin || catalogSeeded || !tournaments.length) return;

    const historicalTeams = tournaments.flatMap((tournament) =>
      (Array.isArray(tournament?.groups) ? tournament.groups : []).flatMap((group) =>
        Array.isArray(group?.teams) ? group.teams : []
      )
    );

    if (!historicalTeams.length) {
      setCatalogSeeded(true);
      return;
    }

    saveTeamsToCatalog(historicalTeams).then((error) => {
      if (!error) setCatalogSeeded(true);
    });
  }, [isAdmin, tournaments, catalogSeeded]);

  useEffect(() => {
    if (!authReady) return;
    if (!canManageAccess && activeView === "access-requests") setActiveView("home");
    if ((!canManageTournaments && ["create", "edit", "join"].includes(activeView)) ||
        (!canViewStatistics && activeView === "stats") ||
        (!canViewRefereeStats && activeView === "referee-stats") ||
        (!canAccessClubManagement && ["referente-inscripcion", "referente-equipos", "referente-torneos", "referente-solicitar-torneo"].includes(activeView)) ||
        (!(isArbitro || isPendingReferee) && activeView === "referee-carnets") ||
        (!canManageAccess && activeView === "referee-carnet-directory") ||
        (!canManageAccess && activeView === "sheet-archive")) {
      setActiveView("home");
      setActiveTournament(null);
    }
  }, [authReady, isAdmin, canManageTournaments, canViewStatistics, canViewRefereeStats, canManageAccess, canAccessClubManagement, isArbitro, isPendingReferee, activeView]);

  useEffect(() => {
    document.documentElement.dataset.tcTheme = "clash";
    document.body.dataset.tcTheme = "clash";
    try {
      localStorage.removeItem("tc_visual_theme");
    } catch {
      // El tema Clash queda como opción fija aunque el almacenamiento esté bloqueado.
    }
  }, []);

  // =========================================================
  // RECUPERAR SESIÓN
  // =========================================================

  useEffect(() => {
    let mounted = true;

    const loadCurrentUser = async () => {
      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();

      if (error) {
        console.error("Error al recuperar sesión:", error);
        if (mounted) setAuthReady(true);
        return;
      }

      if (!session?.user) {
        if (mounted) {
          setCurrentUser(null);
          setAuthReady(true);
        }
        return;
      }

      const user = await buildCurrentUser(session.user);

      if (!user) {
        if (mounted) {
          setCurrentUser(null);
          setAuthReady(true);
        }
        await supabase.auth.signOut();
        return;
      }

      if (mounted) {
        setCurrentUser(user);
        setAuthReady(true);
      }
    };

    loadCurrentUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // La carga inicial ya la resuelve getSession() y el inicio de sesión
      // lo resuelve handleAuthSubmit(). Evitamos ejecutar buildCurrentUser()
      // dos veces en paralelo para esos mismos eventos.
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") return;

      if (!session?.user) {
        if (mounted) {
          setCurrentUser(null);
          setAuthReady(true);
        }
        return;
      }

      // No ejecutar consultas a Supabase dentro de onAuthStateChange:
      // el callback se dispara mientras el cliente gestiona el bloqueo de auth.
      // Diferimos la carga del perfil para evitar bloquear el inicio/cambio de sesión.
      const authUser = session.user;
      setTimeout(async () => {
        if (!mounted) return;

        const user = await buildCurrentUser(authUser);
        if (mounted) {
          setCurrentUser(user);
          setAuthReady(true);
        }
        if (!user && mounted) await supabase.auth.signOut();
      }, 0);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const buildCurrentUser = async (authUser) => {
    if (!authUser) return null;

    const operatorToken = (() => { try { return sessionStorage.getItem("fefutin_referente_session"); } catch { return null; } })();
    const [{ data: profile, error: profileError }, { data: accessRows, error: accessError }, { data: referenteRows, error: referenteError }, { data: operatorRows, error: operatorError }] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, username, email, club_id")
        .eq("id", authUser.id)
        .maybeSingle(),
      supabase.rpc("get_my_fefutin_access"),
      supabase.from("fefutin_club_referentes")
        .select("club_id")
        .eq("user_id", authUser.id)
        .eq("status", "activo")
        .order("linked_at", { ascending: false }),
      operatorToken
        ? supabase.rpc("fefutin_validate_club_referente_session", { p_session_token: operatorToken })
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (profileError || accessError || referenteError || operatorError) {
      console.error("Error al obtener perfil o permisos:", { profileError, accessError, referenteError, operatorError });
      return null;
    }

    const access = Array.isArray(accessRows) ? accessRows[0] : null;
    const operator = Array.isArray(operatorRows) ? operatorRows[0] : null;
    if (operatorToken && !operator) {
      try { sessionStorage.removeItem("fefutin_referente_session"); sessionStorage.removeItem("fefutin_referente_person"); setFefutinOperatorSession(null); } catch {}
    }
    if (!profile || !access || access.approval_status === "baja" || access.deactivated_at) {
      return null;
    }

    return {
      id: authUser.id,
      username: profile.username || authUser.user_metadata?.username || "Jugador",
      email: authUser.email || profile.email || "",
      clubId: operator?.club_id || referenteRows?.[0]?.club_id || profile.club_id || null,
      referenteClubIds: (referenteRows || []).map((row) => row.club_id),
      operationalMode: operator ? "referente" : null,
      operationalPersonId: operator?.person_id || null,
      operationalAlias: operator?.alias || null,
      operationalFullName: operator?.full_name || null,
      globalRole: access.role || "visitante",
      role: operator ? "referente" : (access.role || "visitante"),
      requestedRole: access.requested_role || null,
      approvalStatus: operator ? "aprobado" : (access.approval_status || "aprobado"),
      approvedAt: access.approved_at || null,
    };
  };

  useEffect(() => {
    if (canManageAccess) {
      loadActiveReferees();
      loadActiveClubs();
      loadManagedClubs();
      loadActiveInstitutionalUsers();
    } else {
      setActiveReferees([]);
      setActiveClubs([]);
      setManagedClubs([]);
      setActiveInstitutionalUsers([]);
    }
  }, [canManageAccess, currentUser?.id]);

  useEffect(() => {
    if (!canManageAccess) {
      setPendingAccessRequests([]);
      setPendingPlayerApprovalsCount(0);
      setPendingClubTournamentRequestsCount(0);
      return;
    }

    // El buzón de Admin tiene sus propias consultas. Pausamos el sondeo
    // del resumen mientras está abierto para no duplicar la carga de jugadores.
    if (activeView === "access-requests") return;

    let cancelled = false;
    const loadPendingOverview = async () => {
      if (!cancelled) await Promise.all([refreshPendingRequests(), loadManagedClubs()]);
    };

    loadPendingOverview();
    const intervalId = window.setInterval(loadPendingOverview, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [canManageAccess, currentUser?.id, activeView]);

  const loadActiveClubs = async () => {
    if (!canManageAccess) return;
    setLoadingActiveClubs(true);
    const { data, error } = await supabase.rpc("get_fefutin_active_clubs");
    if (error) {
      console.error("Error al cargar clubes habilitados:", error);
      setAccessActionError(error.message || "No se pudieron cargar los clubes habilitados.");
    } else setActiveClubs(data || []);
    setLoadingActiveClubs(false);
  };

  const loadManagedClubs = async () => {
    if (!canManageAccess) return [];
    setLoadingManagedClubs(true);
    const { data, error } = await supabase.rpc("get_fefutin_club_management_list");
    if (error) {
      console.error("Error al cargar el registro de clubes:", error);
      setAccessActionError(error.message || "No se pudo cargar el registro de clubes.");
      setLoadingManagedClubs(false);
      return [];
    }
    const clubs = data || [];
    setManagedClubs(clubs);
    setLoadingManagedClubs(false);
    return clubs;
  };

  const handleToggleClubActive = async (club) => {
    if (!canManageAccess || !club?.club_id || updatingClubStatusId) return;
    const nextStatus = !club.is_active;
    const prompt = nextStatus
      ? `¿Aprobar y habilitar el club ${club.club_name}? A partir de ese momento aparecerá en Ficha de equipos para la gestión de jugadores y categorías.`
      : `¿Dar de baja el club ${club.club_name}? No se borrará ningún dato. Primero deben retirarse sus participaciones activas desde Torneos.`;
    if (!window.confirm(prompt)) return;
    setUpdatingClubStatusId(club.club_id);
    const { error } = await supabase.rpc("set_fefutin_club_active", {
      p_club_id: club.club_id,
      p_is_active: nextStatus,
    });
    if (error) {
      setAccessActionError(error.message || "No se pudo actualizar el estado del club.");
    } else {
      await Promise.all([loadManagedClubs(), loadActiveClubs()]);
      showNotice(nextStatus
        ? `${club.club_name} volvió a estar activo.`
        : `${club.club_name} fue dado de baja. Su historial quedó conservado.`);
    }
    setUpdatingClubStatusId(null);
  };

  const loadActiveInstitutionalUsers = async () => {
    if (!canManageAccess) return;
    setLoadingInstitutionalUsers(true);
    const { data, error } = await supabase.rpc("get_fefutin_active_institutional_users");
    if (error) {
      console.error("Error al cargar funciones institucionales:", error);
      setAccessActionError(error.message || "No se pudieron cargar referentes y directivos.");
    } else {
      setActiveInstitutionalUsers(data || []);
    }
    setLoadingInstitutionalUsers(false);
  };

  const [resettingRefereeId, setResettingRefereeId] = useState(null);

  const handleDeactivateInstitutionalUser = async (user) => {
    if (!canManageAccess || !user?.user_id || deactivatingInstitutionalUserId) return;
    const roleLabel = user.role === "directivo" ? "directivo" : "referente";
    const displayName = user.username || user.email || "esta cuenta";
    if (!window.confirm(`¿Dar de baja a ${roleLabel} ${displayName}? Se conservarán el club y todo su historial, pero la cuenta ya no podrá ingresar.`)) return;
    setDeactivatingInstitutionalUserId(user.user_id);
    const { error } = await supabase.rpc("deactivate_fefutin_institutional_user", { p_user_id: user.user_id });
    if (error) {
      setAccessActionError(error.message || "No se pudo dar de baja la cuenta.");
    } else {
      await Promise.all([loadActiveInstitutionalUsers(), loadActiveClubs(), loadManagedClubs(), refreshPendingRequests()]);
      showNotice(`${displayName} fue dado de baja. El historial quedó conservado.`);
    }
    setDeactivatingInstitutionalUserId(null);
  };

  const handleResetRefereeCarnet = async (referee) => {
    if (!canManageAccess || !referee?.id || resettingRefereeId) return;
    if (!window.confirm(`¿Borrar la ficha, matrícula y fotografía de ${referee.username || referee.email}? La cuenta seguirá activa y podrá completar sus datos nuevamente.`)) return;
    setResettingRefereeId(referee.id);
    const { data, error } = await supabase.functions.invoke("delete-fefutin-entity", {
      body: { entity_type: "referee_carnet", entity_id: referee.id },
    });
    if (error || !data?.success) {
      setAccessActionError(error?.message || data?.error || "No se pudo borrar la ficha del árbitro.");
    } else {
      await loadActiveReferees();
      showNotice(data.cleanup_errors?.length
        ? "La ficha y el carnet se eliminaron, pero no se pudo borrar la fotografía. Administración debe revisar Storage."
        : "Ficha, carnet y fotografía eliminados. El acceso del árbitro sigue habilitado.");
    }
    setResettingRefereeId(null);
  };

  const handleRemoveClubTournament = async (club, tournament) => {
    if (!canManageAccess || !tournament?.id || removingClubTournamentId) return;
    const confirmado = window.confirm(
      `¿Querés quitar la inscripción de ${club.club_name} en "${tournament.title}"? El club y sus demás torneos seguirán habilitados.`
    );
    if (!confirmado) return;
    setRemovingClubTournamentId(tournament.id);
    const { error } = await supabase.rpc("remove_fefutin_club_tournament", { p_club_tournament_id: tournament.id });
    if (error) setAccessActionError(error.message || "No se pudo quitar la inscripción del torneo.");
    else {
      setAccessActionError("");
      await loadActiveClubs();
      showNotice("La inscripción del club en ese torneo fue quitada. El club continúa habilitado.");
    }
    setRemovingClubTournamentId(null);
  };

  const refreshPendingRequests = async () => {
    if (!canManageAccess) return;
    setLoadingAccessRequests(true);

    const [
      { data: accessRows, error: accessError },
      { data: pendingPlayers, error: pendingPlayersError },
      { data: pendingClubTournamentRequests, error: pendingClubTournamentRequestsError },
      { data: pendingRefereeDetails, error: pendingRefereeDetailsError },
    ] = await Promise.all([
      supabase.rpc("get_fefutin_pending_requests"),
      supabase.rpc("get_fefutin_pending_players"),
      supabase.rpc("fefutin_nuevas_solicitudes_pendientes"),
      supabase.rpc("get_fefutin_pending_referee_details"),
    ]);

    if (accessError) {
      console.error("Error al actualizar solicitudes de acceso:", accessError);
      setAccessActionError(accessError.message || "No se pudieron actualizar las solicitudes.");
    } else {
      const detailsById = new Map((pendingRefereeDetails || []).map((row) => [row.id, row]));
      const enrichedRows = await Promise.all((accessRows || []).map(async (request) => {
        const details = detailsById.get(request.id) || {};
        let photoUrl = "";
        if (details.photo_path) {
          const { data: signedPhoto } = await supabase.storage.from("fefutin-carnets").createSignedUrl(details.photo_path, 300);
          photoUrl = signedPhoto?.signedUrl || "";
        }
        return { ...request, ...details, photo_url: photoUrl };
      }));
      setPendingAccessRequests(enrichedRows);
    }

    if (pendingRefereeDetailsError) {
      console.error("Error al consultar fichas de árbitros pendientes:", pendingRefereeDetailsError);
      setAccessActionError((current) => current || pendingRefereeDetailsError.message || "No se pudieron cargar los datos de los árbitros.");
    }

    if (pendingPlayersError) {
      console.error("Error al consultar altas pendientes de jugadores:", pendingPlayersError);
      setAccessActionError((current) => current || pendingPlayersError.message || "No se pudieron consultar las altas de jugadores.");
      setPendingPlayerApprovalsCount(0);
    } else {
      setPendingPlayerApprovalsCount(Array.isArray(pendingPlayers) ? pendingPlayers.length : 0);
    }

    if (pendingClubTournamentRequestsError) {
      console.error("Error al consultar solicitudes de participación en torneos:", pendingClubTournamentRequestsError);
      setAccessActionError((current) => current || pendingClubTournamentRequestsError.message || "No se pudieron consultar las solicitudes de participación.");
      setPendingClubTournamentRequestsCount(0);
    } else {
      setPendingClubTournamentRequestsCount(Array.isArray(pendingClubTournamentRequests) ? pendingClubTournamentRequests.length : 0);
    }

    if (!accessError && !pendingPlayersError && !pendingClubTournamentRequestsError && !pendingRefereeDetailsError) setAccessActionError("");
    setLoadingAccessRequests(false);
  };

  const loadActiveReferees = async () => {
    if (!canManageAccess) return;
    setLoadingActiveReferees(true);
    const { data, error } = await supabase.rpc("get_fefutin_referee_carnets");
    if (error) {
      console.error("Error al cargar árbitros con ficha completa:", error);
      setAccessActionError(error.message || "No se pudo cargar la lista de árbitros activos.");
    } else {
      setActiveReferees((data || []).filter((item) =>
        item.referee_number && item.first_name && item.last_name &&
        item.locality && item.birth_date && item.photo_path
      ));
    }
    setLoadingActiveReferees(false);
  };

  const handleDeactivateReferee = async (referee) => {
    if (!canManageAccess || !referee?.id || deactivatingRefereeId) return;
    const nombre = referee.username || referee.email || "este árbitro";
    const confirmado = window.confirm(
      `¿Querés dar de baja a ${nombre}? No podrá volver a ingresar, pero se conservarán sus partidos y estadísticas históricas.`
    );
    if (!confirmado) return;

    setDeactivatingRefereeId(referee.id);
    const { error } = await supabase.rpc("deactivate_fefutin_referee", {
      p_user_id: referee.id,
    });

    if (error) {
      console.error("Error al dar de baja al árbitro:", error);
      setAccessActionError(error.message || "No se pudo dar de baja al árbitro.");
      setDeactivatingRefereeId(null);
      return false;
    } else {
      setAccessActionError("");
      await loadActiveReferees();
      showNotice(`✅ ${nombre} fue dado de baja. Su historial quedó conservado.`);
      setDeactivatingRefereeId(null);
      return true;
    }
  };

  const handleAccessDecision = async (userId, decision, request = null) => {
    if (processingAccessId) return;
    setProcessingAccessId(userId);
    setAccessActionError("");
    try {
      const rpcName = decision === "approve" ? "approve_fefutin_access" : "reject_fefutin_access";
      const { error } = await supabase.rpc(rpcName, { p_user_id: userId });
      if (error) throw error;
      await refreshPendingRequests();
      if (decision === "approve" && request?.requested_role === "arbitro") {
        await loadActiveReferees();
        showNotice("Árbitro aprobado. Ya puede ingresar y completar su ficha personal.");
      }
    } catch (error) {
      console.error("Error al procesar solicitud de acceso:", error);
      setAccessActionError(error.message || "No se pudo procesar la solicitud.");
    } finally {
      setProcessingAccessId(null);
    }
  };

  // =========================================================
  // REGISTRAR ACTIVIDAD DE USUARIOS AUTENTICADOS
  // =========================================================

  useEffect(() => {
    // La pantalla de acceso/registro no cuenta como navegación dentro de la app.
    if (!currentUser) return;

    let cancelado = false;

    const obtenerVisitaId = () => {
      let visitaId = sessionStorage.getItem("tournamentclash_visita_id");

      if (!visitaId) {
        visitaId = crypto.randomUUID();
        sessionStorage.setItem("tournamentclash_visita_id", visitaId);
      }

      return visitaId;
    };

    const registrarOAsociarVisita = async () => {
      const visitaId = obtenerVisitaId();
      const device = window.innerWidth <= 768 ? "mobile" : "desktop";
      const ahora = new Date().toISOString();

      const { data: visitaExistente, error: errorBusqueda } = await supabase
        .from("visitas")
        .select("id, user_id, started_at")
        .eq("id", visitaId)
        .maybeSingle();

      if (cancelado) return;

      if (errorBusqueda) {
        console.error("Error al buscar la visita actual:", errorBusqueda);
        return;
      }

      if (!visitaExistente) {
        const { error } = await supabase.from("visitas").insert({
          id: visitaId,
          user_id: currentUser?.id || null,
          username: currentUser?.username || null,
          email: currentUser?.email || null,
          device,
          started_at: ahora,
          last_seen_at: ahora,
          duration_seconds: 0,
        });

        if (error) console.error("Error al registrar visita:", error);
        return;
      }

      const actualizacion = {
        last_seen_at: ahora,
        device,
      };

      if (currentUser) {
        actualizacion.user_id = currentUser.id;
        actualizacion.username = currentUser.username;
        actualizacion.email = currentUser.email || null;
      }

      const { error: errorActualizacion } = await supabase
        .from("visitas")
        .update(actualizacion)
        .eq("id", visitaId);

      if (errorActualizacion) {
        console.error("Error al actualizar la visita:", errorActualizacion);
      }
    };

    const actualizarTiempo = async () => {
      const visitaId = sessionStorage.getItem("tournamentclash_visita_id");
      if (!visitaId) return;

      const { data, error } = await supabase
        .from("visitas")
        .select("started_at")
        .eq("id", visitaId)
        .maybeSingle();

      if (error || !data?.started_at || cancelado) return;

      const inicio = new Date(data.started_at);
      const ahora = new Date();
      const segundos = Math.max(0, Math.floor((ahora - inicio) / 1000));

      const { error: errorActualizacion } = await supabase
        .from("visitas")
        .update({
          last_seen_at: ahora.toISOString(),
          duration_seconds: segundos,
        })
        .eq("id", visitaId);

      if (errorActualizacion) {
        console.error("Error al actualizar tiempo de visita:", errorActualizacion);
      }
    };

    registrarOAsociarVisita();

    const intervalo = setInterval(actualizarTiempo, 30000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        registrarOAsociarVisita();
      } else {
        actualizarTiempo();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelado = true;
      clearInterval(intervalo);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [currentUser]);

  useEffect(() => {
    fetchTournaments();
  }, [currentUser]);

  // Al entrar a la inscripción de torneos, refrescar la estructura normalizada.
  // El referente puede haber iniciado sesión antes de que se publique un torneo nuevo.
  useEffect(() => {
    if (activeView === "referente-solicitar-torneo") {
      fetchTournaments();
    }
  }, [activeView, currentUser?.id]);

  useEffect(() => {
    // Las participaciones normalizadas se consultan desde las relaciones de torneo vigentes.
    // Este estado solo alimentaba el recorrido legacy, que no debe volver a consultar
    // get_fefutin_my_turn_teams ni las tablas antiguas de equipos.
    setReferenteParticipations([]);
  }, [isReferente, currentUser?.id]);

  useEffect(() => {
    let cancelled = false;
    const loadReferenteNextJourneys = async () => {
      if (!isReferente || !currentUser?.id) {
        setReferenteNormalizedNextJourneys([]);
        setReferenteNextJourneysError("");
        setLoadingReferenteNextJourneys(false);
        return;
      }
      if (activeView !== "home") {
        setLoadingReferenteNextJourneys(false);
        return;
      }
      setLoadingReferenteNextJourneys(true);
      setReferenteNextJourneysError("");
      try {
        const { data, error } = await supabase.rpc("get_fefutin_my_next_turn_journeys");
        if (cancelled) return;
        if (error) throw error;
        const journeys = Array.isArray(data) ? data : [];
        setReferenteNormalizedNextJourneys(journeys);
      } catch (error) {
        if (cancelled) return;
        console.error("No se pudieron cargar las próximas jornadas por rama del referente:", error);
        setReferenteNextJourneysError(error?.message || "No pudimos consultar las próximas jornadas.");
        setReferenteNormalizedNextJourneys([]);
      } finally {
        if (!cancelled) setLoadingReferenteNextJourneys(false);
      }
    };
    loadReferenteNextJourneys();
    return () => { cancelled = true; };
  }, [isReferente, currentUser?.id, activeView]);

  useEffect(() => {
    // Los clubes y sus participaciones se consultan desde el modelo normalizado por día/categoría.
    setFefutinTournamentClubs([]);
    setLoadingFefutinTournamentClubs(false);
  }, [activeTournament?.id]);

  const fetchTournaments = async () => {
    setLoading(true);
    try {
      const [
        { data: tournamentRows, error: tournamentError },
        { data: branchRows, error: branchError },
      ] = await Promise.all([
        supabase.from("tournaments").select("*").order("created_at", { ascending: false }),
        supabase.from("fefutin_branches").select("id,name"),
      ]);

      if (tournamentError) throw tournamentError;

      // La tabla de ramas solo aporta etiquetas visuales. Si su lectura falla o una
      // rama no está visible por RLS, no debe impedir que aparezcan los torneos.
      const branchById = new Map(
        (branchRows || []).map((branch) => [String(branch.id), branch.name])
      );

      const freshTournaments = await Promise.all(
        (tournamentRows || []).map(async (item) => {
          if (!item.fefutin_branch_id) return item;

          const { data: turnRows, error: turnsError } = await supabase.rpc(
            "get_fefutin_tournament_turns",
            { p_tournament_id: item.id }
          );

          if (turnsError) {
            console.error(`No se pudieron cargar los turnos de ${item.title}:`, turnsError);
            return {
              ...item,
              fefutinNewSchema: true,
              normalizedBranchName: branchById.get(String(item.fefutin_branch_id)) || "FEFUTIN",
              normalizedCategories: [],
              normalizedTurnos: [],
            };
          }

          const turns = turnRows || [];
          const branchName =
            turns.find((turn) => turn.branch_name)?.branch_name ||
            branchById.get(String(item.fefutin_branch_id)) ||
            "FEFUTIN";

          const normalizedTurnos = turns.map((turn) => ({
            id: turn.turn_id,
            turno: turn.turno,
            status: turn.turn_status,
            categories: Array.isArray(turn.categories) ? turn.categories : [],
          }));

          const categoryConfigByName = new Map();
          normalizedTurnos.forEach((turn) => {
            turn.categories.forEach((category) => {
              const name = String(category.name || "").trim();
              if (!name) return;
              if (!categoryConfigByName.has(name)) {
                categoryConfigByName.set(name, {
                  division: branchName,
                  categoryType: "Categoría",
                  categories: [],
                });
              }
              categoryConfigByName.get(name).categories.push(name);
            });
          });

          const normalizedCategories = [...categoryConfigByName.keys()];
          const registrationGroup = {
            id: 0,
            name: "__INSCRIPCIONES__",
            fefutin_normalized: true,
            teams: [],
            matches: [],
            category_config: [{
              division: branchName,
              categoryType: "Categoría",
              categories: normalizedCategories,
            }],
          };
          const existingGroups = Array.isArray(item.groups)
            ? item.groups.filter((group) => group?.name !== "__INSCRIPCIONES__")
            : [];

          return {
            ...item,
            groups: [registrationGroup, ...existingGroups],
            game: `Fútbol · ${branchName}`,
            fefutinNewSchema: true,
            normalizedBranchName: branchName,
            normalizedCategories,
            normalizedTurnos,
            normalizedTurno: normalizedTurnos.map((turn) => turn.turno).join(" · "),
            normalizedMode: item.format || "league",
          };
        })
      );

      setTournaments(freshTournaments);
      if (activeTournament?.id) {
        const refreshedActiveTournament = freshTournaments.find(
          (item) => String(item.id) === String(activeTournament.id)
        );
        if (refreshedActiveTournament) setActiveTournament(refreshedActiveTournament);
      }
    } catch (error) {
      console.error("Error al obtener torneos:", error);
      showNotice(error.message || "No se pudieron cargar los torneos.");
    } finally {
      setLoading(false);
    }
  };

  const refreshRefereeJourneyData = async () => {
    if (!currentUser?.id || !isArbitro) return;
    const { data, error } = await supabase.rpc("get_fefutin_referee_journeys");
    if (error) {
      console.error("No se pudieron actualizar las jornadas normalizadas:", error);
      showNotice(error.message || "No se pudieron actualizar tus jornadas.");
      return;
    }
    setNormalizedRefereeJourneyRows(data || []);
  };

  // =========================================================
  // ELIMINAR TORNEO - SOLO ADMIN
  // =========================================================

  const handleDeleteTournament = async (tournament) => {
    if (!currentUser || !canDeleteTournaments) {
      showNotice("❌ No tenés permisos para eliminar torneos.");
      return;
    }

    if (!tournament?.id) {
      showNotice("❌ No se pudo identificar el torneo.");
      return;
    }

    const confirmar = await confirmTournament(
      `⚠️ ELIMINAR TORNEO\n\n` +
        `"${tournament.title}"\n\n` +
        `Se eliminarán sus inscripciones, equipos y datos propios de esta competencia.\n` +
        `Se conservarán los planteles permanentes de los clubes, todas las fichas de jugadores y sus carnets. Los clubes y el registro general FEFUTIN también se conservarán.\n\n` +
        `Esta acción es permanente. ¿Querés continuar?`
    );

    if (!confirmar) return;

    setDeletingTournamentId(tournament.id);

    try {
      const { data: deletionResult, error } = await supabase.functions.invoke(
        "delete-fefutin-entity",
        { body: { entity_type: "tournament", entity_id: tournament.id } }
      );

      if (error) {
        console.error("Error al eliminar torneo:", error);
        showNotice(
          `❌ Supabase no pudo eliminar el torneo.\n\n${error.message || "Revisá los permisos y la migración de eliminación."}`
        );
        return;
      }

      const storageCleanupWarning = deletionResult?.cleanup_errors?.length
        ? "\n\n⚠️ El torneo se eliminó, pero algunos archivos no pudieron borrarse. Administración debe revisar Storage."
        : "";

      setTournaments((prev) => prev.filter((t) => t.id !== tournament.id));

      if (activeTournament?.id === tournament.id) {
        setActiveTournament(null);
        setActiveView("home");
        setEditingTournament(false);
      }

      showNotice(
        storageCleanupWarning
          ? `✅ Torneo eliminado correctamente.${storageCleanupWarning}`
          : "✅ Torneo y sus datos de competencia eliminados. Los clubes, planteles permanentes y fichas de jugadores se conservaron."
      );
    } catch (error) {
      console.error("Error inesperado al eliminar torneo:", error);
      showNotice("❌ Ocurrió un error inesperado al intentar eliminar el torneo.");
    } finally {
      setDeletingTournamentId(null);
    }
  };

  // =========================================================
  // AUTENTICACIÓN Y SOLICITUDES DE ACCESO
  // =========================================================

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    const username = registerInput.username.trim();
    const email = authInput.email.trim().toLowerCase();
    const password = authInput.password;
    const requestedRole = registerInput.requestedRole;

    if (username.length < 3) {
      showNotice("Ingresá un nombre de al menos 3 caracteres.");
      return;
    }
    if (!email || password.length < 6) {
      showNotice("Ingresá un email válido y una contraseña de al menos 6 caracteres.");
      return;
    }
    if (!["directivo", "arbitro", "referente"].includes(requestedRole)) {
      showNotice("Seleccioná si solicitás acceso como directivo, árbitro o referente.");
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { username, requested_role: requestedRole },
      },
    });

    if (error) {
      console.error("Error al registrar solicitud:", error);
      const registrationError = (error.message || "").toLowerCase();

      if (registrationError.includes("already") || registrationError.includes("registered")) {
        showNotice("Ese email ya está registrado. Probá iniciar sesión o recuperar la contraseña.");
      } else if (registrationError.includes("password") && registrationError.includes("short")) {
        showNotice("La contraseña es demasiado corta. Usá al menos 6 caracteres.");
      } else if (registrationError.includes("rate limit") || registrationError.includes("too many")) {
        showNotice("Se realizaron demasiados intentos. Esperá unos minutos y volvé a probar.");
      } else {
        showNotice("No se pudo crear la cuenta: " + (error.message || "Supabase no informó el motivo. Revisá la consola del navegador."));
      }
      return;
    }

    setAuthInput({ email: "", password: "" });
    setRegisterInput({ username: "", requestedRole: "arbitro" });
    setAuthMode("login");

    if (data.session && data.user) {
      const user = await buildCurrentUser(data.user);
      if (user) {
        setCurrentUser(user);
        setActiveView("home");
      }
    }

    showNotice("✅ Solicitud enviada. Tu cuenta queda como visitante hasta que FEFUTIN apruebe el rol solicitado. Si Supabase requiere confirmar el email, revisá tu correo.");
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();

    const email = authInput.email.trim().toLowerCase();
    const password = authInput.password.trim();

    if (!email || !password) {
      showNotice("❌ Ingresá tu email y contraseña.");
      return;
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      console.error("Error al iniciar sesión:", error);

      const errorCode = String(error.code || "").toLowerCase();
      const errorMessage = String(error.message || "").toLowerCase();

      if (errorCode === "email_not_confirmed" || errorMessage.includes("email not confirmed")) {
        showNotice("Tu cuenta fue creada, pero todavía tenés que confirmar tu email. Revisá la bandeja de entrada y la carpeta de correo no deseado.");
      } else if (errorCode === "invalid_credentials" || errorMessage.includes("invalid login credentials")) {
        showNotice("El email o la contraseña no coinciden con una cuenta registrada. Revisá los datos o usá la opción de recuperar contraseña.");
      } else {
        showNotice("No se pudo iniciar sesión: " + (error.message || "error desconocido de autenticación."));
      }

      return;
    }

    const user = await buildCurrentUser(data.user);

    if (!user) {
      await supabase.auth.signOut();
      showNotice("⛔ La cuenta está desactivada o no tiene un perfil habilitado. Contactá a FEFUTIN.");
      return;
    }

    setCurrentUser(user);
    if (user.role === "visitante") {
      setActiveTournament(null);
      setRefereeMatchToOpen(null);
      setNormalizedMatchToOpen(null);
      setEditingTournament(false);
      setActiveView("home");
    }
    if (user.approvalStatus === "pendiente") {
      showNotice("Tu solicitud de acceso está pendiente de aprobación. Mientras tanto podés consultar la plataforma pública.");
    } else if (user.approvalStatus === "desestimado") {
      showNotice("Tu solicitud de acceso fue desestimada. Tu cuenta conserva acceso como visitante.");
    } else if (user.role === "visitante") {
      showNotice("Ingresaste como visitante. Podés consultar la información pública de FEFUTIN.");
    } else if (user.role === "arbitro") {
      showNotice("Ingresaste como árbitro. Tenés acceso a la consulta de torneos y resultados.");
    } else if (user.role === "directivo") {
      showNotice("Ingresaste como directivo. Tenés acceso a las funciones de gestión habilitadas para tu rol.");
    }

    setAuthInput({
      email: "",
      password: "",
    });
    setActiveView("home");
  };

  const handleLogout = async () => {
    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Error al cerrar sesión:", error);
      return;
    }

    // La próxima persona que inicie sesión tendrá
    // una visita completamente nueva.
    sessionStorage.removeItem("tournamentclash_visita_id");
    sessionStorage.removeItem("fefutin_last_view");
    sessionStorage.removeItem("fefutin_last_tournament");

    setCurrentUser(null);
    setActiveView("home");
    setActiveTournament(null);
    setEditingTournament(false);
    setJoinCodeInput("");
  };

  const handleOpenAuth = async () => {
    if (currentUser) {
      const { error } = await supabase.auth.signOut();

      if (error) {
        console.error("No se pudo cerrar la sesión antes de abrir el acceso:", error);
        showNotice("No se pudo cerrar la sesión. Intentá nuevamente.");
        return;
      }

      sessionStorage.removeItem("tournamentclash_visita_id");
      sessionStorage.removeItem("fefutin_last_view");
      sessionStorage.removeItem("fefutin_last_tournament");
      setCurrentUser(null);
      setActiveTournament(null);
      setEditingTournament(false);
      setJoinCodeInput("");
    }

    setAuthMode("login");
    setAuthInput({ email: "", password: "" });
    setRegisterInput({ username: "", requestedRole: "arbitro" });
    setActiveView("admin-login");
  };

  const handleGoHome = () => {
    setActiveTournament(null);
    setActiveView("home");
    setEditingTournament(false);
  };

  // =========================================================
  // CREAR TORNEO
  // =========================================================

  const handleCreateTournamentSubmit = async (config) => {
    if (!canManageTournaments) {
      showNotice("❌ Solo un administrador o directivo puede crear torneos.");
      setActiveView("home");
      return;
    }

    const normalizeName = (value) =>
      String(value || "")
        .trim()
        .toLocaleLowerCase("es")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]/g, "");

    const branchAliases = {
      babyfutbol: ["babyfutbol", "infantil", "infantiles"],
      femenino: ["femenino", "mujeres"],
      senior: ["senior", "mayores", "mayor"],
      futsal: ["futsal"],
    };

    const branchesToCreate = (
      Array.isArray(config.category_config) ? config.category_config : []
    )
      .map((branch) => ({
        division: String(branch.division || "").trim(),
        categoryType: String(branch.categoryType || config.categoryType || "Categoría").trim(),
        categories: [
          ...new Set(
            (Array.isArray(branch.categories) ? branch.categories : [])
              .map((category) => String(category || "").trim())
              .filter(Boolean)
          ),
        ],
      }))
      .filter((branch) => branch.division && branch.categories.length);

    const selectedTurns = [
      ...new Set(
        (
          Array.isArray(config.turnos) && config.turnos.length
            ? config.turnos
            : [config.turno || "entre semana"]
        ).map((day) => String(day).toLocaleLowerCase("es") === "semanal" ? "entre semana" : String(day).toLocaleLowerCase("es")).filter((day) => FEFUTIN_DAYS.includes(day))
      ),
    ];

    if (!branchesToCreate.length || !selectedTurns.length) {
      showNotice("Seleccioná al menos una rama, una categoría y un día.");
      return;
    }

    const { data: branchRows, error: branchError } = await supabase
      .from("fefutin_branches")
      .select("id,name")
      .eq("active", true);

    if (branchError) {
      showNotice(`No se pudieron consultar las ramas FEFUTIN: ${branchError.message}`);
      return;
    }

    const preparedBranches = [];
    for (const branch of branchesToCreate) {
      const requestedName = normalizeName(branch.division);
      const aliases = branchAliases[requestedName] || [requestedName];
      const branchRecord = (branchRows || []).find((item) =>
        aliases.includes(normalizeName(item.name))
      );

      if (!branchRecord) {
        showNotice(
          `No encontré la rama "${branch.division}" en el catálogo FEFUTIN. No se creó ningún torneo.`
        );
        return;
      }
      preparedBranches.push({ ...branch, branchRecord });
    }

    const createdIds = [];
    const createdRows = [];
    const baseTitle = String(config.title || "").trim();

    try {
      for (const branch of preparedBranches) {
        const tournamentId = globalThis.crypto?.randomUUID?.();
        if (!tournamentId) {
          throw new Error("El navegador no pudo generar el identificador del torneo.");
        }

        const displayBranch = branch.branchRecord.name;
        const tournamentName = baseTitle
          ? (preparedBranches.length > 1 ? `${baseTitle} · ${displayBranch}` : baseTitle)
          : `Torneo ${displayBranch}`;

        const registrationGroup = {
          id: 0,
          name: "__INSCRIPCIONES__",
          fefutin_normalized: true,
          teams: [],
          matches: [],
          capacity: Number(config.maxParticipants) || 16,
          numGroups: ["groups", "groups_playoff"].includes(config.format)
            ? Number(config.numGroups) || 1
            : 1,
          category_config: [{
            division: displayBranch,
            categoryType: branch.categoryType,
            categories: branch.categories,
          }],
        };

        const { data: mirror, error: mirrorError } = await supabase
          .from("tournaments")
          .insert({
            id: tournamentId,
            code: "FT-" + Math.random().toString(36).slice(2, 8).toUpperCase(),
            title: tournamentName,
            game: `Fútbol · ${displayBranch}`,
            format: config.format || "league",
            qualifiers_per_group: Number(config.qualifiersPerGroup) || 2,
            is_public: config.isPublic !== false,
            created_by_user_id: currentUser.id,
            created_by: currentUser.username,
            groups: [registrationGroup],
            playoffs: null,
            status: "Inscripciones",
          })
          .select("*")
          .single();

        if (mirrorError) throw mirrorError;
        createdIds.push(tournamentId);

        const { data: configurationResult, error: configurationError } =
          await supabase.rpc("configure_fefutin_branch_tournament", {
            p_tournament_id: tournamentId,
            p_branch_name: displayBranch,
            p_turnos: selectedTurns,
            p_categories: branch.categories,
            p_format: config.format || "league",
            p_settings: {
              capacity: Number(config.maxParticipants) || 16,
              numGroups: Number(config.numGroups) || 1,
              qualifiersPerGroup: Number(config.qualifiersPerGroup) || 2,
              categoryType: branch.categoryType,
            },
          });

        if (configurationError) throw configurationError;

        createdRows.push({
          ...mirror,
          fefutin_branch_id: configurationResult.branch_id,
          fefutin_turno: null,
          fefutinNewSchema: true,
          normalizedBranchName: displayBranch,
          normalizedCategories: branch.categories,
          normalizedTurnos: selectedTurns.map((turno) => ({
            turno,
            categories: branch.categories.map((name) => ({ name })),
          })),
          normalizedTurno: selectedTurns.join(" · "),
          normalizedMode: configurationResult.format || config.format || "league",
        });
      }
    } catch (error) {
      console.error("Error al crear el torneo FEFUTIN normalizado:", error);
      if (createdIds.length) {
        const { error: rollbackError } = await supabase
          .from("tournaments")
          .delete()
          .in("id", createdIds);
        if (rollbackError) {
          console.error("No se pudieron revertir todos los torneos creados:", rollbackError);
        }
      }
      showNotice(
        `No se pudo completar la creación. Se intentó revertir lo generado. Motivo: ${error.message || "error desconocido"}`
      );
      return;
    }

    setTournaments((previous) => [
      ...createdRows,
      ...previous.filter((item) => !createdIds.includes(item.id)),
    ]);
    setActiveTournament(null);
    setTournamentDivisionFilter("Todas");
    setTournamentCategoryFilter("Todas");
    setActiveView("division-tournaments");

    const totalCategories = preparedBranches.reduce(
      (total, branch) => total + branch.categories.length,
      0
    );
    showNotice(
      `Se crearon ${createdRows.length} torneo(s) de rama, con ${selectedTurns.length} día(s) y ${totalCategories} categoría(s) por rama. Cada categoría tiene su competencia independiente.`
    );
  };

  const handleRegisterForTournament = async (tournament) => {
    if (!isAdmin || !tournament?.id) return;

    const { data: latest, error: fetchError } = await supabase
      .from("tournaments")
      .select("id, groups, status")
      .eq("id", tournament.id)
      .maybeSingle();

    if (fetchError || !latest) {
      console.error("Error al consultar inscripción:", fetchError);
      showNotice("No se pudo comprobar el estado de las inscripciones. Intentá de nuevo.");
      return;
    }

    if (String(latest.status || "").trim().toLocaleLowerCase("es") !== "inscripciones") {
      showNotice("🔒 Las inscripciones ya están cerradas.");
      await fetchTournaments();
      return;
    }

    const groups = Array.isArray(latest.groups) ? [...latest.groups] : [];
    const registrationIndex = groups.findIndex((group) => group?.name === "__INSCRIPCIONES__");
    if (registrationIndex < 0) {
      showNotice("No se encontró la lista de inscriptos de este torneo.");
      return;
    }

    const registration = { ...groups[registrationIndex] };
    const participants = Array.isArray(registration.teams) ? [...registration.teams] : [];
    if (participants.some((name) => String(name).toLocaleLowerCase("es") === currentUser.username.toLocaleLowerCase("es"))) {
      showNotice("Ya estás inscripto en este torneo.");
      return;
    }

    const capacity = Number(registration.capacity || 0);
    if (capacity > 0 && participants.length >= capacity) {
      showNotice("🚫 El cupo de este torneo ya está completo.");
      await fetchTournaments();
      return;
    }

    participants.push(currentUser.username);
    registration.teams = participants;
    groups[registrationIndex] = registration;

    const { data: updatedRows, error: updateError } = await supabase
      .from("tournaments")
      .update({ groups })
      .eq("id", tournament.id)
      .eq("status", "Inscripciones")
      .select();

    if (updateError || !updatedRows?.length) {
      console.error("Error al guardar la inscripción:", updateError);
      showNotice("No se pudo completar la inscripción. Puede que el torneo haya comenzado o se haya completado el cupo.");
      await fetchTournaments();
      return;
    }

    const updatedTournament = updatedRows[0];
    setTournaments((prev) => prev.map((item) => item.id === updatedTournament.id ? updatedTournament : item));
    if (activeTournament?.id === updatedTournament.id) setActiveTournament(updatedTournament);
    showNotice(`✅ ¡Te inscribiste en "${updatedTournament.title}"!`);
  };

  const handleLoadRegisteredProfiles = async () => {
    setLoadingRegisteredProfiles(true);
    const { data, error } = await supabase.rpc("list_registered_players");
    setLoadingRegisteredProfiles(false);
    if (error) {
      console.error("Error al cargar usuarios registrados:", error);
      showNotice("No se pudo cargar la lista de jugadores. Verificá que la función segura list_registered_players esté creada en Supabase.");
      return;
    }
    setRegisteredProfiles(data || []);
    setSelectedRegisteredProfileIds([]);
  };

  const handleAddSelectedRegisteredProfiles = async () => {
    if (!activeTournament?.id || !currentUser) return;
    if (!canManageTournaments) {
      showNotice("Solo un administrador o directivo puede agregar participantes.");
      return;
    }
    const { data: latest, error: fetchError } = await supabase.from("tournaments")
      .select("id, title, groups, status").eq("id", activeTournament.id).maybeSingle();
    if (fetchError || !latest) {
      console.error("Error al consultar torneo:", fetchError);
      showNotice("No se pudo actualizar el torneo. Volvé a intentarlo.");
      return;
    }
    if (String(latest.status || "").trim().toLocaleLowerCase("es") !== "inscripciones") {
      showNotice("Las inscripciones ya están cerradas.");
      await fetchTournaments();
      return;
    }
    const groups = Array.isArray(latest.groups) ? [...latest.groups] : [];
    const index = groups.findIndex((group) => group?.name === "__INSCRIPCIONES__");
    if (index < 0) {
      showNotice("No se encontró la lista de inscriptos.");
      return;
    }
    const registration = { ...groups[index] };
    const participants = Array.isArray(registration.teams) ? [...registration.teams] : [];
    const capacity = Number(registration.capacity || 0);
    const chosenProfiles = registeredProfiles.filter((profile) => selectedRegisteredProfileIds.includes(profile.id));
    const alreadyRegistered = new Set(participants.map((name) => String(name).toLocaleLowerCase("es")));
    const namesToAdd = chosenProfiles.map((profile) => String(profile.username || "").trim())
      .filter((name) => name && !alreadyRegistered.has(name.toLocaleLowerCase("es")));
    if (!namesToAdd.length) {
      showNotice("Seleccioná al menos un usuario que todavía no esté inscripto.");
      return;
    }
    if (capacity > 0 && participants.length + namesToAdd.length > capacity) {
      showNotice(`La selección supera el cupo. Hay ${participants.length}/${capacity} inscriptos y seleccionaste ${namesToAdd.length} usuarios nuevos.`);
      return;
    }
    registration.teams = [...participants, ...namesToAdd];
    groups[index] = registration;
    const { data: updatedRows, error: updateError } = await supabase.from("tournaments")
      .update({ groups }).eq("id", activeTournament.id).eq("status", "Inscripciones").select();
    if (updateError || !updatedRows?.length) {
      console.error("Error al guardar participantes seleccionados:", updateError);
      showNotice(updateError?.message
        ? `Supabase rechazó la actualización: ${updateError.message}`
        : "No se pudo guardar la lista. Puede que el torneo haya cambiado de estado.");
      return;
    }
    const updatedTournament = updatedRows[0];
    setActiveTournament(updatedTournament);
    setTournaments((prev) => prev.map((item) => item.id === updatedTournament.id ? updatedTournament : item));
    setSelectedRegisteredProfileIds([]);
    showNotice(`Se agregaron ${namesToAdd.length} participante(s) al torneo.`);
  };

  const handleStartRegistrationTournament = async () => {
    if (!activeTournament?.id) return;

    if (!canManageTournaments) {
      showNotice("Solo un administrador o directivo puede dar comienzo al torneo.");
      return;
    }

    const participants = [...new Set(
      (fefutinTournamentClubs || [])
        .map((club) => String(club.club_name || "").trim())
        .filter(Boolean)
    )];
    const registration = (activeTournament.groups || []).find((group) => group?.name === "__INSCRIPCIONES__");
    const fixtureGeneration = String(registration?.fixtureGeneration || "");
    const matchIdPrefix = fixtureGeneration ? `${fixtureGeneration}-` : "";
    const usesGroups = ["groups", "groups_playoff"].includes(activeTournament.format);
    const configuredGroups = usesGroups ? Number(registration?.numGroups || 2) : 1;
    const numGroups = usesGroups
      ? Math.max(1, Math.min(configuredGroups, Math.floor(participants.length / 2)))
      : 1;

    if (participants.length < 2) {
      showNotice("Se necesitan al menos 2 clubes aprobados e inscriptos para iniciar la competencia.");
      return;
    }

    const detalleInicio = activeTournament.format === "single_elimination"
      ? "Las inscripciones se cerrarán y se generarán las llaves de eliminación directa."
      : activeTournament.format === "groups"
        ? "Las inscripciones se cerrarán y se generarán los grupos, sin fase de playoff."
        : activeTournament.format === "groups_playoff"
          ? "Las inscripciones se cerrarán y se generarán los grupos y luego la fase de playoff."
          : "Las inscripciones se cerrarán y se generará el calendario todos contra todos.";
    const confirmar = await confirmTournament(`¿Dar comienzo a "${activeTournament.title}" con ${participants.length} participantes? ${detalleInicio}`);
    if (!confirmar) return;

    const isDirectElimination = activeTournament.format === "single_elimination";
    const isLeague = activeTournament.format === "league";
    const shuffled = isDirectElimination
      ? [...participants]
      : [...participants].sort(() => Math.random() - 0.5);
    let groups;
    let playoffs = null;

    if (isDirectElimination) {
      // Sin fase de grupos no hay tabla de posiciones: se respeta el orden
      // de inscripción como orden inicial y no se mezclan los participantes.
      groups = [{
        id: 1,
        name: "Llaves de eliminación",
        teams: shuffled,
        matches: [],
      }];
      playoffs = generatePlayoffBrackets(shuffled);
    } else if (isLeague) {
      // FEFUTIN: la inscripción es única por torneo, pero cada club participa
      // en una fila por categoría. Cada categoría debe tener su propio todos-contra-todos.
      const clubsByCategory = new Map();
      (fefutinTournamentClubs || []).forEach((club) => {
        const clubName = String(club.club_name || "").trim();
        if (!clubName) return;
        const categoryLabel = String(club.category_label || "Categoría general").trim();
        if (!clubsByCategory.has(categoryLabel)) clubsByCategory.set(categoryLabel, []);
        const categoryTeams = clubsByCategory.get(categoryLabel);
        if (!categoryTeams.some((name) => name.toLocaleLowerCase("es") === clubName.toLocaleLowerCase("es"))) {
          categoryTeams.push(clubName);
        }
      });

      const categories = [...clubsByCategory.entries()]
        .filter(([, teams]) => teams.length > 0)
        .sort(([a], [b]) => a.localeCompare(b, "es"));

      const categoriesWithoutEnoughTeams = categories.filter(([, teams]) => teams.length < 2);
      if (!categories.length || categoriesWithoutEnoughTeams.length) {
        const missingCategories = categoriesWithoutEnoughTeams.map(([label]) => label).join(", ");
        showNotice(missingCategories
          ? `Cada categoría necesita al menos 2 clubes aprobados. Revisá: ${missingCategories}.`
          : "No se encontraron clubes aprobados con categorías asignadas.");
        return;
      }

      groups = categories.map(([categoryLabel, categoryTeams], categoryIndex) => {
        // Algoritmo circular: todos juegan contra todos una vez dentro de su categoría.
        const rotation = [...categoryTeams];
        if (rotation.length % 2 !== 0) rotation.push(null);
        const totalRounds = rotation.length - 1;
        const matches = [];

        for (let roundIndex = 0; roundIndex < totalRounds; roundIndex++) {
          let matchNumber = 0;
          for (let i = 0; i < rotation.length / 2; i++) {
            const team1 = rotation[i];
            const team2 = rotation[rotation.length - 1 - i];
            if (team1 && team2) {
              matchNumber++;
              matches.push({
                id: `cat-${categoryIndex + 1}-fecha-${roundIndex + 1}-partido-${matchNumber}`,
                round: roundIndex + 1,
                team1,
                team2,
                homeTeam: team1,
                awayTeam: team2,
                score1: null,
                score2: null,
                match_date: getFefutinMatchDate(roundIndex + 1),
              });
            }
          }
          rotation.splice(1, 0, rotation.pop());
        }

        return {
          id: categoryIndex + 1,
          name: categoryLabel,
          categoryLabel,
          teams: categoryTeams,
          matches,
        };
      });
    } else {
      groups = Array.from({ length: numGroups }, (_, index) => ({
        id: index + 1,
        name: `Grupo ${String.fromCharCode(65 + index)}`,
        teams: [],
        matches: [],
      }));

      shuffled.forEach((team, index) => groups[index % numGroups].teams.push(team));
      groups.forEach((group) => {
        const teams = group.teams;
        for (let i = 0; i < teams.length; i++) {
          for (let j = i + 1; j < teams.length; j++) {
            group.matches.push({
              id: `${matchIdPrefix}${teams[i]}-${teams[j]}`,
              team1: teams[i],
              team2: teams[j],
              score1: null,
              score2: null,
            });
          }
        }
      });
    }

    const { data, error } = await supabase
      .from("tournaments")
      .update({ groups, playoffs, status: "En curso" })
      .eq("id", activeTournament.id)
      .eq("status", "Inscripciones")
      .select();

    if (error || !data?.length) {
      console.error("Error al iniciar torneo:", error);
      showNotice("No se pudo iniciar el torneo. Puede que ya haya comenzado; actualizá la lista e intentá de nuevo.");
      await fetchTournaments();
      return;
    }

    setActiveTournament(data[0]);
    setTournaments((prev) => prev.map((item) => item.id === data[0].id ? data[0] : item));
    setActiveView(data[0].format === "single_elimination" ? "playoffs" : "groups");
    showNotice(data[0].format === "single_elimination"
      ? "🏆 ¡Torneo en marcha! Se generaron las llaves de eliminación directa."
      : data[0].format === "league"
        ? "🏆 ¡Torneo en marcha! Se generó el todos contra todos por separado para cada categoría."
        : "🏆 ¡Torneo en marcha! Los grupos y partidos se generaron automáticamente.");
  };

  // =========================================================
  // EDITAR TORNEO
  // =========================================================

  const tournamentHasResults = (tournament) => {
    const groupMatches = (tournament?.groups || []).flatMap((group) => group.matches || []);
    const playoffRounds = Array.isArray(tournament?.playoffs) ? tournament.playoffs : [];
    const playoffMatches = playoffRounds.flatMap((round) => Array.isArray(round) ? round : []);
    return [...groupMatches, ...playoffMatches].some(
      (match) =>
        match.score1 !== null &&
        match.score1 !== undefined &&
        match.score2 !== null &&
        match.score2 !== undefined &&
        match.team1 !== "Pasaje Directo" &&
        match.team2 !== "Pasaje Directo"
    );
  };

  const isTournamentAdmin = canManageTournaments;

  const handleEditTournamentSubmit = async (config) => {
    if (!activeTournament) return;

    if (!isTournamentAdmin) {
      showNotice("❌ Solo el administrador puede modificar este torneo.");
      return;
    }

    if (tournamentHasResults(activeTournament)) {
      showNotice(
        "🔒 Este torneo ya tiene resultados cargados. No se puede modificar su organización para proteger los partidos existentes."
      );
      return;
    }

    if (String(activeTournament.status || "").trim().toLocaleLowerCase("es") === "inscripciones") {
      const groups = Array.isArray(activeTournament.groups) ? [...activeTournament.groups] : [];
      const registrationIndex = groups.findIndex((group) => group?.name === "__INSCRIPCIONES__");
      if (registrationIndex < 0) {
        showNotice("No se encontró la lista de inscriptos de este torneo.");
        return;
      }

      const registration = {
        ...groups[registrationIndex],
        teams: Array.isArray(config.teams) ? config.teams : [],
        capacity: Number(config.maxParticipants),
        numGroups: ["groups", "groups_playoff"].includes(config.format) ? Number(config.numGroups) : 1,
        category_config: Array.isArray(config.category_config) ? config.category_config : [],
      };
      groups[registrationIndex] = registration;

      const updatedTournament = {
        ...activeTournament,
        title: config.title,
        game: config.game,
        format: config.format,
        qualifiers_per_group: config.qualifiersPerGroup,
        is_public: config.isPublic,
        groups,
      };

      const { data, error } = await supabase
        .from("tournaments")
        .update({
          title: updatedTournament.title,
          game: `Fútbol · ${config.category_config?.[0]?.division || getTournamentDivision(activeTournament)} · ${config.turno || "entre semana"} · ${config.category_config?.[0]?.categories?.[0] || getTournamentCategory(activeTournament)}` ,
          format: updatedTournament.format,
          qualifiers_per_group: updatedTournament.qualifiers_per_group,
          is_public: updatedTournament.is_public,
          groups: updatedTournament.groups,
        })
        .eq("id", updatedTournament.id)
        .select();

      if (error || !data?.length) {
        console.error("Error al modificar la configuración de inscripciones:", error);
        showNotice(error?.message || "No se pudieron guardar los cambios del torneo.");
        return;
      }

      const catalogError = await saveTeamsToCatalog(config.teams);
      setActiveTournament(data[0]);
      setTournaments((prev) => prev.map((item) => item.id === data[0].id ? data[0] : item));
      setEditingTournament(false);
      setActiveView("groups");
      showNotice(catalogError
        ? "La configuración se guardó, pero no se pudo actualizar el catálogo de equipos."
        : "Configuración del torneo actualizada. Las inscripciones siguen abiertas."
      );
      return;
    }

    const shuffled = [...config.teams].sort(() => 0.5 - Math.random());
    const isDirectElimination = config.format === "single_elimination";
    const numGroups = ["groups", "groups_playoff"].includes(config.format) ? config.numGroups : 1;
    const groups = [];

    if (isDirectElimination) {
      groups.push({
        id: 1,
        name: "Llaves de eliminación",
        teams: shuffled,
        matches: [],
      });
    } else {
      for (let i = 0; i < numGroups; i++) {
        groups.push({
          id: i + 1,
          name: `Grupo ${String.fromCharCode(65 + i)}`,
          teams: [],
          matches: [],
        });
      }

      shuffled.forEach((team, idx) => {
        groups[idx % numGroups].teams.push(team);
      });

      groups.forEach((group) => {
        const groupMatches = [];
        const t = group.teams;

        for (let i = 0; i < t.length; i++) {
          for (let j = i + 1; j < t.length; j++) {
            groupMatches.push({
              id: `${t[i]}-${t[j]}`,
              team1: t[i],
              team2: t[j],
              score1: null,
              score2: null,
            });
          }
        }

        group.matches = groupMatches;
      });
    }

    const updatedTournament = {
      ...activeTournament,
      title: config.title,
      game: config.game,
      format: config.format,
      qualifiers_per_group: config.qualifiersPerGroup,
      is_public: config.isPublic,
      groups,
      playoffs: isDirectElimination ? generatePlayoffBrackets(shuffled) : null,
    };

    const { data, error } = await supabase
      .from("tournaments")
      .update({
        title: updatedTournament.title,
        game: updatedTournament.game,
        format: updatedTournament.format,
        qualifiers_per_group: updatedTournament.qualifiers_per_group,
        is_public: updatedTournament.is_public,
        groups: updatedTournament.groups,
        playoffs: updatedTournament.playoffs,
      })
      .eq("id", updatedTournament.id)
      .select();

    if (error) {
      console.error("Error al modificar torneo:", error);

      showNotice("❌ No se pudieron guardar los cambios.");

      return;
    }

    if (data && data.length > 0) {
      const catalogError = await saveTeamsToCatalog(config.teams);
      setActiveTournament(data[0]);

      setTournaments((prev) =>
        prev.map((t) => (t.id === data[0].id ? data[0] : t))
      );

      setEditingTournament(false);
      if (data[0].format === "single_elimination" && data[0].playoffs?.length) {
        setActiveView("playoffs");
      } else if (data[0].format !== "single_elimination") {
        setActiveView("groups");
      }

      showNotice(catalogError
        ? "El torneo se modificó, pero no se pudo actualizar el catálogo de equipos."
        : "✅ Torneo modificado correctamente."
      );
    }
  };

  const finalizeLeagueWhenComplete = async (tournament) => {
    const format = String(tournament?.format || "").trim().toLocaleLowerCase("es");
    const status = String(tournament?.status || "").trim().toLocaleLowerCase("es");
    if (format !== "league" || status === "finalizado") return null;

    const groups = Array.isArray(tournament.groups) ? tournament.groups : [];
    const matches = groups.flatMap((group) =>
      Array.isArray(group?.matches) ? group.matches : []
    );
    const allMatchesHaveResults = matches.length > 0 && matches.every((match) => {
      const score1 = match?.score1;
      const score2 = match?.score2;
      return score1 !== null && score1 !== undefined && score1 !== "" &&
        score2 !== null && score2 !== undefined && score2 !== "" &&
        Number.isFinite(Number(score1)) && Number.isFinite(Number(score2));
    });
    if (!allMatchesHaveResults) return null;

    const finishedTournament = {
      ...tournament,
      status: "Finalizado",
      playoffs: null,
    };
    const { error } = await supabase
      .from("tournaments")
      .update({
        status: "Finalizado",
        groups: finishedTournament.groups,
        playoffs: null,
      })
      .eq("id", finishedTournament.id);

    if (error) {
      console.error("No se pudo finalizar automáticamente la liga:", error);
      showNotice("Se guardó el último resultado, pero no se pudo finalizar automáticamente el torneo. Revisá la conexión e intentá nuevamente.");
      return null;
    }

    setActiveTournament(finishedTournament);
    setTournaments((prev) => prev.map((item) =>
      item.id === finishedTournament.id ? finishedTournament : item
    ));
    setShowChampionCard(true);
    return finishedTournament;
  };

  // También regulariza ligas que ya tenían todos sus resultados antes de este cambio.
  useEffect(() => {
    if (activeView !== "groups" || !activeTournament?.id) return;
    finalizeLeagueWhenComplete(activeTournament);
  }, [activeTournament?.id, activeView]);

  const handleUpdateTournamentInSupabase = async (updatedTournament) => {
    if (!canManageTournaments) {
      showNotice("❌ Solo un administrador o directivo puede modificar torneos y resultados.");
      return;
    }
    const currentStatus = String(activeTournament?.status || updatedTournament?.status || "")
      .trim()
      .toLocaleLowerCase("es");
    if (currentStatus === "finalizado") {
      showNotice("🔒 Este torneo ya está finalizado. No se pueden modificar sus resultados.");
      return;
    }

    const automaticallyFinished = await finalizeLeagueWhenComplete(updatedTournament);
    if (automaticallyFinished) return;

    setActiveTournament(updatedTournament);
    const { error } = await supabase
      .from("tournaments")
      .update({
        groups: updatedTournament.groups,
        playoffs: updatedTournament.playoffs,
        status: updatedTournament.status,
      })
      .eq("id", updatedTournament.id);

    if (error) {
      console.error("Error al actualizar la tabla en Supabase:", error);
    } else {
      setTournaments((prev) =>
        prev.map((t) => (t.id === updatedTournament.id ? updatedTournament : t))
      );
    }
  };

  const handleCloseMatch = async ({ phase, groupIndex, roundIndex, matchId, normalizedMatchId }) => {
    if (!isArbitro || !activeTournament?.id) {
      showNotice("No tenés permisos para cerrar partidos.");
      return false;
    }

    if (normalizedMatchId) {
      const { data: closedMatch, error: normalizedCloseError } = await supabase.rpc("referee_close_normalized_match_from_sheet", {
        p_match_id: normalizedMatchId,
      });
      if (normalizedCloseError) {
        showNotice(normalizedCloseError.message || "No se pudo cerrar el partido normalizado.");
        return false;
      }
      // Volver a consultar la jornada completa desde Supabase para que la
      // planilla general reciba todos los marcadores y recalcule puntos entre
      // categorias, en lugar de depender de una actualizacion parcial en memoria.
      await refreshRefereeJourneyData();
      setNormalizedMatchToOpen((previous) => previous
        ? { ...previous, ...closedMatch, score1: closedMatch?.score1, score2: closedMatch?.score2, referee_closed: true }
        : previous);
      showNotice("Partido cerrado correctamente. La planilla quedó bloqueada.");
      return true;
    }

    const { data, error } = await supabase.rpc("referee_close_match_from_sheet", {
      p_tournament_id: activeTournament.id,
      p_phase: phase,
      p_match_id: matchId,
      p_group_index: groupIndex ?? null,
      p_round_index: roundIndex ?? null,
    });
    if (error) {
      showNotice(error.message || "No se pudo cerrar el partido.");
      return false;
    }
    const updatedTournament = data?.id ? data : Array.isArray(data) ? data[0] : null;
    if (!updatedTournament?.id) {
      showNotice("Supabase no devolvió el torneo actualizado.");
      return false;
    }
    const automaticallyFinished = await finalizeLeagueWhenComplete(updatedTournament);
    if (!automaticallyFinished) {
      setActiveTournament(updatedTournament);
      setTournaments((prev) => prev.map((item) => item.id === updatedTournament.id ? updatedTournament : item));
      showNotice("Partido cerrado correctamente. La planilla quedó bloqueada.");
    }
    return true;
  };



  // =========================================================
  // UNIRSE A TORNEO
  // =========================================================

  const handleJoinTournamentSubmit = (e) => {
    e.preventDefault();
    if (!canManageTournaments) {
      showNotice("⛔ Solo un administrador o directivo puede gestionar inscripciones.");
      setActiveView("home");
      return;
    }

    const cleanCode = joinCodeInput.trim().toUpperCase();

    const found = tournaments.find((t) => t.code === cleanCode);

    if (!found) {
      showNotice("❌ Código de torneo no encontrado en la base de datos.");
      return;
    }

    setActiveTournament(found);

    if (found.format !== "league" && found.playoffs && found.playoffs.length > 0) {
      setActiveView("playoffs");
    } else {
      setActiveView("groups");
    }
  };

  // =========================================================
  // PLAYOFFS
  // =========================================================

  const handleProceedToPlayoffs = () => {
    if (!canManageTournaments) return;
    if (String(activeTournament?.format || "").trim().toLocaleLowerCase("es") === "league") {
      showNotice("La liga termina en la tabla de posiciones. No tiene fase de eliminación directa.");
      return;
    }
    const qualifiedTeams = [];

    activeTournament.groups.forEach((group) => {
      const standings = calculateGroupStandings(group.teams, group.matches);
      const topTeams = standings.slice(
        0,
        Number(activeTournament.qualifiers_per_group || 1)
      );

      topTeams.forEach((team) => {
        qualifiedTeams.push({
          ...team,
          groupId: group.id,
          groupName: group.name,
          groupPosition: standings.findIndex((entry) => entry.name === team.name) + 1,
        });
      });
    });

    // Orden general de los clasificados: puntos, diferencia de gol y goles a favor.
    // Si siguen igualados, se conserva el orden de grupo y la posición dentro de este.
    qualifiedTeams.sort((a, b) =>
      b.points - a.points ||
      b.goalDifference - a.goalDifference ||
      b.goalsFor - a.goalsFor ||
      a.groupId - b.groupId ||
      a.groupPosition - b.groupPosition
    );

    const playoffs = generatePlayoffBrackets(
      qualifiedTeams.map((team) => team.name)
    );

    const updated = {
      ...activeTournament,
      playoffs,
    };

    handleUpdateTournamentInSupabase(updated);

    setActiveView("playoffs");
  };

  const handleFinishTournament = async () => {
    if (!canManageTournaments || !activeTournament) return;
    const format = String(activeTournament?.format || "").trim().toLocaleLowerCase("es");

    if (format === "league") {
      const groups = Array.isArray(activeTournament?.groups) ? activeTournament.groups : [];
      const matches = groups.flatMap((group) => Array.isArray(group?.matches) ? group.matches : []);
      if (!matches.length) {
        showNotice("⚠️ No se puede finalizar la liga porque no tiene partidos programados.");
        return;
      }
      const pendingMatches = matches.filter((match) =>
        match.score1 === null || match.score1 === undefined ||
        match.score2 === null || match.score2 === undefined
      );
      if (pendingMatches.length) {
        showNotice(`⚠️ Todavía quedan ${pendingMatches.length} partido(s) sin resultado. La liga se finaliza cuando se completen todas las fechas.`);
        return;
      }
    } else if (format === "groups") {
      const groups = Array.isArray(activeTournament?.groups) ? activeTournament.groups : [];
      const groupMatches = groups.flatMap((group) => group.matches || []);
      if (!groupMatches.length) {
        showNotice("⚠️ No se puede finalizar el torneo porque no tiene partidos programados.");
        return;
      }
      const pendingMatches = groupMatches.filter((match) =>
        match.score1 === null || match.score1 === undefined ||
        match.score2 === null || match.score2 === undefined
      );
      if (pendingMatches.length) {
        showNotice(`⚠️ Todavía quedan ${pendingMatches.length} partido(s) sin resultado.`);
        return;
      }
    } else {
      const groups = Array.isArray(activeTournament?.groups) ? activeTournament.groups : [];
      const groupMatches = groups.flatMap((group) => group.matches || []);
      const rawPlayoffs = Array.isArray(activeTournament?.playoffs) ? activeTournament.playoffs : [];
      const rounds = rawPlayoffs.length && !Array.isArray(rawPlayoffs[0]) ? [rawPlayoffs] : rawPlayoffs;
      const allMatches = [...groupMatches, ...rounds.flatMap((round) => round || [])];
      const hasIncompleteMatch = allMatches.some((match) => {
        const isBye = match.team1 === "Pasaje Directo" || match.team2 === "Pasaje Directo";
        if (isBye) return false;
        return match.score1 === null || match.score1 === undefined ||
          match.score2 === null || match.score2 === undefined;
      });

      if (!rounds.length || hasIncompleteMatch) {
        showNotice("⚠️ Para finalizar el torneo, primero hay que completar todos los partidos y las llaves eliminatorias.");
        return;
      }

      const finalRound = rounds[rounds.length - 1];
      const finalMatch = Array.isArray(finalRound)
        ? finalRound.find((match) => match.stage === "final") ||
          (finalRound.length === 1 ? finalRound[0] : null)
        : null;
      const champion = finalMatch?.winner ||
        (finalMatch && Number(finalMatch.score1) !== Number(finalMatch.score2)
          ? Number(finalMatch.score1) > Number(finalMatch.score2) ? finalMatch.team1 : finalMatch.team2
          : null);

      if (!champion || champion === "Empate (Definir)") {
        showNotice("⚠️ No se puede finalizar: la gran final debe tener un ganador.");
        return;
      }
    }

    const finishedObj = {
      ...activeTournament,
      status: "Finalizado",
      playoffs: ["league", "groups"].includes(format) ? null : activeTournament.playoffs,
    };
    const { error } = await supabase
      .from("tournaments")
      .update({ status: "Finalizado", groups: finishedObj.groups, playoffs: finishedObj.playoffs })
      .eq("id", finishedObj.id);

    if (error) {
      console.error("Error al finalizar el torneo:", error);
      showNotice("❌ No se pudo finalizar el torneo. Intentá nuevamente.");
      return;
    }

    setActiveTournament(finishedObj);
    setTournaments((prev) => prev.map((t) => t.id === finishedObj.id ? finishedObj : t));
    setShowChampionCard(true);
  };

  const tournamentCategories = [...new Set(
    tournaments.flatMap((tournament) => {
      const registration = (Array.isArray(tournament?.groups) ? tournament.groups : [])
        .find((group) => group?.name === "__INSCRIPCIONES__");
      const configured = (Array.isArray(registration?.category_config) ? registration.category_config : [])
        .flatMap((branch) => Array.isArray(branch?.categories) ? branch.categories : [])
        .map((category) => String(category || "").trim())
        .filter(Boolean);
      if (configured.length) return configured;
      const identity = (String(tournament?.title || "") + " " + String(tournament?.game || "")).toLocaleLowerCase("es");
      if (identity.includes("fefutin") && identity.includes("futsal")) return ["U15", "U17", "Primera"];
      return [getTournamentCategory(tournament)];
    }).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));

  const getTournamentDivision = (tournament) => {
    const registrationGroup = (Array.isArray(tournament?.groups) ? tournament.groups : [])
      .find((group) => group?.name === "__INSCRIPCIONES__");
    const configuredDivision = (Array.isArray(registrationGroup?.category_config) ? registrationGroup.category_config : [])
      .map((branch) => String(branch?.division || ""))
      .join(" ");
    const source = (configuredDivision + " " + String(tournament?.game || "") + " " + getTournamentCategory(tournament)).toLocaleLowerCase("es");

    // Futsal tiene prioridad para no clasificarlo como infantil o mayores.
    if (/futsal/.test(source)) return "Futsal";
    if (/femenin|mujer/.test(source)) return "Femenino";
    if (/mayor|adult|senior|sénior|primera/.test(source)) return "Séniors";
    if (/infantil|baby|formativ/.test(source)) return "Babyfútbol";
    return "Babyfútbol";
  };

  const filteredTournaments = tournaments.flatMap((tournament) => {
    const registrationGroup = (Array.isArray(tournament.groups) ? tournament.groups : [])
      .find((group) => group?.name === "__INSCRIPCIONES__");
    const configuredBranches = Array.isArray(registrationGroup?.category_config)
      ? registrationGroup.category_config
      : [];
    const tournamentIdentity = (
      String(tournament.title || "") + " " + String(tournament.game || "")
    ).toLocaleLowerCase("es");
    const hasFefutinIdentity = tournamentIdentity.includes("fefutin");
    const hasFutsalIdentity =
      /futsal/.test(tournamentIdentity) ||
      configuredBranches.some((branch) =>
        String(branch?.division || "").toLocaleLowerCase("es").includes("futsal")
      );

    const categoryEntries = configuredBranches.flatMap((branch) => {
      const division = String(branch?.division || "").trim();
      const categories = (Array.isArray(branch?.categories) ? branch.categories : [])
        .map((category) => String(category || "").trim())
        .filter(Boolean);
      return categories.map((category) => ({
        division,
        categoryType: String(branch?.categoryType || "").trim(),
        category,
      }));
    }).filter((entry) => entry.division && entry.category);

    // Compatibilidad con el torneo FEFUTIN Futsal anterior a category_config.
    if (!categoryEntries.length && hasFefutinIdentity && hasFutsalIdentity) {
      categoryEntries.push(
        ...["U15", "U17", "Primera"].map((category) => ({
          division: "Futsal",
          categoryType: "Categoría",
          category,
        }))
      );
    }

    const divisions = [...new Set(categoryEntries.map((entry) => entry.division))];
    const division = divisions[0] || getTournamentDivision(tournament);
    const categoryList = [...new Set(categoryEntries.map((entry) => entry.category))];
    const displayTournament = {
      ...tournament,
      game: `Fútbol · ${division}`,
      category_detail: categoryList.length ? categoryList.join(" · ") : getTournamentCategory(tournament),
      category_list: categoryList,
      displayKey: String(tournament.id),
    };

    const matchesCategory = tournamentCategoryFilter === "Todas" ||
      (displayTournament.category_list || []).some((category) => category === tournamentCategoryFilter) ||
      (!(displayTournament.category_list || []).length && getTournamentCategory(displayTournament) === tournamentCategoryFilter);
    const matchesDivision = tournamentDivisionFilter === "Todas" ||
      getTournamentDivision(displayTournament) === tournamentDivisionFilter;

    return matchesCategory && matchesDivision ? [displayTournament] : [];
  });

  const normalizedLegacyMatchKeys = new Set(
    normalizedRefereeJourneyRows.flatMap((journey) =>
      (journey.matches || [])
        .filter((match) => match.legacy_phase && match.legacy_source_match_id != null)
        .map((match) => [
          journey.tournament_id,
          match.legacy_phase,
          match.legacy_group_index ?? -1,
          String(match.legacy_source_match_id),
        ].join("::"))
    )
  );

  const normalizedAssignedRefereeMatches = normalizedRefereeJourneyRows.flatMap((journey) =>
    (journey.matches || [])
      .filter((match) => String(match.referee_id || "") === String(currentUser?.id || ""))
      .map((match) => ({
        tournament: tournaments.find((item) => String(item.id) === String(journey.tournament_id)) || null,
        tournamentTitle: journey.tournament_title || "Torneo FEFUTIN",
        turn_id: journey.turn_id,
        turno: journey.turno,
        turn_journey_id: journey.turn_journey_id,
        journey_number: journey.journey_number,
        scheduled_date: match.match_date || journey.scheduled_date || null,
        category: match.category || "Sin categoría",
        groupName: `Jornada ${journey.journey_number || ""}`.trim(),
        groupIndex: null,
        roundIndex: null,
        phase: "normalized",
        matchId: match.id,
        normalizedMatchId: match.id,
        team1: match.team1 || "",
        team2: match.team2 || "",
        refereeClosed: Boolean(match.referee_closed),
        round: journey.journey_number || null,
      }))
  );
  const legacyAssignedRefereeMatches = tournaments.flatMap((tournament) => {
    const groupMatches = (Array.isArray(tournament.groups) ? tournament.groups : []).flatMap((group, groupIndex) =>
      (Array.isArray(group?.matches) ? group.matches : [])
        .filter((match) => match?.id != null && match?.referee_id === currentUser?.id &&
          match.team1 && match.team2 &&
          String(match.team1).toLocaleLowerCase("es") !== "pasaje directo" &&
          String(match.team2).toLocaleLowerCase("es") !== "pasaje directo")
        .map((match) => ({
          tournament,
          tournamentTitle: tournament.title || "Torneo FEFUTIN",
          category: getTournamentCategory(tournament),
          groupName: group?.name || `Grupo ${groupIndex + 1}`,
          groupIndex,
          roundIndex: null,
          phase: "groups",
          sourceKey: [tournament.id, "groups", groupIndex, String(match.id)].join("::"),
          matchId: match.id,
          team1: match.team1 || "",
          team2: match.team2 || "",
          refereeClosed: Boolean(match.referee_closed),
          round: match.round || null,
        }))
    );
    const playoffMatches = (Array.isArray(tournament.playoffs) ? tournament.playoffs : []).flatMap((round, roundIndex) =>
      (Array.isArray(round) ? round : [])
        .filter((match) => match?.id != null && match?.referee_id === currentUser?.id &&
          match.team1 && match.team2 &&
          String(match.team1).toLocaleLowerCase("es") !== "pasaje directo" &&
          String(match.team2).toLocaleLowerCase("es") !== "pasaje directo")
        .map((match) => ({
          tournament,
          tournamentTitle: tournament.title || "Torneo FEFUTIN",
          category: getTournamentCategory(tournament),
          groupName: `Eliminatorias · Ronda ${roundIndex + 1}`,
          groupIndex: null,
          roundIndex,
          phase: "playoffs",
          sourceKey: [tournament.id, "playoffs", roundIndex, String(match.id)].join("::"),
          matchId: match.id,
          team1: match.team1 || "",
          team2: match.team2 || "",
          refereeClosed: Boolean(match.referee_closed),
          round: roundIndex + 1,
        }))
    );
    return [...groupMatches, ...playoffMatches];
  });
  const unmatchedLegacyAssignedRefereeMatches = legacyAssignedRefereeMatches.filter((match) =>
    !normalizedLegacyMatchKeys.has(match.sourceKey)
  );
  const assignedRefereeMatches = isArbitro
    ? [...normalizedAssignedRefereeMatches, ...unmatchedLegacyAssignedRefereeMatches]
    : [];
  const hasPendingRefereeAssignments = assignedRefereeMatches.some((match) => !match.refereeClosed);
  const normalizedRefereeJornadas = isArbitro ? normalizarJornadasDeTurno(normalizedRefereeJourneyRows, currentUser?.id) : [];
  const legacyTournamentsForReferee = tournaments.map((tournament) => ({
    ...tournament,
    groups: (Array.isArray(tournament.groups) ? tournament.groups : [])
      .map((group, groupIndex) => ({
        ...group,
        matches: (Array.isArray(group?.matches) ? group.matches : []).filter((match) =>
          !normalizedLegacyMatchKeys.has([
            tournament.id, "groups", groupIndex, String(match.id),
          ].join("::"))
        ),
      }))
      .filter((group) => group?.name === "__INSCRIPCIONES__" || group.matches.length > 0),
    playoffs: (Array.isArray(tournament.playoffs) ? tournament.playoffs : [])
      .map((round, roundIndex) => Array.isArray(round)
        ? round.filter((match) => !normalizedLegacyMatchKeys.has([
            tournament.id, "playoffs", roundIndex, String(match.id),
          ].join("::")))
        : round)
      .filter((round) => Array.isArray(round) && round.length > 0),
  }));
  const legacyRefereeJornadas = isArbitro
    ? obtenerJornadasDeArbitro(legacyTournamentsForReferee, currentUser?.id)
    : [];
  const refereeJornadas = isArbitro
    ? [...normalizedRefereeJornadas, ...legacyRefereeJornadas]
    : [];
  // Las notificaciones solo cuentan jornadas con al menos un encuentro real
  // todavía pendiente de cierre. Las jornadas finalizadas siguen en el historial.
  const refereeJornadasActivas = refereeJornadas.filter((jornada) => {
    const matches = jornada.detallesPartidos.filter((detail) =>
      detail.instancia !== "Pendiente de fixture" && detail.matchId
    );
    return matches.length > 0 && matches.some((detail) =>
      String(detail.referee_id || "") === String(currentUser?.id || "") &&
      !detail.referee_closed
    );
  });
  const refereeAssignedMatchCount = refereeJornadasActivas.reduce((total, jornada) =>
    total + jornada.detallesPartidos.filter((detail) =>
      detail.instancia !== "Pendiente de fixture" && detail.matchId
    ).length, 0);
  const refereePendingMatchCount = refereeJornadasActivas.reduce((total, jornada) =>
    total + jornada.detallesPartidos.filter((detail) =>
      detail.instancia !== "Pendiente de fixture" &&
      detail.matchId &&
      String(detail.referee_id || "") === String(currentUser?.id || "") &&
      !detail.referee_closed
    ).length, 0);
  const getReferenteGroupMatchRound = (group, match, tournament) => {
    const matches = Array.isArray(group?.matches) ? group.matches : [];
    const teams = Array.isArray(group?.teams) ? group.teams : [];
    const isLeague = String(tournament?.format || "").trim().toLowerCase() === "league";
    const roundsAreMissing = isLeague && matches.length > 1 &&
      matches.every((item) => Number(item.round || 1) === 1);
    if (!roundsAreMissing) return Number(match.round || 1);

    const rotation = [...teams];
    if (rotation.length % 2 !== 0) rotation.push(null);
    const rounds = [];
    for (let roundIndex = 0; roundIndex < rotation.length - 1; roundIndex++) {
      const fixtures = [];
      for (let i = 0; i < rotation.length / 2; i++) {
        const team1 = rotation[i];
        const team2 = rotation[rotation.length - 1 - i];
        if (team1 != null && team2 != null) fixtures.push([team1, team2]);
      }
      rounds.push(fixtures);
      rotation.splice(1, 0, rotation.pop());
    }
    const firstTeam = teams[0];
    rounds.sort((a, b) => {
      const opponentIndex = (fixtures) => {
        const fixture = fixtures.find(([one, two]) => one === firstTeam || two === firstTeam);
        return teams.indexOf(fixture?.[0] === firstTeam ? fixture?.[1] : fixture?.[0]);
      };
      return opponentIndex(a) - opponentIndex(b);
    });
    const roundByPair = new Map();
    rounds.forEach((fixtures, index) => fixtures.forEach(([team1, team2]) => {
      roundByPair.set([team1, team2].sort().join("::"), index + 1);
    }));
    return roundByPair.get([match.team1, match.team2].sort().join("::")) || 1;
  };

  const referenteNormalizedNextJourney = referenteNormalizedNextJourneys[0] || null;

  const legacyReferenteNextMatch = (() => {
    if (!isReferente || !referenteParticipations.length || !tournaments.length) return null;
    const today = new Date();
    const todayKey = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
    const normalize = (value) => String(value || "").trim().toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const candidates = [];

    referenteParticipations.forEach((participation) => {
      const tournament = tournaments.find((item) => String(item.id) === String(participation.tournament_id));
      if (!tournament || tournament.fefutin_branch_id) return;
      const participationCategory = normalize(participation.category_label);
      (tournament.groups || []).forEach((group, groupIndex) => {
        if (group?.name === "__INSCRIPCIONES__") return;
        const groupCategory = normalize(group?.categoryLabel || group?.name || "");
        if (participationCategory && !participationCategory.includes("toda la tira") &&
            groupCategory && groupCategory !== participationCategory &&
            !groupCategory.endsWith(participationCategory) &&
            !participationCategory.endsWith(groupCategory)) return;
        (group?.matches || []).forEach((match) => {
          const clubName = normalize(participation.club_name);
          const isMyClub = normalize(match.team1) === clubName || normalize(match.team2) === clubName;
          if (!isMyClub || !match.team1 || !match.team2) return;
          const round = getReferenteGroupMatchRound(group, match, tournament);
          const matchDate = String(match.match_date || getFefutinMatchDate(round)).slice(0, 10);
          if (matchDate < todayKey) return;
          if (match.score1 !== null && match.score1 !== undefined &&
              match.score2 !== null && match.score2 !== undefined) return;
          candidates.push({ tournament, participation, match, groupIndex, round, matchDate });
        });
      });
    });
    candidates.sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.round - b.round);
    return candidates[0] || null;
  })();

  const referenteNextMatch = (() => {
    if (!referenteNormalizedNextJourney) return legacyReferenteNextMatch;
    const tournament = tournaments.find((item) =>
      String(item.id) === String(referenteNormalizedNextJourney.tournament_id)
    ) || {
      id: referenteNormalizedNextJourney.tournament_id,
      title: referenteNormalizedNextJourney.tournament_title || "Torneo FEFUTIN",
      game: `Fútbol · ${referenteNormalizedNextJourney.branch_name || ""}`,
    };
    return {
      tournament,
      round: Number(referenteNormalizedNextJourney.journey_number) || 1,
      matchDate: String(referenteNormalizedNextJourney.scheduled_date || "").slice(0, 10),
      turn_id: referenteNormalizedNextJourney.turn_id,
      turno: referenteNormalizedNextJourney.turno,
      turn_journey_id: referenteNormalizedNextJourney.turn_journey_id,
      normalized: true,
    };
  })();

  // La jornada del referente reúne sus partidos de todas las categorías
  // que estén programados para la misma fecha; no se agrupa por número de ronda.
  const legacyReferenteClubJornadaMatches = (() => {
    if (!referenteNextMatch?.tournament) return [];
    const normalize = (value) => String(value || "").trim().toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const participations = referenteParticipations.filter((item) =>
      String(item.tournament_id) === String(referenteNextMatch.tournament.id)
    );
    const matchesByKey = new Map();

    participations.forEach((participation) => {
      const clubName = normalize(participation.club_name);
      const participationCategory = normalize(participation.category_label);
      (referenteNextMatch.tournament.groups || []).forEach((group, groupIndex) => {
        if (group?.name === "__INSCRIPCIONES__") return;
        const groupCategory = normalize(group?.categoryLabel || group?.name || "");
        if (participationCategory && !participationCategory.includes("toda la tira") &&
            groupCategory && groupCategory !== participationCategory &&
            !groupCategory.endsWith(participationCategory) &&
            !participationCategory.endsWith(groupCategory)) return;
        (group?.matches || []).forEach((match) => {
          const isMyClub = normalize(match.team1) === clubName || normalize(match.team2) === clubName;
          const round = getReferenteGroupMatchRound(group, match, referenteNextMatch.tournament);
          const matchDate = String(match.match_date || getFefutinMatchDate(round)).slice(0, 10);
          if (!isMyClub || !match.team1 || !match.team2 || matchDate !== referenteNextMatch.matchDate) return;
          const key = String(groupIndex) + "-" + String(match.id || normalize(match.team1) + "::" + normalize(match.team2));
          if (!matchesByKey.has(key)) {
            matchesByKey.set(key, {
              match,
              groupIndex,
              categoryLabel: group?.categoryLabel || participation.category_label || group?.name || "",
              matchDate,
            });
          }
        });
      });
    });

    return [...matchesByKey.values()].sort((a, b) =>
      String(a.categoryLabel).localeCompare(String(b.categoryLabel), "es", { numeric: true })
    );
  })();

  const referenteClubJornadaMatches = referenteNormalizedNextJourney
    ? (Array.isArray(referenteNormalizedNextJourney.matches) ? referenteNormalizedNextJourney.matches : [])
        .map((match, index) => ({
          match,
          groupIndex: null,
          categoryLabel: match.categoria || match.category_name || `Categoría ${index + 1}`,
          matchDate: match.match_date || referenteNormalizedNextJourney.scheduled_date,
        }))
        .sort((a, b) => String(a.categoryLabel).localeCompare(String(b.categoryLabel), "es", { numeric: true }))
    : legacyReferenteClubJornadaMatches;

  // La planilla general incluye todos los partidos de la jornada compartida del turno,
  // mientras que las planillas individuales del referente se limitan a los partidos de su club.
  const referenteJornadaMatches = referenteNormalizedNextJourney
    ? (Array.isArray(referenteNormalizedNextJourney.all_matches) ? referenteNormalizedNextJourney.all_matches : [])
        .map((match, index) => ({
          match,
          groupIndex: null,
          categoryLabel: match.categoria || match.category_name || `Categoría ${index + 1}`,
          matchDate: match.match_date || referenteNormalizedNextJourney.scheduled_date,
        }))
        .sort((a, b) => String(a.categoryLabel).localeCompare(String(b.categoryLabel), "es", { numeric: true }))
    : referenteClubJornadaMatches;

  const openTournament = async (tournament) => {
    setActiveTournament(tournament);
    if (tournament?.fefutinNewSchema || tournament?.fefutin_branch_id) {
      setActiveFefutinTurn(null);
      const { data, error } = await supabase.rpc("get_fefutin_tournament_turns", {
        p_tournament_id: tournament.id,
      });
      if (error) {
        showNotice(error.message || "No se pudieron cargar los días de esta rama.");
        setFefutinTurnsForActiveTournament([]);
      } else {
        const availableTurns = data || [];
        setFefutinTurnsForActiveTournament(availableTurns);
        if (!availableTurns.length) {
          showNotice("Esta competencia todavía no tiene días y categorías conectados. Revisá la configuración FEFUTIN y volvé a ingresar.");
          setActiveView("fefutin-turns");
        } else if (availableTurns.length === 1) {
          // Si el torneo tiene un solo día, ingresar directamente a su competencia.
          setActiveFefutinTurn(availableTurns[0]);
          setActiveView("fefutin-turn-competition");
        } else {
          setActiveFefutinTurn(null);
          setActiveView("fefutin-turns");
        }
      }
      return;
    }
    setActiveView(
      tournament.format !== "league" && tournament.playoffs && tournament.playoffs.length > 0
        ? "playoffs"
        : "groups"
    );
  };

  const renderDivisionCard = (division, image, label) => (
    <section className="tc-home-division-section" key={division}>
      <button
        type="button"
        className={`tc-home-division-card ${division === "Futsal" || division === "Séniors" ? "tc-home-division-card--detail" : ""}`}
        onClick={() => {
          setTournamentDivisionFilter(division);
          setTournamentCategoryFilter("Todas");
          setActiveDivisionTournamentIndex(0);

          // Todas las ramas muestran primero el listado completo de torneos
          // disponibles. El usuario elige cuál quiere abrir.
          setActiveView("division-tournaments");
        }}
      >
        <img src={image} alt="" />
        <span>{label}</span>
      </button>
    </section>
  );


  return (
    <div className="cr-container tc-theme-clash">
      {showWelcome && activeView !== "admin-login" && (
        <section className="fefutin-welcome" aria-label="Bienvenida a FEFUTIN">
          <div className="fefutin-welcome-panel">
            <img src="/fefutin-logo-2026.png" alt="Logo FEFUTIN 2026" className="fefutin-welcome-logo" />
            <div className="fefutin-welcome-kicker">FEDERACIÓN DE FÚTBOL INFANTIL</div>
            <h1>FEFUTIN</h1>
            <p>Pasión, formación y competencia.</p>
            <button
              type="button"
              onClick={() => {
                try { sessionStorage.setItem("fefutin_welcome_seen", "1"); } catch {}
                setShowWelcome(false);
              }}
            >BIENVENIDOS</button>
          </div>
        </section>
      )}
      <TournamentNotice
        notice={notice}
        onClose={clearNotice}
        confirmation={confirmation}
        onResolveConfirmation={resolveConfirmation}
      />
      {showChampionCard && activeTournament?.status === "Finalizado" && (
        <ChampionCelebration
          tournament={activeTournament}
          clubLogos={fefutinTournamentClubs.map((club) => ({
            name: club.club_name,
            url: club.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl : "",
          }))}
          onClose={() => setShowChampionCard(false)}
        />
      )}
      <FefutinClubInviteGate currentUser={currentUser} onAccepted={async (clubId) => { const { data: { user: authUser } } = await supabase.auth.getUser(); const refreshedUser = await buildCurrentUser(authUser); if (!refreshedUser || refreshedUser.operationalMode !== "referente" || refreshedUser.clubId !== clubId) return false; setCurrentUser({ ...refreshedUser, clubId, activeReferenteClubId: clubId, operationalMode: "referente" }); setActiveView("home"); setActiveTournament(null); return true; }} />
      {isOperationalReferente && (
        <div style={{ width: "100%", maxWidth: "1100px", margin: "0 auto .5rem", padding: "0 .75rem", boxSizing: "border-box", display: "flex", justifyContent: "flex-end" }}>
          <button type="button" onClick={() => {
            sessionStorage.removeItem("fefutin_referente_session");
            sessionStorage.removeItem("fefutin_referente_person");
            setFefutinOperatorSession(null);
            window.location.reload();
          }} style={{ border: "1px solid #ff0000", borderRadius: "8px", padding: ".5rem .75rem", background: "#171c27", color: "#fff", fontWeight: 800, cursor: "pointer" }}>
            SALIR DEL MODO REFERENTE
          </button>
        </div>
      )}
      <Navbar
          onGoHome={handleGoHome}
          currentTitle={activeTournament?.title}
          tournamentCode={activeTournament?.code}
          currentUser={currentUser}
          tournaments={tournaments}
          isAdmin={isAdmin}
          canManageAccess={canManageAccess}
          pendingAccessCount={pendingNotificationCount}
          onGoAccessRequests={() => {
            setAccessActionError("");
            setManagementInboxTab(pendingClubApprovalsCount > 0 ? "funciones" : null);
            setActiveView("access-requests");
            void Promise.all([refreshPendingRequests(), loadManagedClubs()]).then(([, clubs]) => {
              if ((clubs || []).some((club) => !club.is_active)) setManagementInboxTab("funciones");
            });
          }}
          onGoStats={() => setActiveView("stats")}
          canAccessPayments={["admin", "directivo", "referente"].includes(currentUser?.role)}
          onGoPayments={() => setActiveView("fefutin-payments")}
          canAccessFinance={["admin", "directivo"].includes(currentUser?.role)}
          onGoFinance={() => setActiveView("fefutin-finance")}
          isArbitro={isArbitro}
          canEditRefereeCarnet={isArbitro || isPendingReferee}
          onGoMyCarnet={() => setActiveView("referee-carnets")}
          onGoCarnetDirectory={() => setActiveView("referee-carnet-directory")}
          onAdminClick={handleOpenAuth}
          onGoRegistration={handleOpenAuth}
          onLogout={handleLogout}
        />

      {activeView === "admin-login" && !isAdmin ? (
        <div className="tc-form-screen tc-auth-screen">
        <div className="cr-card tc-auth-card tc-auth-layout" style={{ margin: "auto" }}>
          <div className="cr-card-glow"></div>

          <section className="tc-auth-brand-panel">
          <div className="tc-auth-brand-content"
            style={{
              textAlign: "center",
              marginBottom: "1.5rem",
            }}
          >
            <img
              src="/fefutin-logo-2026.png"
              alt="Logo FEFUTIN 2026"
              className="tc-login-crest"
            />

            <div className="tc-auth-kicker"><span></span> PLATAFORMA DE TORNEOS DEPORTIVOS <span></span></div>
            <h1 className="cr-logo-title">FEFUTIN</h1>
            <p className="tc-auth-tagline">La pasión por el deporte nos une.</p>
            <div className="tc-auth-brand-note">
              <span className="tc-auth-brand-mark">⚽</span>
              <span>Organización · Competencia · Comunidad</span>
            </div>
          </div>
          </section>

          <section className="tc-auth-form-panel">
          <div className="tc-auth-tabs" style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
            <button type="button" onClick={() => setAuthMode("login")} className={authMode === "login" ? "cr-btn-gold" : "tc-form-back"} style={{ flex: 1, padding: "0.65rem" }}>Ingresar</button>
            <button type="button" onClick={() => setAuthMode("register")} className={authMode === "register" ? "cr-btn-gold" : "tc-form-back"} style={{ flex: 1, padding: "0.65rem" }}>Solicitar acceso</button>
          </div>

          <form
            className="tc-auth-form"
            onSubmit={authMode === "register" ? handleRegisterSubmit : handleAuthSubmit}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            {authMode === "register" && <div>
              <label style={{ display: "block", fontSize: "0.75rem", fontWeight: "bold", textTransform: "uppercase", color: "#d1d5db", marginBottom: "4px" }}>Nombre y apellido</label>
              <input type="text" placeholder="Ej: Juan Pérez" value={registerInput.username} onChange={(e) => setRegisterInput({ ...registerInput, username: e.target.value })} required minLength={3} className="cr-input" />
            </div>}

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: "0.75rem",
                  fontWeight: "bold",
                  textTransform: "uppercase",
                  color: "#d1d5db",
                  marginBottom: "4px",
                }}
              >
                <span className="tc-auth-field-icon" aria-hidden="true">✉</span> Email
              </label>

              <input
                type="email"
                placeholder="Ej: jugador@gmail.com"
                value={authInput.email}
                onChange={(e) =>
                  setAuthInput({
                    ...authInput,
                    email: e.target.value,
                  })
                }
                required
                className="cr-input"
              />
            </div>

            <div>
              <label
                style={{
                  display: "block",
                  fontSize: "0.75rem",
                  fontWeight: "bold",
                  textTransform: "uppercase",
                  color: "#d1d5db",
                  marginBottom: "4px",
                }}
              >
                <span><span className="tc-auth-field-icon" aria-hidden="true">◆</span> Contraseña</span>
                {true && (
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "#60a5fa",
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      padding: "2px 0 2px 8px",
                      textTransform: "none",
                    }}
                  >
                    {showPassword ? "Ocultar" : "Mostrar"}
                  </button>
                )}
              </label>

              <input
                type={showPassword ? "text" : "password"}
                placeholder="••••••••"
                value={authInput.password}
                onChange={(e) =>
                  setAuthInput({
                    ...authInput,
                    password: e.target.value,
                  })
                }
                required
                className="cr-input"
              />
            </div>

            {authMode === "register" && <div>
              <label style={{ display: "block", fontSize: "0.75rem", fontWeight: "bold", textTransform: "uppercase", color: "#d1d5db", marginBottom: "4px" }}>Solicito acceso como</label>
              <select value={registerInput.requestedRole} onChange={(e) => setRegisterInput({ ...registerInput, requestedRole: e.target.value })} className="cr-input" required>
                <option value="arbitro">Árbitro</option>
                <option value="referente">Referente de equipo</option>
                <option value="directivo">Directivo</option>
              </select>
              <p style={{ color: "#9ca3af", fontSize: "0.75rem", lineHeight: 1.45, margin: "0.35rem 0 0" }}>La solicitud debe ser aprobada por un administrador o directivo de FEFUTIN. Mientras tanto tendrás acceso público como visitante.</p>
            </div>}

            <button
              type="submit"
              className="cr-btn-gold tc-auth-submit"
              style={{
                marginTop: "0.5rem",
                padding: "0.55rem 1rem",
                borderBottom: "3px solid #522b00",
              }}
            >
              <><TCIcon name="shield" size={17} /> {authMode === "register" ? "Enviar solicitud" : "Ingresar"}</>
            </button>

            <div style={{ textAlign: "center", marginTop: "0.5rem" }}>
              <button type="button" onClick={() => { setActiveView("home"); setAuthMode("login"); setAuthInput({ email: "", password: "" }); setRegisterInput({ username: "", requestedRole: "arbitro" }); }} style={{ background: "transparent", border: "none", color: "#9ca3af", fontSize: "0.8rem", cursor: "pointer" }}>
                ← Volver a la plataforma pública
              </button>
            </div>
          </form>
          </section>
        </div>
        </div>
      ) : activeView === "access-requests" && canManageAccess ? (
        <div className="tc-form-screen" style={{ padding: "0", minHeight: "70vh" }}>
          <section className="cr-card" style={{ width: "100%", maxWidth: "100%", margin: "0", padding: "clamp(1rem, 3vw, 2rem)", boxSizing: "border-box" }}>
            <button type="button" className="tc-form-back" onClick={() => setActiveView("home")}>← Volver</button>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap", margin: "1rem 0 1.5rem" }}>
              <div>
                <p style={{ color: "#ff0000", fontWeight: 900, letterSpacing: "0.12em", fontSize: "0.72rem", margin: 0 }}>GESTIÓN DE USUARIOS</p>
                <h2 className="cr-title" style={{ margin: "0.35rem 0" }}>CENTRO DE GESTIÓN FEFUTIN</h2>
                <p style={{ color: "var(--tc-text, #fff)", opacity: 0.75, margin: 0 }}>Organizá las altas, bajas y registros desde estas cuatro secciones.</p>
              </div>
              <button type="button" className="tc-form-back" onClick={() => { setManagementInboxTab(null); setAccessActionError(""); refreshPendingRequests(); }} disabled={loadingAccessRequests}>↻ Reiniciar vista</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))", gap: ".65rem", margin: "1rem 0 1.4rem" }}>
              {[
                { id: "torneos", title: "TORNEOS", subtitle: "Inscripciones y participaciones", count: pendingClubTournamentRequestsCount, icon: "🏆" },
                { id: "jugadores", title: "JUGADORES", subtitle: "Llamados, altas y carnets", count: pendingPlayerApprovalsCount, icon: "⚽" },
                { id: "arbitros", title: "ÁRBITROS", subtitle: "Solicitudes, carnets y estadísticas", count: pendingAccessRequests.filter((r) => r.requested_role === "arbitro").length, icon: "🟨" },
                { id: "funciones", title: "FUNCIONES Y CLUBES", subtitle: "Clubes, referentes y directivos", count: pendingAccessRequests.filter((r) => ["referente", "directivo"].includes(r.requested_role)).length + pendingClubApprovalsCount, icon: "🏢" },
              ].map((item) => {
                const selected = managementInboxTab === item.id;
                return <button key={item.id} type="button" onClick={() => setManagementInboxTab(item.id)} aria-pressed={selected}
                  style={{ minWidth: 0, width: "100%", height: "100%", boxSizing: "border-box", overflow: "hidden", textAlign: "center", cursor: "pointer", border: selected ? "2px solid #ff0000" : "1px solid #555", borderRadius: "12px", background: selected ? "#ff0000" : "#111", color: "#fff", padding: ".75rem .3rem", boxShadow: selected ? "0 0 0 2px rgba(255,0,0,.18)" : "none" }}>
                  <span style={{ fontSize: "1.5rem" }}>{item.icon}</span>
                  <strong style={{ display: "block", width: "100%", minWidth: 0, marginTop: ".45rem", fontSize: "clamp(.68rem, 2.2vw, .95rem)", lineHeight: 1.15, letterSpacing: ".02em", overflowWrap: "anywhere", hyphens: "auto" }}>{item.title}</strong>
                  <span style={{ display: "block", width: "100%", minWidth: 0, color: "#ccc", fontSize: "clamp(.57rem, 1.7vw, .76rem)", lineHeight: 1.2, marginTop: ".25rem", overflowWrap: "anywhere", hyphens: "auto" }}>{item.subtitle}</span>
                  <span aria-label={item.count + " solicitudes pendientes"} style={{ display: "inline-block", maxWidth: "100%", boxSizing: "border-box", whiteSpace: "normal", overflowWrap: "anywhere", marginTop: ".6rem", color: "#fff", background: item.count > 0 ? "#ff0000" : "#3b3b3b", border: item.count > 0 ? "1px solid #ff0000" : "1px solid #555", borderRadius: "20px", padding: ".22rem .5rem", fontSize: "clamp(.55rem, 1.6vw, .68rem)", lineHeight: 1.15, fontWeight: 800 }}>{item.count > 0 ? item.count + " pendiente" + (item.count === 1 ? "" : "s") : "Sin pendientes"}</span>
                </button>;
              })}
            </div>
            {managementInboxTab && <>
            {accessActionError && <div role="alert" style={{ border: "1px solid #ff0000", color: "#fff", background: "#ff0000", borderRadius: "8px", padding: "0.8rem", marginBottom: "1rem" }}>{accessActionError}</div>}
            {(managementInboxTab === "arbitros" || managementInboxTab === "funciones") && (loadingAccessRequests ? (
              <p style={{ color: "#fff", textAlign: "center", padding: "2rem" }}>Cargando solicitudes...</p>
            ) : pendingAccessRequests.filter((request) => managementInboxTab === "arbitros" ? request.requested_role === "arbitro" : ["referente", "directivo"].includes(request.requested_role)).length === 0 && !(managementInboxTab === "funciones" && pendingClubApprovalsCount > 0) ? (
              <div style={{ border: "1px solid #555", borderRadius: "12px", padding: "2rem 1rem", textAlign: "center", color: "#fff" }}>
                <div style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>✓</div>
                <strong>{managementInboxTab === "arbitros" ? "No hay solicitudes de árbitros pendientes" : "No hay solicitudes de referentes o directivos pendientes"}</strong>
                <p style={{ opacity: 0.7, marginBottom: 0 }}>{managementInboxTab === "arbitros" ? "Las solicitudes de árbitros aparecerán aquí." : "Las solicitudes de referentes y directivos aparecerán aquí."}</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "0.85rem" }}>
                {pendingAccessRequests.filter((request) => managementInboxTab === "arbitros" ? request.requested_role === "arbitro" : ["referente", "directivo"].includes(request.requested_role)).map((request) => (
                  <article key={request.id} style={{ border: "1px solid #ff0000", borderRadius: "12px", background: "#111", padding: "1rem", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ color: "#fff", display: "block", fontSize: "1rem" }}>{request.username || "Sin nombre"}</strong>
                      <span style={{ color: "#ddd", display: "block", overflowWrap: "anywhere", fontSize: "0.88rem" }}>{request.email || "Sin email"}</span>
                      <span style={{ display: "inline-block", marginTop: "0.5rem", color: "#fff", background: "#ff0000", borderRadius: "20px", padding: "0.25rem 0.65rem", fontSize: "0.72rem", fontWeight: 800 }}>{request.requested_role === "directivo" ? "SOLICITA SER DIRECTIVO" : request.requested_role === "referente" ? "SOLICITA SER REFERENTE DE EQUIPO" : "SOLICITA SER ÁRBITRO"}</span>
                      {request.requested_role === "referente" && request.club_name && (
                        <div style={{ marginTop: ".8rem", padding: ".8rem", border: "1px solid #ff0000", borderRadius: "9px", background: "#1b1114" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: ".8rem" }}>
                            {request.logo_path && <img src={supabase.storage.from("fefutin-clubs").getPublicUrl(request.logo_path).data.publicUrl} alt={`Escudo de ${request.club_name}`} style={{ width: "64px", height: "64px", objectFit: "contain", borderRadius: "8px", background: "#fff" }} />}
                            <div>
                              <strong style={{ color: "#fff", display: "block" }}>{request.club_name}</strong>
                              <span style={{ color: "#ddd", fontSize: ".82rem" }}>{request.headquarters_address}</span>
                            </div>
                          </div>
                          {Array.isArray(request.selected_tournaments) && request.selected_tournaments.length > 0 && (
                            <div style={{ marginTop: ".7rem" }}>
                              <strong style={{ color: "#ffb3bf", fontSize: ".78rem" }}>TORNEOS SOLICITADOS</strong>
                              {request.selected_tournaments.map((item, index) => (
                                <div key={`${request.id}-torneo-${index}`} style={{ color: "#eee", fontSize: ".82rem", marginTop: ".25rem" }}>
                                  {item.title} · {item.category_label}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {request.requested_role === "referente" && !request.club_name && (
                        <small style={{ display: "block", color: "#fbbf24", marginTop: ".5rem" }}>Todavía no completó la ficha institucional del club.</small>
                      )}
                      <small style={{ display: "block", color: "#aaa", marginTop: "0.4rem" }}>Recibida: {request.created_at ? new Date(request.created_at).toLocaleString("es-AR") : "—"}</small>
                    </div>
                    {request.requested_role === "arbitro" && (
                      <div style={{ width: "100%", marginTop: ".9rem", padding: ".9rem", border: "1px solid #ff0000", borderRadius: "10px", background: "#1a1013" }}>
                        <strong style={{ display: "block", color: "#ffb3bf", fontSize: ".78rem", letterSpacing: ".06em" }}>FICHA PERSONAL POSTERIOR A LA APROBACIÓN</strong>
                        <p style={{ color: "#ccc", fontSize: ".82rem", margin: ".45rem 0 0" }}>Una vez aprobado el ingreso, el árbitro podrá entrar a FEFUTIN y completar por única vez sus datos personales y fotografía. La matrícula se asignará automáticamente al guardar la ficha.</p>
                      </div>
                    )}
                    <div style={{ display: "flex", gap: "0.55rem", flexWrap: "wrap", marginTop: ".75rem" }}>
                      <button type="button" className="cr-btn-gold" disabled={processingAccessId === request.id} onClick={() => handleAccessDecision(request.id, "approve", request)}>{processingAccessId === request.id ? "Procesando..." : "Aprobar"}</button>
                      <button type="button" className="tc-form-back" disabled={processingAccessId === request.id} onClick={() => handleAccessDecision(request.id, "reject", request)}>Desestimar</button>
                    </div>
                  </article>
                ))}
              </div>
            ))}

            {managementInboxTab === "jugadores" && <FefutinPlayerApprovals onChanged={refreshPendingRequests} />}

            {managementInboxTab === "torneos" && <FefutinClubTournamentRequests onChanged={async () => { await loadActiveClubs(); await refreshPendingRequests(); }} />}

            {managementInboxTab === "torneos" && <div style={{ borderTop: "1px solid #3a3a3a", marginTop: "1.75rem", paddingTop: "1.4rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".75rem", flexWrap: "wrap", marginBottom: ".9rem" }}>
                <div>
                  <h3 style={{ color: "#fff", margin: 0 }}>PARTICIPACIONES ACTIVAS</h3>
                  <p style={{ color: "#aaa", fontSize: ".82rem", margin: ".3rem 0 0" }}>Administrá las categorías y torneos en los que participa cada club.</p>
                </div>
                <button type="button" className="tc-form-back" onClick={loadActiveClubs} disabled={loadingActiveClubs}>↻ Actualizar participaciones</button>
              </div>
              {loadingActiveClubs ? (
                <p style={{ color: "#ddd", textAlign: "center", padding: "1rem" }}>Cargando participaciones...</p>
              ) : activeClubs.every((club) => !Array.isArray(club.tournaments) || club.tournaments.length === 0) ? (
                <p style={{ color: "#aaa", padding: ".5rem 0" }}>No hay participaciones activas para mostrar.</p>
              ) : (
                <div style={{ display: "grid", gap: ".8rem" }}>
                  {activeClubs.filter((club) => Array.isArray(club.tournaments) && club.tournaments.length > 0).map((club) => (
                    <article key={club.club_id} style={{ border: "1px solid #444", borderRadius: "10px", background: "#111", padding: ".9rem" }}>
                      <strong style={{ color: "#fff", display: "block", marginBottom: ".55rem" }}>{club.club_name}</strong>
                      {club.tournaments.map((tournament) => (
                        <div key={tournament.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".6rem", flexWrap: "wrap", marginTop: ".45rem", padding: ".55rem", background: "#1b1b1b", borderRadius: "8px" }}>
                          <span style={{ color: "#fff", fontSize: ".84rem" }}>{tournament.title} · {tournament.category_label}</span>
                          <button type="button" className="tc-form-back" onClick={() => handleRemoveClubTournament(club, tournament)} disabled={removingClubTournamentId === tournament.id} style={{ borderColor: "#ff0000", color: "#fff", background: "#ff0000", opacity: removingClubTournamentId === tournament.id ? .6 : 1 }}>
                            {removingClubTournamentId === tournament.id ? "Quitando..." : "Quitar inscripción"}
                          </button>
                        </div>
                      ))}
                    </article>
                  ))}
                </div>
              )}
            </div>}

            {managementInboxTab === "funciones" && <div style={{ borderTop: "1px solid #3a3a3a", marginTop: "1.75rem", paddingTop: "1.4rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.9rem" }}>
                <div>
                  <h3 style={{ color: "#fff", margin: 0 }}>CLUBES REGISTRADOS · PENDIENTES Y ACTIVOS</h3>
                  <p style={{ color: "#aaa", fontSize: "0.82rem", margin: "0.3rem 0 0" }}>Los clubes pendientes se aprueban acá. Una vez habilitados, aparecen en Ficha de equipos para administrar categorías y jugadores.</p>
                </div>
                <button type="button" className="tc-form-back" onClick={loadManagedClubs} disabled={loadingManagedClubs}>↻ Actualizar clubes</button>
              </div>
              {loadingManagedClubs ? (
                <p style={{ color: "#ddd", textAlign: "center", padding: "1rem" }}>Cargando registro de clubes...</p>
              ) : managedClubs.length === 0 ? (
                <p style={{ color: "#aaa", padding: "0.5rem 0" }}>Todavía no hay clubes registrados.</p>
              ) : (
                <div style={{ display: "grid", gap: "0.8rem" }}>
                  {managedClubs.map((club) => (
                    <article key={club.club_id} style={{ border: "1px solid #ff0000", borderRadius: "10px", background: "#111", padding: "0.9rem" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", flexWrap: "wrap" }}>
                        {club.logo_path && <img src={supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl} alt={`Escudo de ${club.club_name}`} style={{ width: "58px", height: "58px", objectFit: "contain", borderRadius: "8px", background: "#fff" }} />}
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ color: "#fff", display: "block" }}>{club.club_name}</strong>
                          <span style={{ color: "#ccc", fontSize: "0.82rem", display: "block" }}>{club.headquarters_address}</span>
                          <span style={{ color: "#aaa", fontSize: "0.78rem" }}>Referente: {club.referente_name || "Sin nombre"} · {club.referente_email || "Sin email"}</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap", marginTop: ".7rem" }}>
                        <span style={{ display: "inline-block", color: "#fff", background: club.is_active ? "#166534" : "#555", borderRadius: "20px", padding: ".22rem .65rem", fontSize: ".7rem", fontWeight: 800 }}>{club.is_active ? "ACTIVO" : "PENDIENTE DE APROBACIÓN"}</span>
                        <button type="button" className="tc-form-back" onClick={() => handleToggleClubActive(club)} disabled={updatingClubStatusId === club.club_id || (club.is_active && club.has_active_participations)} style={{ borderColor: club.is_active ? "#ff0000" : "#16a34a", color: "#fff", background: club.is_active ? "#991b1b" : "#166534", opacity: updatingClubStatusId === club.club_id || (club.is_active && club.has_active_participations) ? .6 : 1 }}>
                          {updatingClubStatusId === club.club_id ? "Procesando..." : club.is_active ? "Dar de baja" : "Aprobar y habilitar"}
                        </button>
                      </div>
                      {club.is_active && club.has_active_participations && <small style={{ display: "block", color: "#fbbf24", marginTop: ".45rem" }}>Para darlo de baja, primero quitá sus participaciones activas desde Torneos.</small>}
                    </article>
                  ))}
                </div>
              )}
            </div>}

            {managementInboxTab === "funciones" && <div style={{ borderTop: "1px solid #3a3a3a", marginTop: "1.75rem", paddingTop: "1.4rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".75rem", flexWrap: "wrap", marginBottom: ".9rem" }}>
                <div>
                  <h3 style={{ color: "#fff", margin: 0 }}>REFERENTES Y DIRECTIVOS ACTIVOS</h3>
                  <p style={{ color: "#aaa", fontSize: ".82rem", margin: ".3rem 0 0" }}>Las bajas conservan el historial y los registros institucionales.</p>
                </div>
                <button type="button" className="tc-form-back" onClick={loadActiveInstitutionalUsers} disabled={loadingInstitutionalUsers}>↻ Actualizar funciones</button>
              </div>
              {loadingInstitutionalUsers ? (
                <p style={{ color: "#ddd", textAlign: "center", padding: "1rem" }}>Cargando referentes y directivos...</p>
              ) : activeInstitutionalUsers.length === 0 ? (
                <p style={{ color: "#aaa", padding: ".5rem 0" }}>No hay referentes o directivos activos para mostrar.</p>
              ) : (
                <div style={{ display: "grid", gap: ".7rem" }}>
                  {activeInstitutionalUsers.map((user) => (
                    <article key={user.user_id} style={{ border: "1px solid #444", borderRadius: "10px", background: "#111", padding: ".85rem", display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".8rem", flexWrap: "wrap" }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ color: "#fff", display: "block" }}>{user.username || "Sin nombre"}</strong>
                        <span style={{ color: "#aaa", fontSize: ".82rem", display: "block", overflowWrap: "anywhere" }}>{user.email || "Sin email registrado"}</span>
                        <span style={{ display: "inline-block", marginTop: ".4rem", color: "#fff", background: user.role === "directivo" ? "#343434" : "#ff0000", borderRadius: "20px", padding: ".22rem .6rem", fontSize: ".7rem", fontWeight: 800 }}>{user.role === "directivo" ? "DIRECTIVO" : "REFERENTE"}</span>
                        {user.club_name && <span style={{ color: "#ccc", fontSize: ".8rem", display: "block", marginTop: ".35rem" }}>Club: {user.club_name}</span>}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: ".35rem" }}>
                        <button type="button" className="tc-form-back" onClick={() => handleDeactivateInstitutionalUser(user)} disabled={deactivatingInstitutionalUserId === user.user_id || (user.role === "referente" && user.has_active_participations)} style={{ borderColor: "#ff0000", color: "#fff", background: "#ff0000", opacity: deactivatingInstitutionalUserId === user.user_id || (user.role === "referente" && user.has_active_participations) ? .6 : 1 }}>
                          {deactivatingInstitutionalUserId === user.user_id ? "Procesando..." : "Dar de baja"}
                        </button>
                        {user.role === "referente" && user.has_active_participations && <small style={{ color: "#fbbf24", maxWidth: "220px", textAlign: "right" }}>Primero quitá las participaciones del club desde Torneos.</small>}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>}

                        {managementInboxTab === "arbitros" && <div style={{ borderTop: "1px solid #3a3a3a", marginTop: "1.75rem", paddingTop: "1.4rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.9rem" }}>
                <div>
                  <h3 style={{ color: "#fff", margin: 0 }}>ÁRBITROS ACTIVOS</h3>
                  <p style={{ color: "#aaa", fontSize: "0.82rem", margin: "0.3rem 0 0" }}>Desde aquí podés dar de baja una cuenta sin borrar sus partidos ni sus estadísticas.</p>
                </div>
                <button type="button" className="tc-form-back" onClick={loadActiveReferees} disabled={loadingActiveReferees}>↻ Actualizar árbitros</button>
              </div>

              {loadingActiveReferees ? (
                <p style={{ color: "#ddd", textAlign: "center", padding: "1rem" }}>Cargando árbitros...</p>
              ) : activeReferees.length === 0 ? (
                <p style={{ color: "#aaa", padding: "0.5rem 0" }}>No hay árbitros activos para mostrar.</p>
              ) : (
                <div style={{ display: "grid", gap: "0.7rem" }}>
                  {activeReferees.map((referee) => (
                    <article key={referee.id} style={{ border: "1px solid #444", borderRadius: "10px", background: "#111", padding: "0.85rem", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.8rem", flexWrap: "wrap" }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ color: "#fff", display: "block" }}>{referee.username || "Árbitro sin nombre"}</strong>
                        <span style={{ color: "#aaa", fontSize: "0.82rem", overflowWrap: "anywhere" }}>{referee.email || "Sin email registrado"}</span>
                      </div>
                      <div style={{ display: "flex", gap: ".45rem", flexWrap: "wrap" }}>
                      <button type="button" className="tc-form-back" onClick={() => handleResetRefereeCarnet(referee)} disabled={resettingRefereeId === referee.id} style={{ borderColor: "#777", color: "#fff", background: "#333" }}>
                        {resettingRefereeId === referee.id ? "Borrando ficha..." : "Borrar ficha y carnet"}
                      </button>
                      <button
                        type="button"
                        className="tc-form-back"
                        onClick={() => handleDeactivateReferee(referee)}
                        disabled={deactivatingRefereeId === referee.id}
                        style={{ borderColor: "#ff0000", color: "#fff", background: "#ff0000", opacity: deactivatingRefereeId === referee.id ? 0.6 : 1 }}
                      >
                        {deactivatingRefereeId === referee.id ? "Procesando..." : "Dar de baja"}
                      </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
              <div style={{ marginTop: "1.2rem" }}>
                <RefereeCarnets currentUser={currentUser} canManage={true} onBack={() => setManagementInboxTab("arbitros")} />
                <RefereeStats onBack={() => setManagementInboxTab("arbitros")} canManageAccess={true} onDeactivateReferee={handleDeactivateReferee} />
              </div>
            </div>}
            </>}
          </section>
        </div>
      ) : activeView === "referee-carnets" && (isArbitro || isPendingReferee) ? (
        <RefereeCarnets currentUser={currentUser} canManage={false} onSaved={() => setRefereeCarnetComplete(true)} onBack={() => setActiveView("home")} />
      ) : activeView === "referee-carnet-directory" && canManageAccess ? (
        <RefereeCarnets currentUser={currentUser} canManage={true} onBack={() => setActiveView("home")} />
      ) : activeView === "stats" && isAdmin ? (
        <div className="tc-form-screen tc-stats-screen">
          <AdminStats onBack={() => setActiveView("home")} />
        </div>
      ) : activeView === "referee-pre-jornada" && canManageAccess ? (
        <div className="tc-form-screen tc-stats-screen">
          <RefereePreJornadaErrorBoundary onBack={() => setActiveView("home")}>
            <RefereePreJornada onBack={() => setActiveView("home")} />
          </RefereePreJornadaErrorBoundary>
        </div>
      ) : activeView === "referee-stats" && canViewRefereeStats ? (
        <div className="tc-form-screen tc-stats-screen">
          <RefereeStats onBack={() => setActiveView("home")} canManageAccess={canManageAccess} onDeactivateReferee={handleDeactivateReferee} />
        </div>
      ) : activeView === "disciplinary-review" && canManageAccess ? (
        <FefutinDisciplinaryReview onBack={() => setActiveView("home")} />
      ) : activeView === "sheet-archive" && canManageAccess ? (
        <FefutinSheetArchive mode="archive" currentUser={currentUser} onBack={() => setActiveView("home")} />
      ) : activeView === "referee-normalized-match" && normalizedMatchToOpen && activeTournament ? (
        <section className="tc-form-screen" style={{ width: "100%", maxWidth: "100%", padding: "1rem", boxSizing: "border-box" }}>
          <button type="button" className="tc-form-back" onClick={async () => { setNormalizedMatchToOpen(null); await refreshRefereeJourneyData(); setActiveView(normalizedMatchReturnView); }}>← Volver</button>
          <FefutinMatchSheet
            tournament={activeTournament}
            match={normalizedMatchToOpen}
            initialSide={normalizedMatchToOpen.initialSide || "local"}
            categoryLabel={normalizedMatchToOpen.categoria || normalizedMatchToOpen.category_label || ""}
            isReferee={isArbitro}
            isAdmin={isAdmin || isDirectivo}
            onCloseCategory={({ matchId }) => handleCloseMatch({ normalizedMatchId: matchId })}
            onClose={async ({ refresh = false } = {}) => { setNormalizedMatchToOpen(null); setActiveView(normalizedMatchReturnView); if (refresh) await refreshRefereeJourneyData(); }}
          />
        </section>
      ) : activeView === "fefutin-turns" && activeTournament ? (
        <>
        <style>{".tc-fefutin-turns .tc-fefutin-screen-hero{background:linear-gradient(145deg,#202938 0%,#171c27 58%,#111720 100%)!important;border:1px solid rgba(174,184,199,.2)!important;box-shadow:0 12px 28px rgba(0,0,0,.24),inset 0 1px 0 rgba(255,255,255,.045)}.tc-fefutin-turns .tc-fefutin-turn-card{position:relative;overflow:hidden;background:linear-gradient(145deg,#222b3a,#151b26)!important;border:1px solid rgba(174,184,199,.22)!important;border-left:3px solid #ff0000!important;border-radius:12px!important;box-shadow:0 7px 18px rgba(0,0,0,.2),inset 0 1px rgba(255,255,255,.05);transition:transform .22s ease,border-color .22s ease,box-shadow .22s ease!important}.tc-fefutin-turns .tc-fefutin-turn-card:hover{transform:translateY(-3px);border-color:rgba(255,0,0,.5)!important;box-shadow:0 12px 24px rgba(0,0,0,.28),0 0 16px rgba(255,0,0,.1)}.tc-fefutin-turns .tc-fefutin-create-turn{background:linear-gradient(145deg,#303a4b,#1b2330)!important;border:1px dashed rgba(255,0,0,.58)!important;border-radius:10px!important;color:#f5d9de!important;transition:transform .2s ease,background .2s ease!important}.tc-fefutin-turns .tc-fefutin-create-turn:hover{transform:translateY(-2px);background:linear-gradient(145deg,#3a2631,#202938)!important}@media(prefers-reduced-motion:reduce){.tc-fefutin-turns *,.tc-fefutin-turns *:before,.tc-fefutin-turns *:after{animation:none!important;transition:none!important}.tc-fefutin-turns .tc-fefutin-turn-card:hover,.tc-fefutin-turns .tc-fefutin-create-turn:hover{transform:none!important}}"}</style>
          <section className="tc-form-screen tc-fefutin-turns" style={{ width: "100%", maxWidth: "100%", padding: "1rem", boxSizing: "border-box", color: "#fff" }}>
          <button type="button" className="tc-form-back" onClick={() => setActiveView("home")}>← Volver</button>
          <header className="tc-fefutin-screen-hero" style={{ margin: "1rem 0", padding: "1.1rem", background: "#101010", border: "1px solid #ff0000", borderRadius: "12px", textAlign: "center" }}>
            <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".12em" }}>FEFUTIN · {getTournamentDivision(activeTournament).toLocaleUpperCase("es")}</small>
            <h2 style={{ color: "#fff", margin: ".4rem 0", letterSpacing: ".04em" }}>TORNEOS DE {getTournamentDivision(activeTournament).toLocaleUpperCase("es")}</h2>
            <p style={{ color: "#bbb", margin: 0, fontSize: ".86rem" }}>Seleccioná el día para continuar.</p>
          </header>
          <div className="tc-fefutin-turn-grid" style={{ display: "grid", gap: ".7rem" }}>
            {fefutinTurnsForActiveTournament.map((turn) => (
              <button key={turn.turn_id} type="button" className="tc-fefutin-turn-card" onClick={() => { setActiveFefutinTurn(turn); setActiveView("fefutin-turn-competition"); }} style={{ display: "grid", gap: ".4rem", padding: "1rem", border: "1px solid #ff0000", borderRadius: "10px", background: "#171c27", color: "#fff", textAlign: "left" }}>
                <strong style={{ color: "#ff0000", fontSize: "1rem" }}>{turn.turno.charAt(0).toLocaleUpperCase("es") + turn.turno.slice(1)}</strong>
                <span style={{ color: "#ddd", fontSize: ".82rem" }}>{(turn.categories || []).map((category) => category.name).join(" · ") || "Sin categorías configuradas"}</span>
                <small style={{ color: "#aaa" }}>Estado: {turn.turn_status}</small>
              </button>
            ))}
            {!fefutinTurnsForActiveTournament.length && <p style={{ color: "#bbb", textAlign: "center" }}>Esta rama todavía no tiene días configurados. Revisá la configuración de la competencia.</p>}
          </div>
        </section>
        </>
      ) : activeView === "fefutin-turn-competition" && activeTournament && activeFefutinTurn ? (
        <FefutinTurnCompetition
          tournament={activeTournament}
          turn={activeFefutinTurn}
          currentUser={currentUser}
          isAdmin={isAdmin}
          isDirectivo={isDirectivo}
          isReferee={isArbitro}
          onBack={async () => {
            await refreshRefereeJourneyData();
            const { data: refreshedTurns, error: refreshTurnsError } = await supabase.rpc("get_fefutin_tournament_turns", {
              p_tournament_id: activeTournament.id,
            });
            if (!refreshTurnsError) setFefutinTurnsForActiveTournament(refreshedTurns || []);
            setActiveView("fefutin-turns");
          }}
        />
      ) : activeView === "referee-designations" && isArbitro ? (
        <div className="tc-form-screen" style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box", padding: "clamp(.6rem, 2vw, 1rem)", minHeight: "70vh" }}>
          <section style={{ width: "100%", maxWidth: "100%", minWidth: 0, boxSizing: "border-box", margin: "0 auto", padding: "clamp(.75rem, 2vw, 1rem)", background: "#101010", border: "1px solid #ff0000", borderRadius: "12px", color: "#fff" }}>
            <button type="button" className="tc-form-back" onClick={() => setActiveView("home")}>← Volver</button>
            <h2 style={{ color: "#fff", margin: "1rem 0 .35rem", letterSpacing: ".06em" }}>MIS DESIGNACIONES</h2>
            <p style={{ color: "#ccc", fontSize: ".82rem", marginTop: 0 }}>Tus jornadas asignadas, todos sus encuentros y las planillas que tenés que completar.</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: ".55rem", margin: ".6rem 0 1rem" }}>
              <button type="button" onClick={async () => { await fetchTournaments(); await refreshRefereeJourneyData(); }} style={{ minWidth: 0, padding: ".75rem .45rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#fff", color: "#171c27", fontWeight: 900, fontSize: ".72rem", cursor: "pointer" }}>↻ ACTUALIZAR DESIGNACIONES</button>
            </div>
            <FefutinRefereeJornadaSheets
              jornadas={refereeJornadas}
              currentUser={currentUser}
              onOpenMatch={(detail) => {
                const tournament = tournaments.find((item) => String(item.id) === String(detail.tournament_id));
                if (!tournament) {
                  showNotice("No se encontró el torneo de este encuentro. Actualizá la página e intentá nuevamente.");
                  return;
                }
                setActiveTournament(tournament);
                if (detail.phase === "normalized") {
                  setNormalizedMatchReturnView("referee-designations");
                  setNormalizedMatchToOpen(detail);
                  setActiveView("referee-normalized-match");
                  return;
                }
                setRefereeMatchToOpen({
                  phase: detail.phase || "groups",
                  groupIndex: detail.groupIndex,
                  roundIndex: detail.roundIndex,
                  matchId: detail.matchId,
                });
                setActiveView(tournament.format === "single_elimination" ? "playoffs" : "groups");
              }}
            />
          </section>
        </div>
      ) : activeView === "admin-tournaments" && canManageTournaments ? (
        <main className="tc-form-screen" style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box", padding: "1rem", color: "#fff" }}>
          <section style={{ width: "100%", maxWidth: "1000px", margin: "0 auto", padding: "clamp(1rem, 3vw, 1.4rem)", boxSizing: "border-box", background: "#090909", border: "1px solid #ff0000", borderRadius: "16px" }}>
            <button type="button" className="tc-form-back" onClick={() => setActiveView("home")}>← Volver</button>
            <header style={{ margin: "1rem 0", padding: "1rem", textAlign: "center", background: "#171c27", border: "1px solid rgba(255,0,0,.65)", borderRadius: "12px" }}>
              <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".14em" }}>FEFUTIN · ADMINISTRACIÓN</small>
              <h1 style={{ color: "#fff", margin: ".45rem 0", fontSize: "clamp(1.35rem, 4vw, 1.9rem)" }}>MIS TORNEOS</h1>
              <p style={{ color: "#d1d5db", margin: 0, fontSize: ".88rem" }}>Todos los torneos creados. Desde aquí podés ingresar a gestionarlos o eliminarlos.</p>
            </header>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".7rem", flexWrap: "wrap", marginBottom: "1rem" }}>
              <strong style={{ color: "#fff" }}>{tournaments.length} torneo(s) creado(s)</strong>
              <button type="button" onClick={fetchTournaments} disabled={loading} style={{ padding: ".65rem .9rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#fff", color: "#171c27", fontWeight: 900, cursor: loading ? "wait" : "pointer" }}>{loading ? "ACTUALIZANDO…" : "↻ ACTUALIZAR"}</button>
            </div>
            {loading ? (
              <p role="status" style={{ color: "#d1d5db", textAlign: "center", padding: "1.5rem" }}>Cargando todos los torneos…</p>
            ) : tournaments.length === 0 ? (
              <p style={{ color: "#d1d5db", textAlign: "center", padding: "1.5rem", background: "#171c27", borderRadius: "10px" }}>Todavía no hay torneos creados.</p>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: ".8rem" }}>
                {tournaments.map((t) => {
                  const days = (Array.isArray(t.normalizedTurnos) ? t.normalizedTurnos : [])
                    .map((turn) => String(turn.turno || "").trim()).filter(Boolean);
                  const branch = t.normalizedBranchName || getTournamentDivision(t);
                  const categories = Array.isArray(t.normalizedCategories) && t.normalizedCategories.length
                    ? t.normalizedCategories
                    : [getTournamentCategory(t)].filter((value) => value && value !== "Sin categoría");
                  return (
                    <article key={t.id} style={{ minWidth: 0, position: "relative", display: "flex", flexDirection: "column", gap: ".55rem", padding: "1rem", paddingTop: canDeleteTournaments ? "2.8rem" : "1rem", background: "linear-gradient(145deg,#20212a,#111216)", border: "1px solid rgba(255,255,255,.24)", borderLeft: "4px solid #ff0000", borderRadius: "12px" }}>
                      {canDeleteTournaments && (
                        <button type="button" title="Eliminar torneo" aria-label={`Eliminar torneo ${t.title || "sin nombre"}`} disabled={deletingTournamentId === t.id} onClick={() => handleDeleteTournament(t)} style={{ position: "absolute", top: "9px", right: "9px", width: "34px", height: "34px", display: "grid", placeItems: "center", padding: 0, color: "#ff0000", background: "rgba(255,0,0,.12)", border: "1px solid rgba(255,0,0,.7)", borderRadius: "8px", cursor: deletingTournamentId === t.id ? "not-allowed" : "pointer" }}>
                          {deletingTournamentId === t.id ? "…" : <TCIcon name="trash" size={17} />}
                        </button>
                      )}
                      <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".08em" }}>TORNEO</small>
                      <h2 style={{ color: "#fff", fontSize: "1.05rem", lineHeight: 1.25, margin: 0, overflowWrap: "anywhere" }}>{t.title || "Torneo sin nombre"}</h2>
                      <p style={{ color: "#d1d5db", fontSize: ".82rem", lineHeight: 1.5, margin: 0 }}>
                        {branch}{days.length ? " · " + days.map((day) => day.charAt(0).toLocaleUpperCase("es") + day.slice(1)).join(" · ") : t.normalizedTurno ? " · " + t.normalizedTurno : ""}
                      </p>
                      {categories.length > 0 && <p style={{ color: "#c7c7cc", fontSize: ".78rem", lineHeight: 1.45, margin: 0 }}>Categorías: {categories.join(" · ")}</p>}
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".5rem", marginTop: "auto", paddingTop: ".35rem" }}>
                        <small style={{ color: "#d1d5db" }}>{t.status || t.estado || "Creado"}</small>
                        <button type="button" onClick={() => openTournament(t)} style={{ minHeight: "40px", padding: ".6rem .85rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: "pointer" }}>INGRESAR →</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      ) : activeView === "division-tournaments" ? (
        <main className="tc-form-screen tc-division-tournaments-screen" style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box", padding: "1rem", color: "#fff" }}>
          <section className="tc-fefutin-division-shell" style={{ width: "100%", maxWidth: "760px", margin: "0 auto", padding: "clamp(1rem, 4vw, 1.5rem)", boxSizing: "border-box", background: "#090909", border: "1px solid #ff0000", borderRadius: "18px" }}>
            <button type="button" className="tc-form-back" onClick={() => setActiveView("home")}>
              <span aria-hidden="true">←</span> Volver
            </button>

            <header className="tc-fefutin-screen-hero" style={{ margin: ".5rem 0 1.4rem", padding: "1.2rem .75rem", textAlign: "center", background: "linear-gradient(120deg, #171c27 0%, #101116 72%, rgba(255,0,0,.34) 100%)", border: "1px solid rgba(255,0,0,.7)", borderRadius: "14px" }}>
              <small style={{ display: "block", color: "#ff0000", fontWeight: 900, letterSpacing: ".14em", fontSize: ".72rem" }}>FEFUTIN · {tournamentDivisionFilter.toLocaleUpperCase("es")}</small>
              <h1 style={{ margin: ".55rem 0 .4rem", color: "#fff", fontSize: "clamp(1.35rem, 5vw, 2rem)", lineHeight: 1.15, letterSpacing: ".025em" }}>TORNEOS DE {tournamentDivisionFilter.toLocaleUpperCase("es")}</h1>
              <p style={{ margin: 0, color: "#c8c8ce", fontSize: ".9rem", lineHeight: 1.5 }}>Seleccioná una competencia para continuar.</p>
            </header>

            {(() => {
              const branchTournaments = filteredTournaments.filter((t) => getTournamentDivision(t) === tournamentDivisionFilter);
              if (!branchTournaments.length) {
                return <p style={{ color: "#ccc", textAlign: "center", padding: "1.5rem .5rem" }}>Todavía no hay competencias disponibles en esta rama.</p>;
              }

              return (
                <div className="tc-fefutin-tournament-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", gap: ".85rem" }}>
                  {branchTournaments.map((t) => {
                    return (
                      <article key={t.displayKey || t.id} className="tc-fefutin-tournament-card" style={{ minWidth: 0, position: "relative", padding: "1rem", background: "linear-gradient(145deg, #20212a, #111216)", border: "1px solid rgba(255,255,255,.72)", borderLeft: "4px solid #ff0000", borderRadius: "13px", boxShadow: "0 8px 20px rgba(0,0,0,.24)" }}>
                        <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".08em" }}>COMPETENCIA</small>
                        <h2 style={{ margin: ".45rem 0", color: "#fff", fontSize: "1.12rem", lineHeight: 1.25, overflowWrap: "anywhere" }}>{t.title || "Torneo sin nombre"}</h2>
                        <p style={{ margin: "0 0 .85rem", color: "#ddd", fontSize: ".9rem" }}>
                          Días: {(Array.isArray(t.normalizedTurnos) ? t.normalizedTurnos : [])
                            .map((turn) => String(turn.turno || "").trim())
                            .filter(Boolean)
                            .map((day) => day.charAt(0).toLocaleUpperCase("es") + day.slice(1))
                            .join(" · ") || String(t.fefutin_turno || t.normalizedTurno || "A confirmar")}
                        </p>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".5rem", flexWrap: "wrap" }}>
                          <small style={{ color: "#c7c7cc", border: "1px solid #777", borderRadius: "999px", padding: ".3rem .6rem" }}>{t.status || "En preparación"}</small>
                          <button type="button" onClick={() => openTournament(t)} style={{ minHeight: "42px", padding: ".65rem .9rem", border: "1px solid #ff0000", borderRadius: "9px", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: "pointer" }}>INGRESAR →</button>
                        </div>
                        {canDeleteTournaments && (
                          <button
                            type="button"
                            title="Eliminar torneo"
                            aria-label={`Eliminar torneo ${t.title || "sin nombre"}`}
                            disabled={deletingTournamentId === t.id}
                            onClick={() => handleDeleteTournament(t)}
                            style={{ position: "absolute", top: "9px", right: "9px", width: "32px", height: "32px", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, color: "#ff0000", background: "rgba(255,0,0,.35)", border: "1px solid rgba(255,0,0,.65)", borderRadius: "7px", cursor: deletingTournamentId === t.id ? "not-allowed" : "pointer" }}
                          >
                            {deletingTournamentId === t.id ? "…" : <TCIcon name="trash" size={16} />}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              );
            })()}
          </section>
        </main>
      ) : activeView === "referente-solicitar-torneo" && (isReferente || isDirectivo) && currentUser?.approvalStatus === "aprobado" && (isDirectivo || currentUser?.clubId) ? (
        <ReferenteTorneoSolicitudes
          tournaments={tournaments}
          currentUser={currentUser}
          onBack={() => setActiveView("home")}
          onRefresh={fetchTournaments}
          onSubmitted={() => showNotice("La solicitud quedó pendiente de aprobación por Admin o Directivo.")}
        />
      ) : activeView === "referente-inscripcion" && canAccessClubManagement ? (
        <ReferenteInscripcion
          tournaments={tournaments}
          currentUser={currentUser}
          onBack={() => setActiveView("home")}
          onSubmitted={async (result = {}) => {
            const { data: { user } } = await supabase.auth.getUser();
            const refreshedUser = await buildCurrentUser(user);
            setCurrentUser(refreshedUser);
            setActiveView("home");
            showNotice(result.notice || "✅ Inscripción enviada. Quedó pendiente de aprobación por administración o un directivo.");
          }}
        />
      ) : ["referente-equipos", "referente-torneos"].includes(activeView) && canAccessClubManagement ? (
        <ReferenteEquipos
          currentUser={currentUser}
          mode={activeView === "referente-torneos" ? "torneos" : "equipos"}
          readOnly={isAdmin}
          onBack={() => setActiveView("home")}
          onOpenTeams={() => setActiveView("referente-equipos")}
          onGoToPayments={() => { setAutoGenerateFefutinTransfer(true); setActiveView("fefutin-payments"); }}
          onOpenTournament={(participation) => {
            const normalizeTournamentText = (value) => String(value || "").trim().toLocaleLowerCase("es");
            const participationCategory = normalizeTournamentText(participation?.category_label);
            const tournament = tournaments.find((item) => {
              const tournamentCategory = normalizeTournamentText(getTournamentCategory(item));
              return normalizeTournamentText(item.title) === normalizeTournamentText(participation?.tournament_title) &&
                (participationCategory === tournamentCategory || participationCategory.endsWith(tournamentCategory));
            });
            if (!tournament) {
              showNotice("No encontramos esta competencia en la lista actual. Actualizá los torneos e intentá nuevamente.");
              return;
            }
            openTournament(tournament);
          }}
        />
      ) : activeView === "fefutin-payments" && ["admin", "directivo", "referente"].includes(currentUser?.role) ? (
        <FefutinPayments currentUser={currentUser} onBack={handleGoHome} autoGenerateTransfer={autoGenerateFefutinTransfer} onTransferReady={() => setAutoGenerateFefutinTransfer(false)} />
      ) : activeView === "fefutin-finance" && ["admin", "directivo"].includes(currentUser?.role) ? (
        <FefutinFinance currentUser={currentUser} onBack={handleGoHome} />
      ) : activeView === "home" ? (
        <div className="tc-home-screen">
        <div
          className="cr-card tc-home-panel"
          style={{
            width: "100%",
            maxWidth: "980px",
            margin: "auto",
          }}
        >
          <style>{`
            .tc-home-management-card {
              position: relative; isolation: isolate; overflow: hidden;
              min-height: 124px; padding: 1rem 1.1rem;
              display: flex; flex-direction: column; align-items: flex-start;
              justify-content: center; gap: .55rem; text-align: left;
              background:
                radial-gradient(ellipse at 88% 8%, rgba(255,255,255,.20), transparent 34%),
                linear-gradient(132deg, #ff0000 0%, #ff0000 48%, #ff0000 100%);
              border: 1px solid rgba(255,255,255,.38); border-radius: 16px;
              color: #fff; cursor: pointer;
              box-shadow: 0 9px 22px rgba(255, 0, 0, .28), inset 0 1px 0 rgba(255,255,255,.25);
              transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease;
            }
            .tc-home-management-card::before {
              content: ""; position: absolute; z-index: 0; pointer-events: none;
              inset: 0; opacity: .9;
              background:
                radial-gradient(circle at 82% 18%, rgba(255,255,255,.95) 0 1.3px, transparent 2px),
                radial-gradient(circle at 88% 27%, rgba(255,255,255,.82) 0 2px, transparent 2.8px),
                radial-gradient(circle at 75% 32%, rgba(255,255,255,.72) 0 1px, transparent 1.8px),
                radial-gradient(circle at 94% 13%, rgba(255,255,255,.9) 0 1.5px, transparent 2.3px),
                radial-gradient(circle at 69% 12%, rgba(255,255,255,.65) 0 1px, transparent 1.8px),
                radial-gradient(circle at 91% 43%, rgba(255,255,255,.78) 0 1.2px, transparent 2px),
                radial-gradient(ellipse at 100% 0%, rgba(255,255,255,.24), transparent 38%);
            }
            .tc-home-management-card::after {
              content: ""; position: absolute; z-index: 0; pointer-events: none;
              width: 175px; height: 135px; right: -48px; top: -58px;
              border-radius: 48% 52% 61% 39%;
              background:
                radial-gradient(ellipse at 42% 55%, rgba(255,255,255,.28) 0 10%, transparent 11%),
                radial-gradient(ellipse at 60% 35%, rgba(255,255,255,.18) 0 17%, transparent 18%),
                radial-gradient(ellipse at 75% 70%, rgba(255,255,255,.22) 0 8%, transparent 9%);
              transform: rotate(-18deg);
              filter: blur(.2px);
            }
            .tc-home-management-card > * { position: relative; z-index: 1; }
            .tc-home-management-card:hover {
              transform: translateY(-3px); border-color: rgba(255,255,255,.82);
              box-shadow: 0 14px 26px rgba(255,0,0,.34), 0 0 18px rgba(255,0,0,.24);
            }
            .tc-home-management-icon {
              width: 39px; height: 39px; display: grid; place-items: center;
              border-radius: 12px; color: #fff;
              background: linear-gradient(145deg, rgba(255,255,255,.24), rgba(255,0,0,.20));
              border: 1px solid rgba(255,255,255,.48);
              box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 3px 8px rgba(255,0,0,.16);
            }
            .tc-home-management-icon svg { width: 22px; height: 22px; stroke: currentColor; }
            .tc-home-management-card strong { font-size: .86rem; letter-spacing: .055em; font-weight: 900; text-shadow: 0 1px 3px rgba(255,0,0,.32); }
            .tc-home-management-card > span:last-child { color: rgba(255,255,255,.9); font-size: .76rem; line-height: 1.4; }
            @media (prefers-reduced-motion: reduce) {
              .tc-home-management-card { transition: none; }
              .tc-home-management-card:hover { transform: none; }
            }
          `}</style>
          <div className="tc-home-panel-art" aria-label="FEFUTIN — Fútbol formativo">
            <img src="/WhatsApp%20Image%202026-10-31%20at%2010.45.37.jpeg" alt="Escudo Liga FEFUTIN" />
            <div>
              <span>FEFUTIN</span>
              <strong>FÚTBOL FORMATIVO</strong>
            </div>
          </div>
          <div className="tc-home-divisions" aria-label="Divisiones de la liga">
            {renderDivisionCard("Babyfútbol", "/futbol%20infantil.jpg", "BABY FÚTBOL")}
            {renderDivisionCard("Femenino", "/futbol%20femenino.jpg", "FEMENINO")}
            {renderDivisionCard("Futsal", "/futsal.jpg", "FUTSAL")}
            {renderDivisionCard("Séniors", "/futbol%20seniors.jpg", "SÉNIORS")}
          </div>
          {isReferente && (
            <section aria-label="Próximas jornadas por rama" style={{ margin: "1rem 0", color: "#fff" }}>
              <div style={{ color: "#ff0000", fontSize: ".82rem", fontWeight: 900, letterSpacing: ".12em", textAlign: "center", marginBottom: ".85rem" }}>PRÓXIMAS JORNADAS</div>
              {referenteNormalizedNextJourneys.length ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: ".85rem" }}>
                  {referenteNormalizedNextJourneys.map((journey) => {
                    const journeyKey = String(journey.turn_journey_id || journey.turn_id || journey.branch_id);
                    const tournament = tournaments.find((item) => String(item.id) === String(journey.tournament_id)) || {
                      id: journey.tournament_id,
                      title: journey.tournament_title || "Torneo FEFUTIN",
                      game: `Fútbol · ${journey.branch_name || ""}`,
                      fefutinNewSchema: true,
                      fefutin_branch_id: journey.branch_id,
                      groups: [],
                    };
                    const round = Number(journey.journey_number) || 1;
                    const matchDate = String(journey.scheduled_date || "").slice(0, 10);
                    const formattedDate = matchDate
                      ? new Date(matchDate + "T12:00:00").toLocaleDateString("es-AR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })
                      : "Fecha a confirmar";
                    const clubMatches = (Array.isArray(journey.matches) ? journey.matches : []).map((match, index) => ({
                      match,
                      groupIndex: null,
                      categoryLabel: match.categoria || match.category_name || `Categoría ${index + 1}`,
                      matchDate: match.match_date || journey.scheduled_date,
                    }));
                    const jornadaMatches = (Array.isArray(journey.all_matches) ? journey.all_matches : []).map((match, index) => ({
                      match,
                      groupIndex: null,
                      categoryLabel: match.categoria || match.category_name || `Categoría ${index + 1}`,
                      matchDate: match.match_date || journey.scheduled_date,
                    }));
                    const groupedMatchups = new Map();
                    clubMatches.forEach(({ match, categoryLabel }) => {
                      const matchupKey = [String(match.team1 || "").toLocaleLowerCase("es"), String(match.team2 || "").toLocaleLowerCase("es")].sort().join("::");
                      if (!groupedMatchups.has(matchupKey)) groupedMatchups.set(matchupKey, { match, categories: [], address: "" });
                      const group = groupedMatchups.get(matchupKey);
                      if (categoryLabel && !group.categories.includes(categoryLabel)) group.categories.push(categoryLabel);
                      if (!group.address) group.address = String(match.venue_address || match.local_address || "").trim();
                    });
                    const getLogoUrl = (path) => path
                      ? supabase.storage.from("fefutin-clubs").getPublicUrl(path).data.publicUrl
                      : "";
                    const isSheetsOpen = referenteOpenJourneyId === journeyKey;
                    return (
                      <article key={journeyKey} style={{ minWidth: 0, padding: "1rem", border: "2px solid #ff0000", borderRadius: "14px", background: "linear-gradient(135deg, #171c27, #090a0e)", overflow: "hidden" }}>
                        <div style={{ color: "#ff0000", fontSize: ".78rem", fontWeight: 900, letterSpacing: ".1em", textAlign: "center", marginBottom: ".45rem" }}>{String(journey.branch_name || "RAMA").toLocaleUpperCase("es")}</div>
                        <div style={{ textAlign: "center", color: "#fff", fontSize: ".86rem", fontWeight: 900 }}>{journey.tournament_title || tournament.title}</div>
                        <div style={{ textAlign: "center", color: "#ff0000", fontSize: ".76rem", fontWeight: 800, marginTop: ".35rem" }}>{journey.turno || "Día sin especificar"} · JORNADA {round}</div>
                        <div style={{ textAlign: "center", color: "#fff", fontSize: ".78rem", marginTop: ".25rem", marginBottom: ".7rem" }}>{formattedDate}</div>
                        <div style={{ margin: "0 0 .65rem", textAlign: "center", color: "#fff", fontSize: ".76rem" }}>
                          {clubMatches.length} partidos de tu club · {[...new Set(clubMatches.map((item) => item.categoryLabel).filter(Boolean))].length} categorías
                        </div>
                        <div style={{ display: "grid", gap: ".65rem" }}>
                          {[...groupedMatchups.values()].map(({ match, categories, address }, index) => {
                            const homeLogo = getLogoUrl(match.local_logo_path);
                            const awayLogo = getLogoUrl(match.visitor_logo_path);
                            return (
                              <div key={`${journeyKey}-cruce-${index}`} style={{ padding: ".45rem 0", borderBottom: index < groupedMatchups.size - 1 ? "1px solid #493039" : "none" }}>
                                <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: ".5rem" }}>
                                  {[{ name: match.team1, logo: homeLogo }, { name: match.team2, logo: awayLogo }].map((club, clubIndex) => (
                                    <div key={`${club.name}-${clubIndex}`} style={{ minWidth: 0, textAlign: "center" }}>
                                      <div style={{ height: "66px", display: "grid", placeItems: "center", marginBottom: ".3rem" }}>
                                        {club.logo ? <img src={club.logo} alt={`Escudo de ${club.name}`} style={{ maxWidth: "62px", maxHeight: "62px", objectFit: "contain" }} /> : <span style={{ fontSize: "2.1rem" }}>⚽</span>}
                                      </div>
                                      <strong style={{ display: "block", fontSize: ".8rem", lineHeight: 1.25, overflowWrap: "anywhere" }}>{club.name}</strong>
                                    </div>
                                  ))}
                                  <strong style={{ color: "#ff0000", fontSize: "1rem", gridColumn: "2", gridRow: "1" }}>VS</strong>
                                </div>
                                {categories.length > 0 && <div style={{ marginTop: ".35rem", textAlign: "center", color: "#ffb3b3", fontSize: ".7rem" }}>{categories.join(" · ")}</div>}
                                <div style={{ marginTop: ".55rem", textAlign: "center", color: "#fff", fontSize: ".76rem" }}>
                                  <strong style={{ color: "#ff0000" }}>DIRECCIÓN DEL ENCUENTRO</strong>
                                  <div style={{ marginTop: ".2rem" }}>{address || "Dirección del club local no disponible"}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <button type="button" onClick={() => { setReferenteSheetCategoryFilter("Todas"); setReferenteOpenJourneyId(journeyKey); }} disabled={!jornadaMatches.length}
                          style={{ display: "block", width: "100%", marginTop: ".9rem", padding: ".8rem 1rem", border: "1px solid #ff0000", borderRadius: "9px", background: "#ff0000", color: "#fff", fontWeight: 900, letterSpacing: ".03em", cursor: jornadaMatches.length ? "pointer" : "not-allowed", opacity: jornadaMatches.length ? 1 : .6 }}>
                          📋 PLANILLAS
                        </button>
                        {isSheetsOpen && (
                          <div role="dialog" aria-modal="true" aria-label={`Planillas de ${journey.branch_name || "la próxima jornada"}`} style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", padding: "1rem", background: "rgba(0,0,0,.82)" }}>
                            <div style={{ width: "100%", maxWidth: "520px", maxHeight: "85vh", overflowY: "auto", padding: "1rem", border: "2px solid #ff0000", borderRadius: "12px", background: "#101010", color: "#fff", boxSizing: "border-box" }}>
                              <h3 style={{ margin: "0 0 .35rem", textAlign: "center" }}>PLANILLAS · JORNADA {formattedDate}</h3>
                              <p style={{ margin: "0 0 1rem", color: "#ccc", textAlign: "center", fontSize: ".82rem" }}>{tournament.title || "Torneo FEFUTIN"} · {jornadaMatches.length} partidos de la jornada</p>
                              {(() => {
                                const jornadaCategories = [...new Set(jornadaMatches.map((item) => String(item.categoryLabel || "").trim()).filter(Boolean))]
                                  .sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
                                const filteredClubMatches = clubMatches.filter((item) =>
                                  referenteSheetCategoryFilter === "Todas" || String(item.categoryLabel || "").trim() === referenteSheetCategoryFilter
                                );
                                const filteredJornadaMatches = jornadaMatches.filter((item) =>
                                  referenteSheetCategoryFilter === "Todas" || String(item.categoryLabel || "").trim() === referenteSheetCategoryFilter
                                );
                                const openCategorySheet = (item, side) => {
                                  setReferenteOpenJourneyId(null);
                                  setActiveTournament(tournament);
                                  if (item.match?.round_id && item.match?.turn_id) {
                                    setNormalizedMatchReturnView("home");
                                    setNormalizedMatchToOpen({
                                      ...item.match,
                                      turn_journey_id: item.match.turn_journey_id || journey.turn_journey_id,
                                      turno: journey.turno,
                                      journey_number: item.match.journey_number || journey.journey_number,
                                      initialSide: side,
                                    });
                                    setActiveView("referee-normalized-match");
                                    return;
                                  }
                                  setRefereeMatchToOpen({ phase: "groups", groupIndex: item.groupIndex, matchId: item.match.id, initialSide: side });
                                  setActiveView("groups");
                                };
                                const printGeneralSheet = () => {
                                  const popup = window.open("", "_blank", "width=900,height=700");
                                  if (!popup) { window.alert("Permití las ventanas emergentes para imprimir la planilla general."); return; }
                                  const escapeHtml = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
                                  const rows = filteredJornadaMatches.map((item) => {
                                    const category = item.categoryLabel || "—";
                                    return "<tr><td>" + escapeHtml(category) + "</td><td>" + escapeHtml(item.match.team1) + "</td><td>" + escapeHtml(item.match.team2) + "</td><td>_____ - _____</td></tr>";
                                  }).join("");
                                  const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Planilla general FEFUTIN</title><style>@page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#171c27;margin:0}.brand{color:#ff0000;font-weight:900;letter-spacing:3px;font-size:13px}header{border-bottom:4px solid #ff0000;padding-bottom:12px;margin-bottom:16px}h1{font-size:21px;margin:8px 0 5px}.meta{font-size:11px;color:#555}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:11px}th{background:#171c27;color:#fff;text-align:left;padding:8px 6px}td{height:38px;padding:7px 6px;border:1px solid #cfd3da}@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body><header><div class="brand">FEFUTIN</div><h1>PLANILLA GENERAL · JORNADA ' + escapeHtml(formattedDate) + '</h1><div class="meta">' + escapeHtml(tournament.title || "Torneo FEFUTIN") + ' · ' + escapeHtml(jornadaMatches.length) + ' partidos</div></header><table><thead><tr><th>Categoría</th><th>Equipo local</th><th>Equipo visitante</th><th>Resultado</th></tr></thead><tbody>' + rows + '</tbody></table></body></html>';
                                  popup.onload = () => { popup.focus(); popup.print(); };
                                  popup.document.open(); popup.document.write(html); popup.document.close();
                                };
                                return (
                                  <div style={{ display: "grid", gap: ".6rem" }}>
                                    <label style={{ display: "grid", gap: ".35rem", marginBottom: ".8rem", color: "#ff0000", fontSize: ".78rem", fontWeight: 900 }}>
                                      FILTRAR POR CATEGORÍA
                                      <select value={referenteSheetCategoryFilter} onChange={(event) => setReferenteSheetCategoryFilter(event.target.value)} style={{ width: "100%", padding: ".7rem", border: "1px solid #ff0000", borderRadius: "7px", background: "#fff", color: "#171c27", fontWeight: 700 }}>
                                        <option value="Todas">Todas las categorías</option>
                                        {jornadaCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                                      </select>
                                    </label>
                                    {filteredClubMatches.map((item, index) => {
                                      const category = String(item.categoryLabel || "Categoría " + (index + 1)).trim();
                                      return (
                                        <div key={item.match.id} style={{ display: "grid", gap: ".4rem", padding: ".65rem", border: "1px solid #493039", borderRadius: "8px", background: "#171c27" }}>
                                          <strong style={{ color: "#ff0000", fontSize: ".88rem" }}>{category.toLocaleUpperCase("es")}</strong>
                                          <div style={{ color: "#fff", fontSize: ".78rem" }}>{item.match.team1} vs. {item.match.team2}</div>
                                          <button type="button" onClick={() => openCategorySheet(item, "local")} style={{ width: "100%", padding: ".7rem .4rem", border: "1px solid #ff0000", borderRadius: "7px", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: "pointer" }}>ABRIR PLANILLA</button>
                                        </div>
                                      );
                                    })}
                                    <button type="button" onClick={printGeneralSheet} style={{ display: "grid", gap: ".25rem", width: "100%", padding: ".85rem", border: "2px solid #ff0000", borderRadius: "8px", background: "#ff0000", color: "#fff", textAlign: "left", cursor: "pointer" }}>
                                      <strong>PLANILLA GENERAL</strong>
                                      <span style={{ fontSize: ".72rem" }}>{filteredJornadaMatches.length} partidos · {referenteSheetCategoryFilter === "Todas" ? "Todas las categorías" : referenteSheetCategoryFilter}</span>
                                      <span style={{ fontSize: ".72rem" }}>IMPRIMIR / GUARDAR PDF →</span>
                                    </button>
                                  </div>
                                );
                              })()}
                              <button type="button" onClick={() => setReferenteOpenJourneyId(null)} style={{ width: "100%", marginTop: "1rem", padding: ".75rem", border: "1px solid #777", borderRadius: "8px", background: "#fff", color: "#171c27", fontWeight: 900, cursor: "pointer" }}>CERRAR</button>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div style={{ margin: 0, padding: "1rem", border: "2px solid #ff0000", borderRadius: "14px", background: "linear-gradient(135deg, #171c27, #090a0e)", color: "#e5e7eb", fontSize: ".82rem", lineHeight: 1.5, textAlign: "center" }}>
                  {loadingReferenteNextJourneys
                    ? "Buscando las próximas jornadas de tu club…"
                    : referenteNextJourneysError
                      ? "No pudimos cargar las próximas jornadas. Actualizá la consulta para volver a intentar."
                      : "Todavía no hay próximas jornadas programadas para tu club. Cuando se carguen los fixtures, aparecerá una tarjeta por cada rama."}
                  <button type="button" onClick={async () => {
                    setLoadingReferenteNextJourneys(true);
                    setReferenteNextJourneysError("");
                    try {
                      const { data, error } = await supabase.rpc("get_fefutin_my_next_turn_journeys");
                      if (error) throw error;
                      setReferenteNormalizedNextJourneys(Array.isArray(data) ? data : []);
                    } catch (error) {
                      console.error("Error al actualizar próximas jornadas del referente:", error);
                      setReferenteNextJourneysError(error?.message || "No pudimos consultar las próximas jornadas.");
                    } finally {
                      setLoadingReferenteNextJourneys(false);
                    }
                  }} disabled={loadingReferenteNextJourneys} style={{ display: "block", width: "100%", maxWidth: "280px", margin: ".8rem auto 0", padding: ".75rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: loadingReferenteNextJourneys ? "wait" : "pointer", opacity: loadingReferenteNextJourneys ? .65 : 1 }}>
                    {loadingReferenteNextJourneys ? "ACTUALIZANDO…" : "↻ ACTUALIZAR JORNADAS"}
                  </button>
                </div>
              )}
            </section>
          )}
          {isPublicVisitor && <FefutinVisitorPromoCarousel />}
          {isArbitro && (
            <button
              type="button"
              onClick={async () => { await fetchTournaments(); await refreshRefereeJourneyData(); setActiveView("referee-designations"); }}
              aria-label={refereeJornadas.length
                ? `Ver ${refereeJornadas.length} jornadas designadas y ${refereePendingMatchCount} partidos pendientes`
                : "Abrir designaciones: todavía no tenés jornadas asignadas"}
              aria-live="polite"
              className="tc-home-designations-card"
              style={{ width: "100%", display: "flex", alignItems: "center", gap: ".8rem", margin: "1rem 0", padding: "1rem", background: "#fff", border: "2px solid #ff0000", borderRadius: "12px", color: "#171c27", textAlign: "left", cursor: "pointer", boxShadow: refereeJornadasActivas.length ? "0 3px 14px rgba(255,0,0,.2)" : "0 3px 12px rgba(255,0,0,.08)" }}
            >
              <span aria-hidden="true" style={{ width: "13px", height: "13px", flex: "0 0 13px", borderRadius: "50%", background: refereeJornadasActivas.length ? "#ff0000" : "#9ca3af", boxShadow: refereeJornadasActivas.length ? "0 0 0 5px rgba(255,0,0,.13)" : "none" }} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ display: "block", color: "#171c27", fontSize: ".9rem", letterSpacing: ".07em" }}>DESIGNACIONES</strong>
                <small style={{ display: "block", color: "#444", marginTop: ".2rem" }}>
                  {refereeJornadasActivas.length
                    ? `${refereeJornadasActivas.length} jornada(s) · ${refereeAssignedMatchCount} encuentro(s) · ${refereePendingMatchCount} pendiente(s)`
                    : "Todavía no tenés jornadas designadas"}
                </small>
              </span>
              {refereeJornadasActivas.length > 0 && <strong style={{ minWidth: "28px", height: "28px", padding: "0 .35rem", display: "grid", placeItems: "center", borderRadius: "20px", background: "#ff0000", color: "#fff", fontSize: ".8rem" }}>{refereeJornadasActivas.length}</strong>}
              <span aria-hidden="true" style={{ color: "#ff0000", fontSize: "1.3rem", fontWeight: 900 }}>→</span>
            </button>
          )}

          {canManageAccess && (
            <section
              aria-label="Organización de jornadas"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: ".85rem",
                width: "100%",
                margin: "1rem 0"
              }}
            >
              <div style={{ minWidth: 0, padding: ".9rem", display: "flex", flexDirection: "column", gap: ".75rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "14px", color: "#fff" }}>
                <strong style={{ color: "#fff", fontSize: ".95rem", letterSpacing: ".08em", textAlign: "center" }}>PRE-JORNADA</strong>
                <button
                  type="button"
                  onClick={() => setActiveView("referee-pre-jornada")}
                  style={{ minWidth: 0, minHeight: "92px", padding: ".8rem .55rem", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: ".45rem", background: "#fff", border: "1px solid #ff0000", borderRadius: "10px", color: "#171c27", textAlign: "center", cursor: "pointer" }}
                >
                  <span aria-hidden="true" style={{ width: "58px", height: "58px", minWidth: "58px", display: "flex", alignItems: "center", justifyContent: "center", background: "#ff0000", border: "2px solid #171c27", borderRadius: "15px", boxShadow: "0 4px 10px rgba(255,0,0,.28)" }}>
                    <svg aria-hidden="true" viewBox="0 0 48 48" width="44" height="44" style={{ display: "block", width: "44px", height: "44px", maxWidth: "none" }} xmlns="http://www.w3.org/2000/svg">
                      <rect x="7" y="10" width="34" height="31" rx="4" fill="none" stroke="#ffffff" strokeWidth="3.2" />
                      <path d="M15 6v8M33 6v8M7 19h34" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" />
                      <circle cx="19" cy="27" r="4" fill="none" stroke="#ffffff" strokeWidth="3" />
                      <path d="M12.5 37c.8-4 3.1-6 6.5-6 2 0 3.5.7 4.6 2M29 27h7M29 33h7" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                  </span>
                  <strong style={{ fontSize: ".78rem", lineHeight: 1.25 }}>DESIGNACIÓN DE ÁRBITROS</strong>
                  <small style={{ color: "#4b5563", fontSize: ".7rem", lineHeight: 1.3 }}>Gestioná árbitros y asignaciones</small>
                </button>
              </div>
              <div style={{ minWidth: 0, padding: ".9rem", display: "flex", flexDirection: "column", gap: ".75rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "14px", color: "#fff" }}>
                <strong style={{ color: "#fff", fontSize: ".95rem", letterSpacing: ".08em", textAlign: "center" }}>POST-JORNADA</strong>
                <button
                  type="button"
                  onClick={() => setActiveView("sheet-archive")}
                  style={{ minWidth: 0, minHeight: "92px", padding: ".8rem .55rem", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: ".45rem", background: "#fff", border: "1px solid #ff0000", borderRadius: "10px", color: "#171c27", textAlign: "center", cursor: "pointer" }}
                >
                  <span aria-hidden="true" style={{ width: "58px", height: "58px", minWidth: "58px", display: "flex", alignItems: "center", justifyContent: "center", background: "#ff0000", border: "2px solid #171c27", borderRadius: "15px", boxShadow: "0 4px 10px rgba(255,0,0,.28)" }}>
                    <svg aria-hidden="true" viewBox="0 0 48 48" width="44" height="44" style={{ display: "block", width: "44px", height: "44px", maxWidth: "none" }} xmlns="http://www.w3.org/2000/svg">
                      <path d="M13 8h17l7 7v25H13a3 3 0 0 1-3-3V11a3 3 0 0 1 3-3Z" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinejoin="round" />
                      <path d="M30 8v8h7M17 23h16M17 29h16M17 35h10" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
                      <path d="M6 15v25a3 3 0 0 0 3 3h23" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                  </span>
                  <strong style={{ fontSize: ".78rem", lineHeight: 1.25 }}>ARCHIVO DE PLANILLAS</strong>
                  <small style={{ color: "#4b5563", fontSize: ".7rem", lineHeight: 1.3 }}>Planillas digitales y fotos firmadas</small>
                </button>
              </div>
              <div style={{ minWidth: 0, padding: ".9rem", display: "flex", flexDirection: "column", gap: ".75rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "14px", color: "#fff" }}>
                <strong style={{ color: "#fff", fontSize: ".95rem", letterSpacing: ".08em", textAlign: "center" }}>DISCIPLINA</strong>
                <button type="button" onClick={() => setActiveView("disciplinary-review")} style={{ minWidth: 0, minHeight: "92px", padding: ".8rem .55rem", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: ".45rem", background: "#fff", border: "1px solid #ff0000", borderRadius: "10px", color: "#171c27", textAlign: "center", cursor: "pointer" }}>
                  <span aria-hidden="true" style={{ width: "58px", height: "58px", minWidth: "58px", display: "flex", alignItems: "center", justifyContent: "center", background: "#ff0000", border: "2px solid #171c27", borderRadius: "15px", boxShadow: "0 4px 10px rgba(255,0,0,.28)" }}>
                    <svg aria-hidden="true" viewBox="0 0 48 48" width="44" height="44" style={{ display: "block", width: "44px", height: "44px", maxWidth: "none" }} xmlns="http://www.w3.org/2000/svg">
                      <path d="M24 5 39 11v11c0 10-6.5 16.5-15 21-8.5-4.5-15-11-15-21V11L24 5Z" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinejoin="round"/>
                      <path d="M24 15v11M24 33h.01" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round"/>
                    </svg>
                  </span>
                  <strong style={{ fontSize: ".78rem", lineHeight: 1.25 }}>JUGADORES EN REVISIÓN DISCIPLINARIA</strong>
                  <small style={{ color: "#4b5563", fontSize: ".7rem", lineHeight: 1.3 }}>Rojas y tres amarillas acumuladas</small>
                </button>
              </div>
            </section>
          )}

          {(canAccessClubManagement || (isReferente && currentUser?.clubId)) && (
            <section aria-label="Gestión de clubes" style={{ margin: "1.25rem 0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: ".85rem" }}>
              {isReferente && !currentUser?.clubId && currentUser?.approvalStatus === "aprobado" ? (
                <button type="button" className="tc-home-management-card" onClick={() => setActiveView("referente-inscripcion")}>
                  <span className="tc-home-management-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 4l9 6.5"/><path d="M5.5 9.5V20h13V9.5M9 20v-6h6v6"/><path d="M8 9h.01M16 9h.01"/></svg></span>
                  <strong style={{ fontSize: ".9rem", letterSpacing: ".04em" }}>INSCRIPCIÓN INSTITUCIONAL</strong>
                  <span style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.4 }}>Registrá tu club en FEFUTIN y cargá su información institucional. No necesitás elegir un torneo.</span>
                </button>
              ) : isReferente && currentUser?.clubId && currentUser?.approvalStatus === "aprobado" ? null
              : isReferente && currentUser?.clubId ? (
                <div role="status" style={{ minHeight: "132px", padding: "1.1rem", display: "flex", flexDirection: "column", alignItems: "flex-start", justifyContent: "center", gap: ".45rem", textAlign: "left", background: "#171c27", border: "1px solid #ff0000", borderRadius: "12px", color: "#fff" }}>
                  <span style={{ fontSize: "1.6rem" }}>⌛</span>
                  <strong style={{ fontSize: ".9rem", letterSpacing: ".04em" }}>CLUB REGISTRADO</strong>
                  <span style={{ color: "#facc15", fontSize: ".88rem", fontWeight: 800 }}>PENDIENTE DE APROBACIÓN</span>
                  <span style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.4 }}>La habilitación institucional todavía está pendiente.</span>
                </div>
              ) : canAccessClubManagement ? (
                <button type="button" className="tc-home-management-card" onClick={() => setActiveView("referente-inscripcion")}>
                  <span className="tc-home-management-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 4l9 6.5"/><path d="M5.5 9.5V20h13V9.5M9 20v-6h6v6"/><path d="M8 9h.01M16 9h.01"/></svg></span>
                  <strong style={{ fontSize: ".9rem", letterSpacing: ".04em" }}>INSCRIPCIÓN</strong>
                  <span style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.4 }}>Inscribí tu club en las competencias</span>
                </button>
              ) : null}
              {canAccessClubManagement && (
                <>
                  <button type="button" className="tc-home-management-card" onClick={() => setActiveView("referente-equipos")}>
                    <span className="tc-home-management-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20v-1.3A5.5 5.5 0 0 1 9 13.2a5.5 5.5 0 0 1 5.5 5.5V20z"/><path d="M16 5.2a3.1 3.1 0 0 1 0 5.9M17 13.5a5 5 0 0 1 3.5 4.8V20h-3"/></svg></span>
                    <strong style={{ fontSize: ".9rem", letterSpacing: ".04em" }}>{isReferente ? "MI CLUB" : "FICHA DE EQUIPOS"}</strong>
                    <span style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.4 }}>{isReferente ? "Inscribí jugadores, cargá sus datos y documentos, y gestioná la lista de buena fe y sus carnets." : "Club, equipos y jugadores"}</span>
                  </button>
                  {(isReferente && currentUser?.clubId || isDirectivo) && currentUser?.approvalStatus === "aprobado" && (
                    <button type="button" className="tc-home-management-card" onClick={() => setActiveView("referente-solicitar-torneo")}>
                      <span className="tc-home-management-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v4.5a4 4 0 0 1-8 0V4z"/><path d="M8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4M12 12.5V17m-4 3h8m-7-3h6v3H9z"/></svg></span>
                      <strong style={{ fontSize: ".9rem", letterSpacing: ".04em" }}>TORNEOS</strong>
                      <span style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.4 }}>Recorré los torneos disponibles y solicitá la inscripción de tu club.</span>
                    </button>
                  )}
                  {!isReferente && (
                    <button type="button" className="tc-home-management-card" onClick={async () => { await fetchTournaments(); setActiveView("admin-tournaments"); }}>
                      <span className="tc-home-management-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v4.5a4 4 0 0 1-8 0V4z"/><path d="M8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4M12 12.5V17m-4 3h8m-7-3h6v3H9z"/></svg></span>
                      <strong style={{ fontSize: ".9rem", letterSpacing: ".04em" }}>MIS TORNEOS</strong>
                      <span style={{ color: "#d1d5db", fontSize: ".8rem", lineHeight: 1.4 }}>Listado completo de torneos creados y opciones de gestión</span>
                    </button>
                  )}
                </>
              )}
            </section>
          )}

          {canManageAccess && (() => {
            const totalPendingGeneral = pendingAccessRequests.length + pendingPlayerApprovalsCount + pendingClubTournamentRequestsCount + pendingClubApprovalsCount;
            const hasPendingGeneral = !loadingAccessRequests && totalPendingGeneral > 0;
            return (
              <>
                <style>{`
                  @keyframes fefutinGeneralPendingPulse {
                    0%, 100% { box-shadow: 0 0 0 1px rgba(255,0,0,.25), 0 0 8px rgba(255,0,0,.18); border-color: #ff0000; }
                    50% { box-shadow: 0 0 0 2px rgba(255,255,255,.5), 0 0 19px rgba(255,0,0,.85); border-color: #fff; }
                  }
                  @media (prefers-reduced-motion: reduce) {
                    .tc-home-general-approvals-pending { animation: none !important; }
                  }
                `}</style>
                <button
                  type="button"
                  className={"tc-home-about-card tc-home-referee-card" + (hasPendingGeneral ? " tc-home-general-approvals-pending" : "")}
                  onClick={() => { setAccessActionError(""); setManagementInboxTab(null); setActiveView("access-requests"); }}
                  aria-label={"Abrir altas generales" + (hasPendingGeneral ? ", " + totalPendingGeneral + " solicitudes pendientes" : "")}
                  aria-live="polite"
                  style={{ position: "relative", animation: hasPendingGeneral ? "fefutinGeneralPendingPulse 1.7s ease-in-out infinite" : "none" }}
                >
                  <span className="tc-home-about-icon tc-home-referee-icon" aria-hidden="true">⚽</span>
                  <span className="tc-home-about-copy">
                    <strong>ALTAS GENERALES</strong>
                    <small>{hasPendingGeneral ? totalPendingGeneral + " solicitud" + (totalPendingGeneral === 1 ? "" : "es") + " pendiente" + (totalPendingGeneral === 1 ? "" : "s") + " · Revisá y gestioná las altas" : "Gestioná solicitudes, jugadores, clubes y árbitros"}</small>
                  </span>
                  {hasPendingGeneral && (
                    <span style={{ position: "absolute", top: "-9px", right: "-8px", minWidth: "25px", height: "25px", padding: "0 .35rem", display: "grid", placeItems: "center", boxSizing: "border-box", borderRadius: "999px", border: "2px solid #fff", background: "#ff0000", color: "#fff", fontSize: ".72rem", fontWeight: 900, boxShadow: "0 0 12px rgba(255,255,255,.45)" }}>
                      {totalPendingGeneral}
                    </span>
                  )}
                  <span className="tc-home-about-arrow">→</span>
                </button>
              </>
            );
          })()}

          {isArbitro && (
            <button
              type="button"
              className="tc-home-about-card tc-home-referee-card"
              onClick={() => setActiveView("referee-stats")}
            >
              <span className="tc-home-about-icon tc-home-referee-icon" aria-hidden="true">
                <svg viewBox="0 0 48 48" width="27" height="27" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="19" cy="12" r="6" stroke="currentColor" strokeWidth="2.8" />
                  <path d="M8.5 36.5v-4.2c0-6.2 4.7-10.8 10.5-10.8 3.1 0 5.8 1.2 7.7 3.3" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
                  <path d="M29 25.5 39.5 29l-3.2 9.2-10.5-3.6L29 25.5Z" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" />
                  <path d="m31.5 29.5 4.2 1.4M29.8 33.3l4.2 1.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <path d="M25.5 25.8 28 22l5.2 1.7-1.4 4.1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="tc-home-about-copy">
                <strong>ÁRBITROS</strong>
                <small>Consultá y compará las estadísticas arbitrales</small>
              </span>
              <span className="tc-home-about-arrow">→</span>
            </button>
          )}

          {showWhoWeAre && (
            <div className="tc-about-overlay" onClick={() => setShowWhoWeAre(false)}>
              <section
                className="tc-about-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="tc-about-title"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="tc-about-accent" />
                <button
                  type="button"
                  className="tc-about-close"
                  aria-label="Cerrar"
                  onClick={() => setShowWhoWeAre(false)}
                >×</button>
                <span className="tc-about-eyebrow">FEFUTIN · FÚTBOL FORMATIVO</span>
                <h2 id="tc-about-title">¿QUIÉNES SOMOS?</h2>
                <p>
                  FEFUTIN es una comunidad deportiva que encuentra en el fútbol mucho más
                  que una competencia: un lugar para aprender, compartir, superarse y
                  construir vínculos. A través de sus torneos, busca que chicos, chicas,
                  jóvenes y adultos puedan disfrutar del deporte y sentirse parte de un
                  espacio de encuentro.
                </p>
                <p>
                  Las publicaciones institucionales históricas de FEFUTIN ya reflejaban
                  su vínculo con la organización y difusión de torneos de fútbol infantil
                  y femenino. Esta plataforma reúne hoy la información de las divisiones
                  Infantil, Femenino y Mayores, para acercar sus competencias a jugadores,
                  familias, equipos y acompañantes.
                </p>
                <h3>NUESTRAS DIVISIONES</h3>
                <div className="tc-about-divisions">
                  <div><strong>INFANTIL</strong><span>Formación, aprendizaje y diversión. Crecer jugando y compartiendo en equipo.</span></div>
                  <div><strong>FEMENINO</strong><span>Un espacio para competir, desarrollar el talento y fortalecer la participación.</span></div>
                  <div><strong>MAYORES</strong><span>La pasión por el fútbol continúa: encuentro, competencia y compañerismo.</span></div>
                </div>
                <h3>NUESTROS VALORES</h3>
                <div className="tc-about-values">
                  <div><strong>RESPETO</strong><span>Por compañeros, rivales, familias y árbitros.</span></div>
                  <div><strong>INCLUSIÓN</strong><span>Un lugar donde todos y todas puedan participar.</span></div>
                  <div><strong>FORMACIÓN</strong><span>Aprender, crecer y mejorar dentro y fuera de la cancha.</span></div>
                  <div><strong>COMPAÑERISMO</strong><span>Construir equipo desde la solidaridad y el juego limpio.</span></div>
                </div>
                <div className="tc-about-footer">UNIDOS POR EL DEPORTE · CRECIENDO EN EQUIPO</div>
              </section>
            </div>
          )}
          {(isAdmin || isDirectivo || isArbitro || isReferente) && <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "1.5rem",
              paddingBottom: "1rem",
              borderBottom: "1px solid #2d2b3b",
            }}
            className="tc-admin-profile-row"
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.75rem",
              }}
            >
              <div className="tc-admin-crown">
                <TCIcon name={isAdmin ? "crown" : "user"} size={22} />
              </div>

              <div>
                <span
                  style={{
                    fontSize: "10px",
                    fontWeight: "bold",
                    color: "#9ca3af",
                    textTransform: "uppercase",
                    display: "block",
                  }}
                  className="tc-admin-label"
                >
                  {isOperationalReferente
                    ? (operationalReferenteClub?.name || "Club")
                    : isAdmin ? "Administrador" : isDirectivo ? "Directivo" : isArbitro ? "Árbitro" : "Referente"}
                </span>

                <h2
                  style={{
                    fontSize: "1.1rem",
                    fontWeight: 900,
                    color: "#ffd700",
                    margin: 0,
                  }}
                  className="tc-admin-username"
                >
                  {isOperationalReferente
                    ? (currentUser.operationalFullName || currentUser.operationalAlias || "Referente")
                    : currentUser.username}
                </h2>
              </div>
            </div>

            <button
              className="tc-home-logout"
              onClick={handleLogout}
              style={{
                padding: "0.35rem 0.75rem",
                backgroundColor: "rgba(255, 0, 0, 0.4)",
                border: "1px solid rgba(255, 0, 0, 0.5)",
                color: "#ff0000",
                fontWeight: "bold",
                borderRadius: "6px",
                fontSize: "0.75rem",
                cursor: "pointer",
              }}
            >
              Cerrar Sesión
            </button>
          </div>}

          {/* BOTÓN ADMIN */}

          {isAdmin && (
            <button
              className="tc-home-admin-action"
              onClick={() => setActiveView("stats")}
              style={{
                width: "100%",
                marginBottom: "1rem",
                padding: "0.75rem",
                background: "linear-gradient(to right, #111827, #1e3a5f)",
                border: "1px solid #60a5fa",
                color: "#fff",
                borderRadius: "8px",
                cursor: "pointer",
                fontWeight: "bold",
              }}
            >
              <TCIcon name="chart" size={17} /> Ver estadísticas
            </button>
          )}

          {canManageTournaments && <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr)",
              gap: "0.75rem",
              marginBottom: "1.5rem",
            }}
            className="tc-home-actions"
          >
            <button
              className="tc-home-action tc-home-action-create"
              onClick={() => setActiveView("create")}
              style={{
                padding: "1rem",
                background: "linear-gradient(to bottom, #1b5fa8, #0f3768)",
                border: "2px solid rgba(96, 165, 250, 0.5)",
                borderRadius: "10px",
                textAlign: "left",
                cursor: "pointer",
                color: "#fff",
              }}
            >
              <div className="tc-home-action-icon">
                <TCIcon name="trophy" size={25} />
              </div>

              <h3
                style={{
                  fontWeight: 900,
                  fontSize: "0.85rem",
                  margin: "0 0 2px 0",
                }}
              >
                Armar Torneo
              </h3>

              <p
                style={{
                  fontSize: "10px",
                  color: "#bfdbfe",
                  margin: 0,
                }}
              >
                Sincronizado en la nube
              </p>
            </button>


          </div>}

          <div className="tc-home-tournaments" style={{ display: "none" }}>
            <div
              className="tc-home-tournaments-heading"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: "0.75rem",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                }}
              >
                <TCIcon name="bolt" size={17} />

                <h3
                  style={{
                    fontWeight: 900,
                    fontSize: "0.85rem",
                    textTransform: "uppercase",
                    color: "#e5e7eb",
                    margin: 0,
                  }}
                >
                  Torneos en la Nube
                </h3>
              </div>

              <button
                onClick={fetchTournaments}
                className="tc-home-refresh"
                title="Actualizar lista de torneos"
                aria-label="Actualizar lista de torneos"
              >
                <TCIcon name="refresh" size={14} />
              </button>
            </div>

            <div style={{ marginBottom: "0.75rem" }}>
              <label
                htmlFor="tournament-category-filter"
                style={{
                  display: "block",
                  marginBottom: "0.35rem",
                  color: "#d1d5db",
                  fontSize: "0.72rem",
                  fontWeight: 800,
                  textTransform: "uppercase",
                }}
              >
                {tournamentDivisionFilter === "Todas" ? "Buscar torneos por categoría" : `Torneos de ${tournamentDivisionFilter}`} · <button type="button" className="tc-home-filter-reset" onClick={() => { setTournamentDivisionFilter("Todas"); setTournamentCategoryFilter("Todas"); }}>Ver todas las divisiones</button>
              </label>
              <select
                id="tournament-category-filter"
                value={tournamentCategoryFilter}
                onChange={(e) => { setTournamentCategoryFilter(e.target.value); setTournamentDivisionFilter("Todas"); }}
                className="cr-input"
                style={{ width: "100%" }}
              >
                <option value="Todas">Todas las categorías</option>
                {tournamentCategories.map((category) => (
                  <option key={category} value={category}>{category}</option>
                ))}
              </select>
            </div>

            {loading ? (
              <p
                style={{
                  textAlign: "center",
                  color: "#9ca3af",
                  fontSize: "0.85rem",
                }}
              >
                Cargando torneos...
              </p>
            ) : filteredTournaments.length === 0 ? (
              <p
                style={{
                  textAlign: "center",
                  color: "#9ca3af",
                  fontSize: "0.85rem",
                }}
              >
                No hay torneos activos creados aún.
              </p>
            ) : (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                  maxHeight: "240px",
                  overflowY: "auto",
                }}
              >
                {filteredTournaments.map((t) => (
                  <div
                    className="tc-home-tournament-item tc-home-tournament-card"
                    key={t.displayKey || t.id}
                    onClick={() => openTournament(t)}
                    style={{
                      position: "relative",
                      display: "grid",
                      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                      alignItems: "center",
                      gap: "8px",
                      padding: canDeleteTournaments ? "42px 10px 10px" : "10px",
                      backgroundColor: "#171c27",
                      border: "1px solid rgba(255,255,255,.28)",
                      borderLeft: "4px solid #ff0000",
                      borderRadius: "10px",
                      cursor: "pointer",
                    }}
                  >
                    {canDeleteTournaments && (
                      <button
                        type="button"
                        title="Eliminar torneo"
                        aria-label={`Eliminar torneo ${t.title}`}
                        disabled={deletingTournamentId === t.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTournament(t);
                        }}
                        style={{
                          position: "absolute",
                          top: "7px",
                          right: "7px",
                          width: "30px",
                          height: "30px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          background: deletingTournamentId === t.id ? "#374151" : "rgba(255,0,0,.35)",
                          border: "1px solid rgba(255,0,0,.65)",
                          borderRadius: "7px",
                          color: "#ff0000",
                          cursor: deletingTournamentId === t.id ? "not-allowed" : "pointer",
                          padding: 0,
                          zIndex: 2,
                        }}
                      >
                        {deletingTournamentId === t.id ? "…" : <TCIcon name="trash" size={17} />}
                      </button>
                    )}
                    <div style={{ minWidth: 0, boxSizing: "border-box", minHeight: "38px", display: "flex", alignItems: "center", justifyContent: "center", padding: "7px 2px", color: "#fff", textAlign: "center", fontSize: ".95rem", fontWeight: 900, lineHeight: 1.25, overflowWrap: "anywhere", letterSpacing: ".02em", textShadow: "0 1px 2px rgba(0,0,0,.65)" }}>
                      {t.title}
                    </div>
                    <div style={{ minWidth: 0, boxSizing: "border-box", minHeight: "38px", display: "flex", alignItems: "center", justifyContent: "center", padding: "7px 2px", color: "#fff", textAlign: "center", fontSize: ".95rem", fontWeight: 900, lineHeight: 1.25, overflowWrap: "anywhere", letterSpacing: ".02em", textShadow: "0 1px 2px rgba(0,0,0,.65)" }}>
                      {getTournamentCategory(t)}
                    </div>
                    <div style={{ minWidth: 0, boxSizing: "border-box", minHeight: "38px", display: "flex", alignItems: "center", justifyContent: "center", padding: "7px 2px", color: "#fff", textAlign: "center", fontSize: ".95rem", fontWeight: 900, lineHeight: 1.25, overflowWrap: "anywhere", letterSpacing: ".02em", textShadow: "0 1px 2px rgba(0,0,0,.65)" }}>
                      {getTournamentDivision(t)}
                    </div>

                  </div>
                ))}
              </div>
            )}
          </div>
          {["admin", "directivo", "referente"].includes(currentUser?.role) && (
            <FefutinPaymentsHomeCard
              currentUser={currentUser}
              onOpen={() => setActiveView("fefutin-payments")}
            />
          )}
          <button
            type="button"
            className="tc-home-about-card tc-home-about-card-shine"
            onClick={() => setShowWhoWeAre(true)}
          >
            <span className="tc-home-about-icon">⚽</span>
            <span className="tc-home-about-copy">
              <strong>QUIÉNES SOMOS</strong>
              <small>Conocé la liga y nuestros valores</small>
            </span>
            <span className="tc-home-about-arrow">→</span>
          </button>
        </div>
        </div>
      ) : activeView === "fefutin-new-tournament" && activeTournament?.fefutinNewSchema ? (
        <FefutinNormalizedTournament
          tournament={activeTournament}
          canManage={canManageTournaments}
          onStatusChange={(nextEstado) => {
            const nextStatus = nextEstado === "inscripcion" ? "Inscripciones" : "Inscripciones cerradas";
            setActiveTournament((current) => current?.id === activeTournament.id ? { ...current, estado: nextEstado, status: nextStatus } : current);
            setTournaments((current) => current.map((item) => item.id === activeTournament.id ? { ...item, estado: nextEstado, status: nextStatus } : item));
          }}
          onBack={() => {
            setActiveTournament(null);
            setActiveView("division-tournaments");
          }}
        />
      ) : activeView === "create" && canManageTournaments ? (
        <div className="tc-form-screen tc-create-screen">
        <div className="tc-create-artwork">
          <img src="/WhatsApp%20Image%202026-10-31%20at%2010.45.37.jpeg" alt="Identidad visual de la Liga FEFUTIN" />
          <div><strong>ORGANIZÁ TU TORNEO</strong><span>Elegí el deporte, definí la categoría y prepará la competencia.</span></div>
        </div>
        <CreateTournament
          onSave={handleCreateTournamentSubmit}
          onCancel={() => setActiveView("home")}
        />
        </div>
      ) : activeView === "edit" && canManageTournaments ? (
        <div className="tc-form-screen tc-edit-screen">
        <CreateTournament
          isEditing={true}
          initialData={activeTournament}
          onSave={handleEditTournamentSubmit}
          onCancel={() => {
            setEditingTournament(false);
            setActiveView("groups");
          }}
        />
        </div>
      ) : activeView === "join" && canManageTournaments ? (
        <div className="tc-form-screen tc-join-screen">
        <div className="tc-join-artwork">
          <img src="/tournament-join.svg" alt="Ilustración de una competencia deportiva" />
        </div>
        <div
          className="cr-card"
          style={{
            maxWidth: "420px",
            margin: "auto",
          }}
        >
          <div className="cr-card-glow"></div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "1.5rem",
            }}
          >
            <h2
              className="cr-title"
              style={{
                fontSize: "1.1rem",
              }}
            >
              <TCIcon name="key" /> Unirse a Torneo
            </h2>

            <button
              onClick={() => setActiveView("home")}
              style={{
                background: "transparent",
                border: "none",
                color: "#9ca3af",
                cursor: "pointer",
                fontWeight: "bold",
                fontSize: "0.85rem",
              }}
            >
              <span className="tc-close-symbol" aria-hidden="true">✕</span> Volver
            </button>
          </div>

          <form
            onSubmit={handleJoinTournamentSubmit}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            <div>
              <label
                style={{
                  display: "block",
                  fontSize: "0.75rem",
                  fontWeight: "bold",
                  textTransform: "uppercase",
                  color: "#d1d5db",
                  marginBottom: "4px",
                }}
              >
                Buscá tu torneo por código de invitación
              </label>

              <input
                type="text"
                placeholder="Ej.: TS-4829"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value)}
                required
                className="cr-input"
                style={{
                  textAlign: "center",
                  fontSize: "1.1rem",
                  letterSpacing: "2px",
                  fontWeight: 900,
                }}
              />
            </div>

            <button
              type="submit"
              className="cr-btn-gold"
              style={{
                marginTop: "0.5rem",
              }}
            >
              <TCIcon name="search" /> Buscar torneo
            </button>
          </form>
        </div>
        </div>
      ) : activeView === "top-scorers" && activeTournament ? (
        <FefutinTopScorers
          tournament={activeTournament}
          onBack={() => setActiveView(topScorersReturnView)}
        />
      ) : activeView === "groups" ? (
        <div
          className="tc-competition-screen tc-groups-screen"
          style={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          {String(activeTournament?.status || "").trim().toLocaleLowerCase("es") === "inscripciones" ? (
            <div className="cr-card" style={{ width: "100%", maxWidth: "900px", boxSizing: "border-box", background: "#080808", backgroundColor: "#080808", color: "#fff", border: "1px solid #ff0000" }}>
              <div className="cr-card-glow"></div>
              {(() => {
                const registration = (activeTournament.groups || []).find((group) => group?.name === "__INSCRIPCIONES__");
                const participants = [...new Set(
                  (fefutinTournamentClubs || [])
                    .map((club) => String(club.club_name || "").trim())
                    .filter(Boolean)
                )];
                const canManage = canManageTournaments;
                return (
                  <>
                    <h2 className="cr-title" style={{ marginBottom: "0.5rem" }}>📝 Inscripciones abiertas</h2>
                    <p style={{ color: "#9ca3af", marginTop: 0 }}>{activeTournament.title} · Estado: esperando inscripciones</p>
                    {Array.isArray(registration?.category_config) && registration.category_config.length > 0 && (
                      <div style={{ display: "grid", gap: "0.5rem", marginBottom: "1rem" }}>
                        {registration.category_config.map((branch) => (
                          <div key={branch.division} style={{ padding: "0.65rem", borderRadius: "8px", background: "#121019", border: "1px solid #2d2b3b" }}>
                            <strong style={{ color: "#fff" }}>{branch.division}</strong>
                            <p style={{ color: "#d1d5db", fontSize: "0.82rem", margin: "0.35rem 0 0" }}>{(branch.categories || []).join(" · ")}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <section style={{ marginBottom: "1rem", padding: "0.85rem", borderRadius: "10px", background: "#10090b", border: "1px solid #ff0000" }}>
                      <h3 style={{ color: "#fff", fontSize: "0.95rem", margin: "0 0 0.65rem" }}>🏟️ CLUBES INSCRIPTOS · FEFUTIN</h3>
                      {loadingFefutinTournamentClubs ? (
                        <p style={{ color: "#d1d5db", margin: 0 }}>Cargando clubes inscriptos...</p>
                      ) : fefutinTournamentClubs.length > 0 ? (
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.6rem" }}>
                          {fefutinTournamentClubs.map((club) => (
                            <div key={club.club_tournament_id} style={{ display: "flex", alignItems: "center", gap: "0.7rem", padding: "0.7rem", borderRadius: "8px", background: "#121019", border: "1px solid #ff0000", color: "#fff" }}>
                              {club.logo_path ? (
                                <img src={supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl} alt="" style={{ width: "42px", height: "42px", objectFit: "contain", borderRadius: "6px", background: "#fff", flexShrink: 0 }} />
                              ) : (
                                <div style={{ width: "42px", height: "42px", display: "grid", placeItems: "center", borderRadius: "6px", background: "#ff0000", color: "#fff", fontSize: "1.2rem", flexShrink: 0 }}>⚽</div>
                              )}
                              <div style={{ minWidth: 0 }}>
                                <strong style={{ display: "block", color: "#fff", overflowWrap: "anywhere" }}>{club.club_name}</strong>
                                <span style={{ display: "block", color: "#f1b5c0", fontSize: "0.78rem", marginTop: "0.2rem" }}>{club.category_label || "Categoría sin especificar"}</span>
                                <span style={{ display: "block", color: "#9ca3af", fontSize: "0.72rem", marginTop: "0.2rem" }}>
                                  {club.team_status === "presentada" ? `Lista de buena fe presentada · ${club.player_count || 0} jugadores` : club.team_status === "borrador" ? "Lista de buena fe en preparación" : "Equipo todavía sin ficha"}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ color: "#9ca3af", margin: 0 }}>Todavía no hay clubes habilitados inscriptos en este torneo.</p>
                      )}
                    </section>
                    {participants.length ? (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "0.5rem", marginBottom: "1rem" }}>
                        {participants.map((name, index) => (
                          <div key={name} style={{ padding: "0.65rem", borderRadius: "8px", background: "#121019", border: "1px solid #2d2b3b", color: "#fff" }}>
                            <span style={{ color: "#ffd700", marginRight: "0.4rem" }}>#{index + 1}</span>{name}
                          </div>
                        ))}
                      </div>
                    ) : <p style={{ color: "#9ca3af" }}>Todavía no hay clubes inscriptos.</p>}
                    <p style={{ color: "#9ca3af", fontSize: "0.8rem" }}>El creador dará comienzo al torneo cuando esté listo. Al iniciar, se cerrarán las inscripciones y se sortearán los grupos y partidos.</p>
                    {canManage && (
                      <>
                        <button type="button" className="cr-btn-gold" onClick={handleStartRegistrationTournament} disabled={loadingFefutinTournamentClubs || fefutinTournamentClubs.length < 2} style={{ width: "100%", marginTop: "0.5rem", opacity: loadingFefutinTournamentClubs || fefutinTournamentClubs.length < 2 ? 0.55 : 1, cursor: loadingFefutinTournamentClubs || fefutinTournamentClubs.length < 2 ? "not-allowed" : "pointer" }}>
                          <TCIcon name="flag" /> {loadingFefutinTournamentClubs ? "Cargando clubes..." : fefutinTournamentClubs.length < 2 ? "Esperando 2 clubes aprobados" : "Cerrar inscripción e iniciar torneo"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTournament(true);
                            setActiveView("edit");
                          }}
                          style={{
                            display: "block",
                            width: "auto",
                            margin: "1rem 0 0 auto",
                            padding: "0.25rem 0",
                            background: "transparent",
                            border: "none",
                            boxShadow: "none",
                            color: "#fff",
                            fontSize: "0.85rem",
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          ← Volver a configuración
                        </button>
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          ) : (
            <GroupStageView
              tournament={activeTournament}
              onUpdateTournament={handleUpdateTournamentInSupabase}
              onProceedToPlayoffs={handleProceedToPlayoffs}
              onOpenTopScorers={() => {
                setTopScorersReturnView("groups");
                setActiveView("top-scorers");
              }}
              currentUser={currentUser}
              isAdmin={canManageTournaments}
              isReferee={isArbitro}
              isReferente={isReferente}
              onCloseMatch={handleCloseMatch}
              openAssignedMatch={refereeMatchToOpen}
              onAssignedMatchOpened={() => setRefereeMatchToOpen(null)}
              clubLogos={fefutinTournamentClubs.map((club) => ({
                name: club.club_name,
                url: club.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl : "",
              }))}
              registeredClubs={fefutinTournamentClubs}
            />
          )}

          {(isTournamentAdmin || isAdmin) && activeTournament.status !== "Finalizado" && String(activeTournament.status || "").trim().toLocaleLowerCase("es") !== "inscripciones" && (
            <div
              style={{
                width: "100%",
                maxWidth: "900px",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                gap: "0.5rem",
                flexWrap: "wrap",
                marginTop: "0.25rem",
              }}
            >
              {isTournamentAdmin && (
                <button
                  onClick={() => {
                    if (tournamentHasResults(activeTournament)) {
                      showNotice(
                        "🔒 Este torneo ya tiene resultados cargados. No se puede modificar su organización."
                      );
                      return;
                    }

                    setEditingTournament(true);
                    setActiveView("edit");
                  }}
                  className="cr-btn-gold"
                  style={adminTournamentButtonStyle}
                >
                  <TCIcon name="settings" /> Modificar torneo
                </button>
              )}
              {(isTournamentAdmin || isAdmin) &&
                String(activeTournament.status || "").trim().toLocaleLowerCase("es") !== "finalizado" &&
                String(activeTournament.format || "").trim().toLocaleLowerCase("es") === "league" && (
                  <button
                    type="button"
                    onClick={handleFinishTournament}
                    className="cr-btn-gold"
                    style={adminTournamentButtonStyle}
                  >
                    <TCIcon name="flag" /> Finalizar torneo
                  </button>
                )}
            </div>
          )}
        </div>
      ) : activeView === "playoffs" && activeTournament ? (
        <div
          className="tc-competition-screen tc-playoffs-screen"
          style={{
            width: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <div style={{ width: "100%", maxWidth: "900px", display: "flex", justifyContent: "flex-end", margin: "0 auto 0.25rem" }}>
            <button
              type="button"
              onClick={() => {
                setTopScorersReturnView("playoffs");
                setActiveView("top-scorers");
              }}
              style={{ padding: "0.65rem 1rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "8px", color: "#fff", fontWeight: 800, cursor: "pointer" }}
            >
              ⚽ Goleadores
            </button>
          </div>
          <PlayoffBracket
            tournament={activeTournament}
            onUpdateTournament={handleUpdateTournamentInSupabase}
            onFinishTournament={handleFinishTournament}
            isAdmin={canManageTournaments}
            isReferee={isArbitro}
              isReferente={isReferente}
            currentUser={currentUser}
            onCloseMatch={handleCloseMatch}
            openAssignedMatch={refereeMatchToOpen}
            onAssignedMatchOpened={() => setRefereeMatchToOpen(null)}
            clubLogos={fefutinTournamentClubs.map((club) => ({
              name: club.club_name,
              url: club.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl : "",
            }))}
          />

          {(isTournamentAdmin || isAdmin) && activeTournament.status !== "Finalizado" && (
            <div
              style={{
                width: "100%",
                maxWidth: "600px",
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                gap: "0.5rem",
                flexWrap: "wrap",
                marginTop: "0.25rem",
              }}
            >
              {isTournamentAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    if (tournamentHasResults(activeTournament)) {
                      showNotice(
                        "🔒 Este torneo ya tiene resultados cargados. No se puede modificar su organización."
                      );
                      return;
                    }

                    setEditingTournament(true);
                    setActiveView("edit");
                  }}
                  className="cr-btn-gold"
                  style={adminTournamentButtonStyle}
                >
                  <TCIcon name="settings" /> Modificar torneo
                </button>
              )}
              {(isTournamentAdmin || isAdmin) && (
                <button
                  type="button"
                  onClick={handleFinishTournament}
                  className="cr-btn-gold"
                  style={adminTournamentButtonStyle}
                >
                  <TCIcon name="flag" /> Finalizar torneo
                </button>
              )}
            </div>
          )}
        </div>
      ) : null}

      {(activeView === "groups" || activeView === "playoffs") && (
        <div style={{ width: "100%", maxWidth: "900px", display: "flex", justifyContent: "flex-end", margin: "0.75rem auto 1.25rem", padding: "0 0.25rem", boxSizing: "border-box" }}>
          <button
            type="button"
            className="tc-form-back"
            onClick={() => {
              setActiveTournament(null);
              setActiveView("home");
            }}
          >
            ← Volver a torneos
          </button>
        </div>
      )}

      <footer className="fefutin-global-footer" aria-label="Información institucional de FEFUTIN">
        <div className="fefutin-footer-brand">
          <img
            src="/fefutin-logo-2026.png"
            alt="Logo FEFUTIN 2026"
            loading="lazy"
          />
          <div>
            <strong>FEFUTIN</strong>
            <span>LIGA DE FÚTBOL FORMATIVO</span>
          </div>
        </div>
        <p className="fefutin-footer-fair-play">
          COMPETIR CON PASIÓN. RESPETAR CON ORGULLO.
          <span>EL FÚTBOL NOS UNE.</span>
        </p>
        <div className="fefutin-footer-details">
          <span>Baby fútbol · Femenino · Futsal · Séniors</span>
          <span>San Telmo · Ciudad Autónoma de Buenos Aires · Argentina</span>
        </div>
        <div className="fefutin-footer-bottom">
          <span>© 2026 FEFUTIN</span>
          <span>DEPORTE · RESPETO · FORMACIÓN</span>
          <span>San Telmo · Buenos Aires, Argentina</span>
        </div>
      </footer>
    </div>
  );
}

export default TournamenSportApp;

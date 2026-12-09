import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

const normalize = (value) => String(value || "").trim().toLocaleLowerCase("es")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const makeStandings = (sheets, selectedCategory, clubEntries) => {
  const standings = new Map();
  const processed = new Set();
  const ensureTeam = (name, categoryName) => {
    const teamName = typeof name === "string" ? name : String(name?.name || name?.club_name || name?.team_name || "");
    const category = selectedCategory || "General";
    const clubKey = normalize(teamName);
    // En la tabla general, el mismo club suma los puntos de todas sus categorías.
    const key = clubKey;
    if (!clubKey) return null;
    if (!standings.has(key)) standings.set(key, {
      name: teamName.trim(), category, played: 0, wins: 0, draws: 0, losses: 0,
      goalsFor: 0, goalsAgainst: 0, points: 0,
    });
    return standings.get(key);
  };

  (clubEntries || []).forEach((entry) => {
    if (selectedCategory && normalize(entry.category_name) !== normalize(selectedCategory)) return;
    ensureTeam(entry.club_name, entry.category_name);
  });

  sheets.forEach((sheet) => {
    (Array.isArray(sheet.detalles) ? sheet.detalles : []).forEach((detail, index) => {
      if (selectedCategory && normalize(String(detail?.categoria || "")) !== normalize(selectedCategory)) return;
      if (!detail?.referee_closed || detail?.score1 == null || detail?.score2 == null) return;
      const matchKey = String(sheet.jornada_key || sheet.id) + "::" + String(detail.id || detail.clave || index);
      if (processed.has(matchKey)) return;
      processed.add(matchKey);

      const team1 = ensureTeam(detail.team1, detail.categoria);
      const team2 = ensureTeam(detail.team2, detail.categoria);
      if (!team1 || !team2) return;
      const score1 = Number(detail.score1);
      const score2 = Number(detail.score2);
      if (!Number.isFinite(score1) || !Number.isFinite(score2)) return;
      const points1 = Number(detail.puntosTeam1 ?? (score1 > score2 ? 3 : score1 < score2 ? 1 : 2)) || 0;
      const points2 = Number(detail.puntosTeam2 ?? (score2 > score1 ? 3 : score2 < score1 ? 1 : 2)) || 0;

      team1.played += 1;
      team2.played += 1;
      team1.goalsFor += score1;
      team1.goalsAgainst += score2;
      team2.goalsFor += score2;
      team2.goalsAgainst += score1;
      team1.points += points1;
      team2.points += points2;
      if (score1 > score2) { team1.wins += 1; team2.losses += 1; }
      else if (score1 < score2) { team2.wins += 1; team1.losses += 1; }
      else { team1.draws += 1; team2.draws += 1; }
    });
  });

  return [...standings.values()].map((team) => ({
    ...team,
    goalDifference: team.goalsFor - team.goalsAgainst,
  })).sort((a, b) =>
    b.points - a.points ||
    b.goalDifference - a.goalDifference ||
    b.goalsFor - a.goalsFor ||
    a.category.localeCompare(b.category, "es", { numeric: true }) ||
    a.name.localeCompare(b.name, "es")
  );
};

const getArchivedMatches = (sheets, selectedCategory) => {
  const matches = [];
  const processed = new Set();
  sheets.forEach((sheet) => {
    (Array.isArray(sheet.detalles) ? sheet.detalles : []).forEach((detail, index) => {
      if (selectedCategory && normalize(String(detail?.categoria || "")) !== normalize(selectedCategory)) return;
      const team1 = String(detail?.team1 || "").trim();
      const team2 = String(detail?.team2 || "").trim();
      if (!team1 || !team2 || normalize(team1) === "pasaje directo" || normalize(team2) === "pasaje directo") return;
      const key = String(sheet.jornada_key || sheet.id) + "::" + String(detail?.id || detail?.clave || index);
      if (processed.has(key)) return;
      processed.add(key);
      const played = Boolean(detail?.referee_closed) && detail?.score1 != null && detail?.score2 != null &&
        Number.isFinite(Number(detail.score1)) && Number.isFinite(Number(detail.score2));
      matches.push({
        key,
        category: String(detail?.categoria || "Sin categoría"),
        team1,
        team2,
        played,
        score1: played ? Number(detail.score1) : null,
        score2: played ? Number(detail.score2) : null,
      });
    });
  });
  return matches.sort((a, b) =>
    a.category.localeCompare(b.category, "es", { numeric: true }) ||
    a.team1.localeCompare(b.team1, "es") ||
    a.team2.localeCompare(b.team2, "es")
  );
};

export function FefutinGeneralStandings({ tournaments = [], branch = "Infantil" }) {
  const [selectedCompetition, setSelectedCompetition] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedTeam, setSelectedTeam] = useState("");
  const [selectedTeamCategory, setSelectedTeamCategory] = useState("");
  const [turns, setTurns] = useState([]);
  const [sheets, setSheets] = useState([]);
  const [turnClubs, setTurnClubs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [clubLogos, setClubLogos] = useState([]);

  const tournamentIdsKey = tournaments.map((item) => String(item.id)).filter(Boolean).sort().join("|");
  const tournamentIds = useMemo(
    () => new Set(tournamentIdsKey ? tournamentIdsKey.split("|") : []),
    [tournamentIdsKey]
  );

  useEffect(() => {
    let active = true;
    if (!tournamentIds.size) {
      setTurns([]);
      return () => { active = false; };
    }
    supabase.rpc("get_fefutin_tournament_turns", { p_tournament_id: null })
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) {
          setError("No se pudieron consultar los turnos de esta rama: " + queryError.message);
          setTurns([]);
          return;
        }
        setTurns((data || []).filter((turn) => tournamentIds.has(String(turn.tournament_id))));
      });
    return () => { active = false; };
  }, [tournamentIdsKey]);

  const competitions = useMemo(() => turns.map((turn) => ({
    key: String(turn.turn_id),
    name: `${turn.tournament_title || branch} · ${turn.turno}`,
    turn,
  })).sort((a, b) => a.name.localeCompare(b.name, "es")), [turns, branch]);

  const activeCompetition = competitions.find((item) => item.key === selectedCompetition);
  const activeTurn = activeCompetition?.turn || null;
  const activeTurnId = activeTurn?.turn_id || "";

  useEffect(() => {
    let cancelled = false;
    const loadTurnClubs = async () => {
      if (!activeTurnId) {
        setTurnClubs([]);
        setClubLogos([]);
        return;
      }
      const { data, error: rpcError } = await supabase.rpc("get_fefutin_tournament_turn_clubs", {
        p_turn_id: activeTurnId,
      });
      if (cancelled) return;
      if (rpcError) {
        console.error("Error al cargar clubes de la tabla general:", rpcError);
        setTurnClubs([]);
        setClubLogos([]);
        return;
      }
      const clubs = data || [];
      setTurnClubs(clubs);
      const uniqueClubs = [...new Map(clubs.map((club) => [
        normalize(club.club_name),
        {
          name: club.club_name,
          url: club.logo_path
            ? supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl
            : "",
        },
      ]).filter(([key]) => key)).values()];
      setClubLogos(uniqueClubs);
    };
    loadTurnClubs();
    return () => { cancelled = true; };
  }, [activeTurnId]);

  const categories = useMemo(() => (activeTurn?.categories || [])
    .filter((category) => category.status !== "suspendida")
    .map((category) => category.name)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "es", { numeric: true })), [activeTurn]);

  useEffect(() => {
    let active = true;
    if (!activeTurnId) {
      setSheets([]);
      setLoaded(false);
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setLoaded(false);
    setError("");
    // Los resultados se leen directamente del fixture normalizado: cada cierre
    // digital actualiza la tabla sin esperar el archivo fotográfico de la jornada.
    supabase.rpc("get_fefutin_turn_competition", { p_turn_id: activeTurnId })
      .then(({ data, error: queryError }) => {
        if (!active) return;
        if (queryError) {
          setError("No se pudieron consultar los resultados digitales de la competencia: " + queryError.message);
          setSheets([]);
        } else {
          const liveSheets = [];
          (data?.categories || []).forEach((category) => {
            (category.rounds || []).forEach((round) => {
              liveSheets.push({
                jornada_key: String(round.turn_journey_id || round.round_id),
                detalles: (round.matches || []).map((match) => ({
                  ...match,
                  categoria: match.category || match.categoria || category.name,
                })),
              });
            });
          });
          setSheets(liveSheets);
        }
        setLoaded(true);
        setLoading(false);
      });
    return () => { active = false; };
  }, [activeTurnId]);

  useEffect(() => {
    setSelectedCategory("");
    setSelectedTeam("");
    setSelectedTeamCategory("");
  }, [selectedCompetition]);

  useEffect(() => {
    setSelectedTeam("");
    setSelectedTeamCategory("");
  }, [selectedCategory]);

  const rows = useMemo(
    () => makeStandings(sheets, selectedCategory, turnClubs),
    [sheets, selectedCategory, turnClubs]
  );
  const archivedMatches = useMemo(
    () => getArchivedMatches(sheets, selectedCategory),
    [sheets, selectedCategory]
  );
  const selectedTeamMatches = selectedTeam
    ? archivedMatches.filter((match) =>
        (normalize(match.team1) === normalize(selectedTeam) || normalize(match.team2) === normalize(selectedTeam)) &&
        (selectedTeamCategory === "General" || normalize(match.category) === normalize(selectedTeamCategory))
      )
    : [];

  if (!competitions.length) return null;

  const cardStyle = {
    background: "#171c27", color: "#fff", border: "1px solid #ff0000",
    borderRadius: "12px", padding: ".85rem", width: "100%", textAlign: "left",
  };

  return (
    <section aria-label={`Tablas generales de ${branch}`} style={{ margin: "1rem 0 1.25rem", color: "#fff" }}>
      <style>{`
        .fefutin-general-team-link {
          display: inline-block;
          appearance: none;
          padding: 0;
          border: 0;
          background: transparent !important;
          background-image: none !important;
          box-shadow: none !important;
          color: #fff;
          font: inherit;
          font-size: .9rem;
          font-weight: 900;
          letter-spacing: .01em;
          line-height: 1.25;
          text-align: left;
          text-decoration: none;
          cursor: pointer;
          animation: fefutinTeamGlow 2.8s ease-in-out infinite;
          transition: color .2s ease, text-shadow .2s ease, transform .2s ease;
        }
        .fefutin-general-team-link:hover,
        .fefutin-general-team-link:focus-visible {
          color: #fff;
          text-shadow: 0 0 5px rgba(255,255,255,.85), 0 0 12px rgba(255,0,0,.9), 0 0 20px rgba(255,0,0,.8);
          outline: none;
          transform: translateX(2px);
        }
        @keyframes fefutinTeamGlow {
          0%, 100% { text-shadow: 0 0 0 rgba(255,0,0,0); }
          50% { text-shadow: 0 0 5px rgba(255,0,0,.55), 0 0 10px rgba(255,0,0,.35); }
        }
        @media (prefers-reduced-motion: reduce) {
          .fefutin-general-team-link { animation: none; transition: none; }
        }
      `}</style>
      <h3 style={{ textAlign: "center", color: "#fff", fontSize: ".9rem", letterSpacing: ".1em", margin: "0 0 .7rem" }}>TABLAS GENERALES</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))", gap: ".65rem" }}>
        {competitions.map((competition) => (
          <button key={competition.key} type="button"
            onClick={() => setSelectedCompetition((current) => current === competition.key ? "" : competition.key)}
            aria-expanded={selectedCompetition === competition.key}
            style={{ ...cardStyle, cursor: "pointer", textAlign: "center", background: selectedCompetition === competition.key ? "#ff0000" : "#171c27" }}>
            <strong style={{ display: "block", fontSize: ".82rem", letterSpacing: ".04em" }}>TABLA GENERAL · {branch.toLocaleUpperCase("es")}</strong>
            <span style={{ display: "block", marginTop: ".3rem", color: "#ff0000", fontWeight: 900 }}>{competition.name.toLocaleUpperCase("es")}</span>
            <small style={{ display: "block", marginTop: ".25rem", color: "#ddd" }}>{competition.turn.categories?.length || 0} categoría(s) habilitada(s)</small>
          </button>
        ))}
      </div>

      {activeCompetition && (
        <div style={{ ...cardStyle, marginTop: ".8rem", textAlign: "left" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".6rem", flexWrap: "wrap" }}>
            <div>
              <strong style={{ display: "block", textAlign: "center" }}>TABLA GENERAL · {branch.toLocaleUpperCase("es")} · {activeTurn?.turno?.toLocaleUpperCase("es")}</strong>
              <small style={{ display: "block", color: "#bbb", marginTop: ".25rem" }}>Resultados acumulados exclusivamente de esta rama y este turno. El otro turno mantiene su propia tabla.</small>
            </div>
            <button type="button" onClick={() => setSelectedCompetition("")}
              style={{ background: "#fff", color: "#171c27", border: "1px solid #ff0000", borderRadius: "7px", padding: ".45rem .7rem", fontWeight: 800 }}>Cerrar</button>
          </div>

          {categories.length > 1 && (
            <label style={{ display: "block", marginTop: ".8rem", color: "#fff", fontSize: ".8rem", fontWeight: 800 }}>
              CATEGORÍA
              <select value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value)}
                style={{ display: "block", width: "100%", marginTop: ".35rem", padding: ".65rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#fff", color: "#171c27" }}>
                <option value="">Todas las categorías</option>
                {categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
          )}

          {loading && <p style={{ color: "#ddd", textAlign: "center" }}>Cargando puntos acumulados…</p>}
          {error && <p role="alert" style={{ color: "#ff0000" }}>{error}</p>}

          {!!rows.length && (
            <div style={{ overflowX: "auto", marginTop: ".8rem" }}>
              <table style={{ width: "100%", minWidth: "610px", borderCollapse: "collapse", color: "#fff", fontSize: ".76rem" }}>
                <thead><tr style={{ background: "#ff0000" }}>
                  {["POS", "CATEGORÍA", "CLUB", "PTS", "PJ", "PG", "PE", "PP", "GF", "GC", "DIF"].map((heading) =>
                    <th key={heading} style={{ padding: ".55rem .35rem", textAlign: heading === "CLUB" ? "left" : "center", whiteSpace: "nowrap" }}>{heading}</th>
                  )}
                </tr></thead>
                <tbody>{rows.map((team, index) => (
                  <tr key={normalize(team.name)} style={{ borderBottom: "1px solid #454545", background: index % 2 ? "#202633" : "#11151d" }}>
                    <td style={{ padding: ".55rem .35rem", textAlign: "center", fontWeight: 900 }}>{index + 1}</td>
                    <td style={{ padding: ".55rem .35rem", textAlign: "center", color: "#ff0000", fontWeight: 800, whiteSpace: "nowrap" }}>{team.category}</td>
                    <td style={{ padding: ".55rem .35rem", fontWeight: 800, textAlign: "left" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: ".5rem", minWidth: 0 }}>
                        {clubLogos.find((club) => normalize(club.name) === normalize(team.name))?.url ? (
                          <img src={clubLogos.find((club) => normalize(club.name) === normalize(team.name)).url} alt={`Escudo de ${team.name}`} style={{ width: "30px", height: "30px", objectFit: "contain", flexShrink: 0 }} />
                        ) : null}
                        <button className="fefutin-general-team-link" type="button" onClick={() => { setSelectedTeam(team.name); setSelectedTeamCategory(team.category); }}
                          aria-label={`Ver partidos de ${team.name}`}
                          style={{}}>
                          {team.name}
                        </button>
                      </div>
                    </td>
                    {[team.points, team.played, team.wins, team.draws, team.losses, team.goalsFor, team.goalsAgainst, team.goalDifference].map((value, valueIndex) =>
                      <td key={valueIndex} style={{ padding: ".55rem .35rem", textAlign: "center", fontVariantNumeric: "tabular-nums" }}>{value}</td>
                    )}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {loaded && !error && !rows.length && (
            <p style={{ color: "#ddd", textAlign: "center", margin: "1rem 0 .2rem" }}>Todavía no hay equipos cargados para esta competencia y categoría.</p>
          )}

          <small style={{ display: "block", color: "#aaa", marginTop: ".7rem" }}>Los resultados y puntos se actualizan al cerrar digitalmente cada partido. El cierre fotográfico de la jornada no es necesario para que aparezcan en la tabla.</small>
        </div>

      )}

      {selectedTeam && (
        <div role="presentation" onClick={() => setSelectedTeam("")}
          style={{ position: "fixed", inset: 0, zIndex: 9999, display: "grid", placeItems: "center", padding: "1rem", background: "rgba(0,0,0,.78)" }}>
          <section role="dialog" aria-modal="true" aria-label={`Partidos de ${selectedTeam}`}
            onClick={(event) => event.stopPropagation()}
            style={{ position: "relative", width: "100%", maxWidth: "620px", maxHeight: "85vh", overflowY: "auto", background: "#171c27", color: "#fff", border: "2px solid #ff0000", borderRadius: "14px", padding: "1rem", boxShadow: "0 18px 55px rgba(0,0,0,.55)" }}>
            <button type="button" onClick={() => setSelectedTeam("")} aria-label="Cerrar partidos"
              style={{ position: "absolute", top: ".55rem", right: ".55rem", width: "34px", height: "34px", borderRadius: "50%", border: "1px solid #ff0000", background: "#fff", color: "#171c27", fontSize: "1.25rem", fontWeight: 900, cursor: "pointer" }}>×</button>
            <h3 style={{ margin: "0 2.5rem 1rem 0", color: "#fff", textAlign: "center", fontSize: "1rem" }}>{selectedTeam}</h3>
            {loading && <p style={{ textAlign: "center", color: "#ddd" }}>Cargando partidos…</p>}
            {error && <p role="alert" style={{ color: "#ff0000" }}>{error}</p>}
            {!loading && !error && !selectedTeamMatches.length && (
              <p style={{ color: "#ddd", textAlign: "center" }}>Todavía no hay partidos archivados para este equipo.</p>
            )}
            {!loading && !error && ["Jugados", "Pendientes"].map((status) => {
              const teamMatches = selectedTeamMatches.filter((match) => status === "Jugados" ? match.played : !match.played);
              return (
                <div key={status} style={{ marginTop: ".8rem" }}>
                  <h4 style={{ margin: "0 0 .5rem", paddingBottom: ".35rem", borderBottom: "1px solid #454545", color: status === "Jugados" ? "#fff" : "#ff0000", fontSize: ".85rem" }}>
                    {status.toUpperCase()} ({teamMatches.length})
                  </h4>
                  {!teamMatches.length ? <p style={{ margin: ".45rem 0", color: "#aaa", fontSize: ".82rem" }}>No hay partidos {status.toLocaleLowerCase("es")}.</p> : (
                    <div style={{ display: "grid", gap: ".45rem" }}>
                      {teamMatches.map((match) => {
                        const isTeam1 = normalize(match.team1) === normalize(selectedTeam);
                        const opponent = isTeam1 ? match.team2 : match.team1;
                        const score = isTeam1 ? `${match.score1} - ${match.score2}` : `${match.score2} - ${match.score1}`;
                        return (
                          <div key={match.key} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: ".5rem", alignItems: "center", padding: ".65rem", borderRadius: "8px", background: "#11151d", border: "1px solid #343b49" }}>
                            <div style={{ minWidth: 0 }}>
                              <small style={{ display: "block", color: "#ff0000", marginBottom: ".2rem" }}>{match.category}</small>
                              <strong style={{ overflowWrap: "anywhere" }}>vs. {opponent}</strong>
                            </div>
                            <strong style={{ whiteSpace: "nowrap", color: match.played ? "#fff" : "#ff0000" }}>{match.played ? score : "PENDIENTE"}</strong>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        </div>
      )}
    </section>
  );
}

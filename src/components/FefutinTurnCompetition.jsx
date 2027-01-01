import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

const normalize = (value) => String(value || "").trim().toLocaleLowerCase("es")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const getLocalDateValue = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
};

const formatFixtureDate = (value) => {
  if (!value) return "Fecha pendiente";
  const [year, month, day] = String(value).slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : "Fecha pendiente";
};

const buildGeneralStandings = (competition) => {
  const teams = new Map();
  (competition?.categories || []).forEach((category) => {
    (category.clubs || []).forEach((club) => {
      const key = String(club.club_id || "");
      if (!key) return;
      if (!teams.has(key)) teams.set(key, {
        clubId: key,
        name: club.club_name,
        logo_path: club.logo_path,
        played: 0, wins: 0, draws: 0, losses: 0,
        goalsFor: 0, goalsAgainst: 0, points: 0,
      });
    });
  });

  (competition?.categories || []).forEach((category) => {
    (category.rounds || []).forEach((round) => {
      // La tabla general solo consolida una jornada cuando el cierre global
      // marcó sus rondas como finalizadas. Las tablas de categoría son independientes.
      const journeyClosed = ["finalizada", "finalizado"].includes(normalize(round.status));
      if (!journeyClosed) return;

      (round.matches || []).forEach((match) => {
        const closed = Boolean(match.referee_closed) || match.status === "finalizado";
        if (!closed || match.score1 == null || match.score2 == null) return;
        const local = teams.get(String(match.local_club_id || ""));
        const visitor = teams.get(String(match.visitor_club_id || ""));
        if (!local || !visitor) return;
        const score1 = Number(match.score1);
        const score2 = Number(match.score2);
        if (!Number.isFinite(score1) || !Number.isFinite(score2)) return;

        local.played += 1;
        visitor.played += 1;
        local.goalsFor += score1;
        local.goalsAgainst += score2;
        visitor.goalsFor += score2;
        visitor.goalsAgainst += score1;
        if (score1 > score2) {
          local.wins += 1; visitor.losses += 1;
          local.points += 3; visitor.points += 1;
        } else if (score2 > score1) {
          visitor.wins += 1; local.losses += 1;
          visitor.points += 3; local.points += 1;
        } else {
          local.draws += 1; visitor.draws += 1;
          local.points += 2; visitor.points += 2;
        }
      });
    });
  });

  return [...teams.values()].map((team) => ({
    ...team,
    goalDifference: team.goalsFor - team.goalsAgainst,
  })).sort((a, b) =>
    b.points - a.points || b.goalDifference - a.goalDifference ||
    b.goalsFor - a.goalsFor || a.name.localeCompare(b.name, "es")
  );
};

const buildStandings = (category) => {
  if (!category) return [];
  const teams = new Map();
  (category.clubs || []).forEach((club) => {
    const key = club.club_id ? String(club.club_id) : normalize(club.club_name);
    if (key) teams.set(key, {
      name: club.club_name,
      logo_path: club.logo_path,
      played: 0, wins: 0, draws: 0, losses: 0,
      goalsFor: 0, goalsAgainst: 0, points: 0,
    });
  });

  const rounds = category.rounds || [];
  rounds.forEach((round) => {
    (round.matches || []).forEach((match) => {
      const isClosed = Boolean(match.referee_closed) || match.status === "finalizado";
      if (!isClosed || match.score1 == null || match.score2 == null) return;
      const localKey = match.local_club_id ? String(match.local_club_id) : normalize(match.team1);
      const visitorKey = match.visitor_club_id ? String(match.visitor_club_id) : normalize(match.team2);
      const local = teams.get(localKey);
      const visitor = teams.get(visitorKey);
      if (!local || !visitor) return;
      const score1 = Number(match.score1);
      const score2 = Number(match.score2);
      if (!Number.isFinite(score1) || !Number.isFinite(score2)) return;

      const points1 = score1 > score2 ? 3 : score1 < score2 ? 1 : 2;
      const points2 = score2 > score1 ? 3 : score2 < score1 ? 1 : 2;
      local.played += 1;
      visitor.played += 1;
      local.goalsFor += score1;
      local.goalsAgainst += score2;
      visitor.goalsFor += score2;
      visitor.goalsAgainst += score1;
      local.points += points1;
      visitor.points += points2;
      if (score1 > score2) { local.wins += 1; visitor.losses += 1; }
      else if (score2 > score1) { visitor.wins += 1; local.losses += 1; }
      else { local.draws += 1; visitor.draws += 1; }
    });
  });

  return [...teams.values()].map((team) => ({
    ...team,
    goalDifference: team.goalsFor - team.goalsAgainst,
  })).sort((a, b) =>
    b.points - a.points || b.goalDifference - a.goalDifference ||
    b.goalsFor - a.goalsFor || a.name.localeCompare(b.name, "es")
  );
};

export function FefutinTurnCompetition({
  tournament,
  turn,
  isAdmin = false,
  isDirectivo = false,
  onBack,
}) {
  const [competition, setCompetition] = useState(null);
  const [standingsError, setStandingsError] = useState("");
  const [topScorers, setTopScorers] = useState([]);
  const [topScorersError, setTopScorersError] = useState("");
  const [topScorersExpanded, setTopScorersExpanded] = useState(false);
  const [selectedView, setSelectedView] = useState("category");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [selectedTeamName, setSelectedTeamName] = useState("");
  const [teamMatchesView, setTeamMatchesView] = useState("pending");
  const [standingsExpanded, setStandingsExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sheetMatch, setSheetMatch] = useState(null);
  const [startDate, setStartDate] = useState(getLocalDateValue);
  const [daysBetween, setDaysBetween] = useState(7);
  const [fixtureMode, setFixtureMode] = useState("semiautomatico");
  const [draftDates, setDraftDates] = useState({});
  const [editingMatchId, setEditingMatchId] = useState(null);
  const [draftMatchTeams, setDraftMatchTeams] = useState({});
  const [venueAddress, setVenueAddress] = useState("");
  const [singleVenue, setSingleVenue] = useState(false);
  const [draftVenues, setDraftVenues] = useState({});
  const [quickClubs, setQuickClubs] = useState([]);
  const [quickClubId, setQuickClubId] = useState("");
  const [quickCategoryId, setQuickCategoryId] = useState("");
  const [quickGroupNo, setQuickGroupNo] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);
  const [quickError, setQuickError] = useState("");
  const [showTournamentEditor, setShowTournamentEditor] = useState(false);

  const canManage = isAdmin || isDirectivo;
  const registrationOpen = competition?.fixture_state === "inscripcion" &&
    (competition?.turn_status || turn?.turn_status) === "inscripcion";
  const tournamentEditing = competition?.fixture_state === "edicion";
  const canReopenTournament = canManage && competition?.fixture_state === "publicado" &&
    (competition?.turn_status || turn?.turn_status) === "en_curso";
  const canContinueTournamentEdit = canManage && tournamentEditing && !showTournamentEditor;

  useEffect(() => {
    if (!canManage || (!registrationOpen && !tournamentEditing)) {
      setQuickClubs([]);
      return;
    }
    let active = true;
    supabase.rpc("get_fefutin_active_clubs").then(({ data, error: clubsError }) => {
      if (!active) return;
      if (clubsError) {
        setQuickError(clubsError.message || "No se pudieron cargar los equipos de Fichas de equipos.");
        setQuickClubs([]);
        return;
      }
      setQuickClubs(data || []);
      setQuickError("");
    });
    return () => { active = false; };
  }, [canManage, registrationOpen, tournamentEditing]);

  useEffect(() => {
    const openCategories = (competition?.categories || []).filter((category) => registrationOpen ? category.status === "inscripcion" : true);
    const nextCategoryId = openCategories.some((category) => String(category.tournament_category_id) === String(quickCategoryId))
      ? quickCategoryId : (openCategories[0]?.tournament_category_id || "");
    setQuickCategoryId(nextCategoryId);
    if (tournamentEditing && nextCategoryId) setSelectedCategoryId(nextCategoryId);
  }, [competition?.categories, registrationOpen, tournamentEditing, quickCategoryId]);
  const loadCompetition = useCallback(async () => {
    if (!turn?.turn_id) return;
    setLoading(true);
    setError("");
    const [{ data, error: queryError }, { data: fixtureState, error: fixtureStateError }] = await Promise.all([
      supabase.rpc("get_fefutin_turn_competition", { p_turn_id: turn.turn_id }),
      supabase.rpc("get_fefutin_turn_fixture_state", { p_turn_id: turn.turn_id }),
    ]);
    if (queryError || fixtureStateError) {
      setError(queryError?.message || fixtureStateError?.message || "No se pudo cargar el día.");
      setCompetition(null);
      setStandingsError("");
      setTopScorers([]);
      setTopScorersError("");
    } else {
      const competitionData = { ...(data || {}), ...(fixtureState || {}) };
      setCompetition(competitionData);
      setStartDate(competitionData?.fixture_start_date || getLocalDateValue());
      setDaysBetween(competitionData?.fixture_days_between || 7);
      setVenueAddress(competitionData?.venue_address || "");
      setSingleVenue(Boolean(competitionData?.single_venue));
      const nextDates = {};
      (data?.categories || []).forEach((category) => {
        (category.rounds || []).forEach((round) => {
          if (round.turn_journey_id && !nextDates[round.turn_journey_id]) {
            nextDates[round.turn_journey_id] = round.scheduled_date || "";
          }
        });
      });
      setDraftDates(nextDates);
      const nextVenues = {};
      (data?.categories || []).forEach((category) => (category.rounds || []).forEach((round) => {
        if (round.turn_journey_id && nextVenues[round.turn_journey_id] === undefined) nextVenues[round.turn_journey_id] = round.venue_address || "";
      }));
      setDraftVenues(nextVenues);
      const firstCategory = data?.categories?.[0]?.tournament_category_id;
      setSelectedCategoryId((current) =>
        current && data?.categories?.some((item) => item.tournament_category_id === current)
          ? current
          : firstCategory || ""
      );
      setStandingsError("");
      const { data: scorerData, error: scorerError } = await supabase.rpc(
        "get_fefutin_turn_top_scorers",
        { p_turn_id: turn.turn_id }
      );
      if (scorerError) {
        setTopScorers([]);
        setTopScorersError("No se pudo cargar la tabla de goleadores: " + scorerError.message);
      } else {
        setTopScorers(scorerData || []);
        setTopScorersError("");
      }
    }
    setLoading(false);
  }, [turn?.turn_id]);

  useEffect(() => { loadCompetition(); }, [loadCompetition]);

  const categories = competition?.categories || [];
  const activeCategory = categories.find((item) => String(item.tournament_category_id) === String(selectedCategoryId)) || categories[0] || null;
  const quickCategory = categories.find((item) => String(item.tournament_category_id) === String(quickCategoryId)) || categories[0] || null;
  const standings = useMemo(() => buildStandings(activeCategory), [activeCategory]);
  const standingsByGroup = useMemo(() => {
    if (!activeCategory || activeCategory.format !== "groups") {
      return [{ groupNo: null, label: "", rows: standings }];
    }
    const assignments = activeCategory.settings?.groupAssignments || {};
    const configuredGroups = Number(activeCategory.settings?.numGroups) ||
      Math.max(0, ...Object.values(assignments).map((value) => Number(value) || 0));
    return Array.from({ length: configuredGroups }, (_, index) => {
      const groupNo = index + 1;
      const clubs = (activeCategory.clubs || []).filter(
        (club) => Number(assignments[club.club_id] || 0) === groupNo
      );
      const label = groupNo <= 26 ? String.fromCharCode(64 + groupNo) : String(groupNo);
      return { groupNo, label, rows: buildStandings({ ...activeCategory, clubs }) };
    });
  }, [activeCategory, standings]);
  const generalStandings = useMemo(() => buildGeneralStandings(competition), [competition]);
  const categoryMatches = (activeCategory?.rounds || []).flatMap((round) =>
    (round.matches || []).map((match) => ({ ...match, roundNumber: round.round_number, scheduledDate: round.scheduled_date }))
  );
  const selectedTeamMatches = selectedTeamName
    ? categoryMatches.filter((match) => normalize(match.team1) === normalize(selectedTeamName) || normalize(match.team2) === normalize(selectedTeamName))
    : [];
  const playedTeamMatches = selectedTeamMatches.filter((match) => match.score1 != null && match.score2 != null);
  const pendingTeamMatches = selectedTeamMatches.filter((match) => match.score1 == null || match.score2 == null);
  const filteredRounds = (activeCategory?.rounds || []).map((round) => ({
    ...round,
    matches: (round.matches || []).filter((match) => {
      if (!selectedTeamName) return true;
      const belongsToTeam = normalize(match.team1) === normalize(selectedTeamName) || normalize(match.team2) === normalize(selectedTeamName);
      const hasResult = match.score1 != null && match.score2 != null;
      return belongsToTeam && (teamMatchesView === "played" ? hasResult : !hasResult);
    }),
  })).filter((round) => !selectedTeamName || round.matches.length > 0);
  const allFormatsSupported = categories.every((category) => ["league", "groups"].includes(category.format));
  const allMatches = categories.flatMap((category) => (category.rounds || []).flatMap((round) => round.matches || []));
  const allMatchesClosed = allMatches.length > 0 && allMatches.every((match) => match.referee_closed);
  const draftJourneys = useMemo(() => {
    const category = categories.find((item) => String(item.tournament_category_id) === String(selectedCategoryId)) || categories[0] || null;
    return (category?.rounds || []).map((round) => ({
      id: round.turn_journey_id,
      number: round.round_number,
      scheduled_date: round.scheduled_date || "",
      venue_address: round.venue_address || "",
      roundId: round.round_id,
      matches: round.matches || [],
      categoryId: category.tournament_category_id,
    })).filter((journey) => journey.id).sort((a,b) => Number(a.number)-Number(b.number));
  }, [categories, selectedCategoryId]);

  const saveDraftMatch = async (match) => {
    const edit = draftMatchTeams[match.id] || {};
    const localId = edit.local_club_id || match.local_club_id;
    const visitorId = edit.visitor_club_id || match.visitor_club_id;
    setStarting(true); setError(""); setNotice("");
    const { error: saveError } = await supabase.rpc(
      tournamentEditing ? "update_fefutin_edit_category_match" : "update_fefutin_draft_category_match",
      { p_match_id: match.id, p_local_club_id: localId, p_visitor_club_id: visitorId }
    );
    if (saveError) {
      setError(saveError.message || "No se pudo actualizar el encuentro.");
      setStarting(false);
      return;
    }
    setNotice("Encuentro actualizado.");
    setEditingMatchId(null);
    setDraftMatchTeams((current) => { const next = { ...current }; delete next[match.id]; return next; });
    await loadCompetition();
    setStarting(false);
  };

  const saveDraftJourneyDate = async (journeyId) => {
    const date = draftDates[journeyId];
    if (!date) { setError("Elegí una fecha para la jornada."); return; }
    setStarting(true); setError(""); setNotice("");
    const { error: dateError } = tournamentEditing
      ? await supabase.rpc("set_fefutin_edit_journey_date", { p_turn_journey_id: journeyId, p_scheduled_date: date })
      : await supabase.rpc("set_fefutin_draft_journey_date", { p_turn_journey_id: journeyId, p_scheduled_date: date });
    if (dateError) { setError(dateError.message || "No se pudo actualizar la fecha."); setStarting(false); return; }
    if (!tournamentEditing && !singleVenue) {
      const { error: venueError } = await supabase.rpc("set_fefutin_draft_journey_venue", {
        p_turn_journey_id: journeyId, p_venue_address: draftVenues[journeyId] || "",
      });
      if (venueError) { setError(venueError.message || "No se pudo actualizar la sede."); setStarting(false); return; }
    }
    setNotice(tournamentEditing ? "Fecha de jornada actualizada." : "Fecha y sede de jornada actualizadas.");
    await loadCompetition();
    setStarting(false);
  };

  const publishDraft = async () => {
    setStarting(true); setError(""); setNotice("");
    const { data, error: publishError } = await supabase.rpc("publish_fefutin_turn_fixture", {
      p_turn_id: turn.turn_id,
    });
    if (publishError) setError(publishError.message || "No se pudo confirmar el fixture.");
    else { setNotice(`Fixture confirmado: ${data?.journeys || 0} jornadas y ${data?.matches || 0} partidos publicados.`); await loadCompetition(); }
    setStarting(false);
  };

  const finishTurn = async () => {
    if (!canManage || !allMatchesClosed) return;
    const { data, error: finishError } = await supabase.rpc("finish_fefutin_turn", {
      p_turn_id: turn.turn_id,
    });
    if (finishError) {
      setError(finishError.message || "No se pudo finalizar el día.");
      return;
    }
    setNotice(data?.all_turns_finished
      ? "Día finalizado. Todas las competencias de esta rama están finalizadas."
      : "Día finalizado. Los demás días de la rama permanecen independientes.");
    await loadCompetition();
  };

  const addQuickRegistration = async () => {
    if (!canManage || (!registrationOpen && !tournamentEditing) || !quickClubId || !quickCategoryId || quickSaving) return;
    setQuickSaving(true);
    setQuickError("");
    setError("");
    setNotice("");
    const { data: registrationData, error: registrationError } = tournamentEditing
      ? await supabase.rpc("add_fefutin_admin_late_turn_club", {
          p_turn_id: turn.turn_id,
          p_tournament_category_id: quickCategoryId,
          p_club_id: quickClubId,
          p_group_no: quickGroupNo ? Number(quickGroupNo) : null,
        })
      : await supabase.rpc("add_fefutin_admin_quick_turn_club", {
          p_turn_id: turn.turn_id,
          p_tournament_category_id: quickCategoryId,
          p_club_id: quickClubId,
        });
    if (registrationError) {
      setQuickError(registrationError.message || "No se pudo inscribir el equipo.");
    } else {
      const clubName = quickClubs.find((club) => String(club.club_id) === String(quickClubId))?.club_name || "El equipo";
      setNotice(tournamentEditing
        ? `${clubName} fue incorporado. Se generaron ${registrationData?.matches_created || 0} cruces nuevos sin modificar los partidos existentes.`
        : clubName + " quedó inscripto y aprobado en la categoría seleccionada. Su ficha permanente se vinculó a la lista de buena fe.");
      setQuickClubId("");
      setQuickGroupNo("");
      await loadCompetition();
    }
    setQuickSaving(false);
  };

  const beginTournamentEdit = async () => {
    if (!canReopenTournament || starting) return;
    setStarting(true); setError(""); setNotice("");
    const { data, error: editError } = await supabase.rpc("begin_fefutin_turn_edit", { p_turn_id: turn.turn_id });
    if (editError) setError(editError.message || "No se pudo abrir la edición del torneo.");
    else {
      setShowTournamentEditor(true);
      setNotice(`Edición habilitada. ${data?.protected_matches || 0} partido(s) con resultados o planillas quedan protegidos.`);
      await loadCompetition();
    }
    setStarting(false);
  };

  const saveEditJourneyDate = async (journeyId) => {
    const date = draftDates[journeyId];
    if (!date) { setError("Elegí una fecha para la jornada."); return; }
    setStarting(true); setError(""); setNotice("");
    const { error: dateError } = await supabase.rpc("set_fefutin_edit_journey_date", {
      p_turn_journey_id: journeyId, p_scheduled_date: date,
    });
    if (dateError) setError(dateError.message || "No se pudo modificar la fecha de la jornada.");
    else { setNotice("Fecha actualizada. Los partidos con resultados o planillas cerradas no se modifican."); await loadCompetition(); }
    setStarting(false);
  };

  const finishTournamentEdit = async () => {
    if (!tournamentEditing || starting) return;
    setStarting(true); setError(""); setNotice("");
    const { data, error: finishError } = await supabase.rpc("finish_fefutin_turn_edit", { p_turn_id: turn.turn_id });
    if (finishError) setError(finishError.message || "No se pudo confirmar la edición.");
    else { setShowTournamentEditor(false); setNotice(`Edición confirmada. El fixture conserva sus resultados y ahora contiene ${data?.matches || 0} partidos.`); await loadCompetition(); }
    setStarting(false);
  };

  const startTurn = async () => {
    if (!canManage || starting || !turn?.turn_id || !categories.length) return;
    if (!allFormatsSupported) {
      setError("El generador de fixture todavía no admite formatos eliminatorios.");
      return;
    }
    if (!venueAddress.trim()) { setError("Ingresá la sede de juego para este día de competencia."); return; }
    setStarting(true); setError(""); setNotice("");
    const { error: venueConfigError } = await supabase.rpc("configure_fefutin_turn_venues", {
      p_turn_id: turn.turn_id, p_single_venue: singleVenue, p_venue_address: venueAddress.trim(),
    });
    if (venueConfigError) { setError(venueConfigError.message || "No se pudo guardar la configuración de sedes."); setStarting(false); return; }
    const { data, error: startError } = await supabase.rpc("prepare_fefutin_turn_fixture", {
      p_turn_id: turn.turn_id,
      p_mode: fixtureMode,
      p_start_date: startDate,
      p_days_between: Number(daysBetween) || 7,
    });
    if (startError) {
      setError(startError.message || "No se pudo cerrar la inscripción.");
    } else if (fixtureMode === "automatico") {
      setNotice(`Inscripción cerrada y fixture publicado: ${data?.journeys_generated || 0} jornadas y ${data?.matches_generated || 0} partidos.`);
      await loadCompetition();
    } else {
      setNotice("Inscripción cerrada. La propuesta de fixture quedó en borrador para que los directivos puedan modificar cruces, equipos, orden, fechas y sedes antes de publicarla.");
      await loadCompetition();
    }
    setStarting(false);
  };

  if (loading && !competition) {
    return <section className="tc-form-screen" style={{ padding: "1rem", color: "#fff" }}>Cargando día y fixture...</section>;
  }

  return (
    <section className="tc-form-screen tc-fefutin-competition-screen" style={{ width: "100%", maxWidth: "100%", padding: 0, boxSizing: "border-box", color: "#fff" }}>
      <header className="tc-fefutin-screen-hero" style={{ margin: "1rem 0", padding: "1rem", background: "#101010", border: "1px solid #ff0000", borderRadius: "12px", textAlign: "center" }}>
        <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".12em" }}>FEFUTIN · {competition?.branch_name || turn?.branch_name || ""}</small>
        <h2 style={{ margin: ".35rem 0", color: "#fff" }}>{competition?.tournament_title || tournament?.title || "Torneo"} · {(competition?.turno || turn?.turno || "").toLocaleUpperCase("es")}</h2>
        {competition?.fixture_state === "edicion" ? (
          <span style={{ display: "inline-block", marginTop: ".25rem", padding: ".3rem .7rem", border: "1px solid #f59e0b", borderRadius: "999px", background: "#422006", color: "#fbbf24", fontSize: ".72rem", fontWeight: 900 }}>EDICIÓN DE TORNEO ACTIVA</span>
        ) : competition?.fixture_state === "borrador" ? (
          <span style={{ display: "inline-block", marginTop: ".25rem", padding: ".3rem .7rem", border: "1px solid #d97706", borderRadius: "999px", background: "#422006", color: "#fcd34d", fontSize: ".72rem", fontWeight: 900 }}>FIXTURE EN BORRADOR</span>
        ) : (competition?.turn_status || turn?.turn_status) === "en_curso" ? (
          <span style={{ display: "inline-block", marginTop: ".25rem", padding: ".3rem .7rem", border: "1px solid #166534", borderRadius: "999px", background: "#12351f", color: "#4ade80", fontSize: ".72rem", fontWeight: 900, letterSpacing: ".06em" }}>EN COMPETENCIA</span>
        ) : (
          <span style={{ color: "#bbb", fontSize: ".8rem" }}>Estado: {competition?.turn_status || turn?.turn_status || "inscripcion"}</span>
        )}
      </header>

      <section aria-label="Clubes inscriptos" style={{ display: "grid", gap: ".75rem", margin: "0 0 .9rem", padding: ".9rem", background: "linear-gradient(145deg, #202938 0%, #171c27 100%)", border: "1px solid #3b4657", borderLeft: "3px solid #ff0000", borderRadius: "12px" }}>
        <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".6rem", flexWrap: "wrap" }}>
          <strong style={{ color: "#fff", fontSize: ".86rem", letterSpacing: ".04em" }}>CLUBES INSCRIPTOS</strong>
          <small style={{ color: "#aeb8c7", fontSize: ".7rem" }}>{categories.reduce((total, category) => total + (category.clubs || []).length, 0)} inscripciones por categoría</small>
        </header>
        {categories.length ? categories.map((category) => {
          const registeredClubs = [...new Map((category.clubs || []).map((club) => [String(club.club_id || club.club_name), club])).values()];
          return (
            <div key={category.tournament_category_id} style={{ display: "grid", gap: ".5rem" }}>
              <strong style={{ color: "#ff0000", fontSize: ".72rem", letterSpacing: ".06em" }}>{category.name}</strong>
              {registeredClubs.length ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(105px, 1fr))", gap: ".5rem" }}>
                  {registeredClubs.map((club) => {
                    const logoUrl = club.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(club.logo_path).data.publicUrl : null;
                    return (
                      <div key={club.club_id || club.club_name} title={club.club_name} style={{ display: "grid", justifyItems: "center", alignContent: "start", gap: ".4rem", minWidth: 0, padding: ".65rem .45rem", border: "1px solid rgba(174,184,199,.18)", borderRadius: "9px", background: "rgba(10,14,21,.58)", textAlign: "center" }}>
                        {logoUrl ? <img src={logoUrl} alt={`Escudo de ${club.club_name}`} loading="lazy" style={{ width: "54px", height: "54px", objectFit: "contain" }} /> : <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: "54px", height: "54px", fontSize: "1.8rem" }}>⚽</span>}
                        <strong style={{ color: "#fff", fontSize: ".7rem", lineHeight: 1.2, overflowWrap: "anywhere" }}>{club.club_name}</strong>
                      </div>
                    );
                  })}
                </div>
              ) : <small style={{ color: "#9ca3af", fontSize: ".72rem" }}>Todavía no hay clubes inscriptos en esta categoría.</small>}

            </div>
          );
        }) : <small style={{ color: "#9ca3af", fontSize: ".72rem" }}>Todavía no hay categorías configuradas.</small>}
      </section>

      {error && <p role="alert" style={{ color: "#fecaca", background: "#ff0000", border: "1px solid #ff0000", borderRadius: "8px", padding: ".75rem" }}>{error}</p>}
      {notice && <p role="status" style={{ color: "#bbf7d0", background: "#052e16", border: "1px solid #166534", borderRadius: "8px", padding: ".75rem" }}>{notice}</p>}

      {competition?.fixture_state === "inscripcion" && (competition?.turn_status || turn?.turn_status) === "inscripcion" && canManage && (
        <section style={{ display: "grid", gap: ".8rem", padding: "1rem", border: "1px solid #ff0000", borderRadius: "10px", background: "#171c27" }}>
          <strong>CIERRE DE INSCRIPCIÓN · CONFIGURAR FIXTURE</strong>
          <p style={{ color: "#ccc", fontSize: ".8rem", margin: 0 }}>La inscripción se cierra para este día de competencia. Cada categoría conserva sus propios clubes, rondas y partidos.</p>
          <section style={{ display: "grid", gap: ".55rem", padding: ".8rem", border: "1px solid #465164", borderRadius: "9px", background: "#101010" }}>
            <strong style={{ color: "#ff0000", fontSize: ".8rem" }}>INSCRIPCIÓN RÁPIDA DE EQUIPOS</strong>
            <small style={{ color: "#cbd5e1", fontSize: ".72rem" }}>Incorporá un equipo que ya exista en Fichas de equipos, sin crear otra ficha ni salir de la configuración del torneo.</small>
            <label style={{ display: "grid", gap: ".3rem", fontSize: ".76rem" }}>Categoría
              <select value={quickCategoryId} onChange={(event) => { setQuickCategoryId(event.target.value); setQuickClubId(""); }} disabled={!categories.some((category) => category.status === "inscripcion")} style={{ width: "100%", padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
                {categories.filter((category) => category.status === "inscripcion").map((category) => <option key={category.tournament_category_id} value={category.tournament_category_id}>{category.name}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: ".3rem", fontSize: ".76rem" }}>Equipo existente
              <select value={quickClubId} onChange={(event) => setQuickClubId(event.target.value)} style={{ width: "100%", padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
                <option value="">Seleccionar equipo...</option>
                {quickClubs.filter((club) => !(categories.find((category) => String(category.tournament_category_id) === String(quickCategoryId))?.clubs || []).some((registered) => String(registered.club_id) === String(club.club_id))).map((club) => <option key={club.club_id} value={club.club_id}>{club.club_name}</option>)}
              </select>
            </label>
            {quickError && <small role="alert" style={{ color: "#fecaca" }}>{quickError}</small>}
            <button type="button" onClick={addQuickRegistration} disabled={quickSaving || !quickClubId || !quickCategoryId} style={{ width: "100%", minHeight: "42px", padding: ".65rem", border: 0, borderRadius: "7px", background: quickSaving || !quickClubId || !quickCategoryId ? "#555" : "#ff0000", color: "#fff", fontWeight: 900 }}>
              {quickSaving ? "INSCRIBIENDO..." : "INSCRIBIR EQUIPO"}
            </button>
          </section>
          <label style={{ display: "grid", gap: ".3rem", fontSize: ".78rem" }}>Modalidad
            <select value={fixtureMode} onChange={(event) => setFixtureMode(event.target.value)} style={{ padding: ".7rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
              <option value="automatico">Automático · generar y publicar</option>
              <option value="semiautomatico">Semiautomático · generar y editar</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: ".3rem", fontSize: ".78rem" }}>Sede de juego
            <input type="text" value={venueAddress} onChange={(event) => setVenueAddress(event.target.value)} placeholder="Ej.: Club Luzuriaga, dirección" maxLength={240} style={{ padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }} />
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: ".55rem", color: "#fff", fontSize: ".8rem", fontWeight: 800 }}>
            <input type="checkbox" checked={singleVenue} onChange={(event) => setSingleVenue(event.target.checked)} style={{ width: "18px", height: "18px", accentColor: "#ff0000" }} />
            SEDE ÚNICA PARA TODAS LAS JORNADAS
          </label>
          <p style={{ color: "#aaa", fontSize: ".72rem", margin: 0 }}>{singleVenue ? "Esta dirección quedará fijada en todas las jornadas y partidos del día." : "La dirección se propone para las jornadas, pero podrás modificarla individualmente en el fixture."}</p>
          {<>
            <label style={{ display: "grid", gap: ".3rem", fontSize: ".78rem" }}>Fecha de inicio
              <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} style={{ padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }} />
            </label>
            <label style={{ display: "grid", gap: ".3rem", fontSize: ".78rem" }}>Frecuencia entre jornadas (días)
              <input type="number" min="1" max="60" value={daysBetween} onChange={(event) => setDaysBetween(event.target.value)} style={{ padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }} />
            </label>
          </>}
          {fixtureMode === "automatico" && <p style={{ color: "#ddd", fontSize: ".76rem", margin: 0 }}>La aplicación genera y publica el fixture automáticamente con la frecuencia indicada.</p>}
          {fixtureMode === "semiautomatico" && <p style={{ color: "#ddd", fontSize: ".76rem", margin: 0 }}>La aplicación arma todos los cruces según la modalidad y los grupos definidos. Los directivos pueden modificar los enfrentamientos generados, sus fechas y sedes, o quitar un cruce, antes de confirmar y publicar. No se cargan partidos desde cero.</p>}
          {!allFormatsSupported && <p style={{ color: "#fcd34d", fontSize: ".78rem", margin: 0 }}>El generador todavía no admite formatos eliminatorios. Revisá el formato de las categorías antes de continuar.</p>}
          <button type="button" onClick={startTurn} disabled={starting || !categories.length || !allFormatsSupported} style={{ padding: ".8rem", border: 0, borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900, opacity: starting || !categories.length || !allFormatsSupported ? .55 : 1 }}>
            {starting ? "PROCESANDO..." : "CERRAR INSCRIPCIÓN Y CONTINUAR"}
          </button>
        </section>
      )}

      {(competition?.turn_status === "en_curso" && canManage) && (
        <section style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".75rem", flexWrap: "wrap", padding: ".8rem", background: "#171c27", border: "1px solid #555", borderRadius: "9px" }}>
          <span style={{ color: allMatchesClosed ? "#86efac" : "#fcd34d", fontSize: ".78rem", fontWeight: 800 }}>
            {allMatchesClosed ? "TODOS LOS PARTIDOS ESTÁN CERRADOS" : `${allMatches.filter((match) => !match.referee_closed).length} PARTIDO(S) PENDIENTE(S) DE CIERRE`}
          </span>
          <button type="button" onClick={finishTurn} disabled={!allMatchesClosed} style={{ padding: ".65rem .85rem", border: "1px solid #ff0000", borderRadius: "8px", background: allMatchesClosed ? "#ff0000" : "#444", color: "#fff", fontWeight: 900, opacity: allMatchesClosed ? 1 : .55 }}>
            FINALIZAR DÍA
          </button>
        </section>
      )}

      {!!categories.length && (
        <nav className="tc-fefutin-competition-tabs" aria-label="Tablas de la competencia" style={{ display: "flex", gap: ".5rem", overflowX: "auto", padding: ".7rem 0" }}>
          <button type="button" onClick={() => { setSelectedView("general"); setSelectedTeamName(""); }}
            aria-pressed={selectedView === "general"}
            style={{ flex: "0 0 auto", padding: ".65rem .9rem", border: "1px solid #ff0000", borderRadius: "8px", background: selectedView === "general" ? "#ff0000" : "#171c27", color: "#fff", fontWeight: 900 }}>
            TABLA GRAL.
          </button>
          {categories.map((category) => (
            <button key={category.tournament_category_id} type="button" onClick={() => { setSelectedView("category"); setSelectedCategoryId(category.tournament_category_id); setSelectedTeamName(""); setTeamMatchesView("pending"); setTopScorersExpanded(false); }} aria-pressed={selectedView === "category" && activeCategory?.tournament_category_id === category.tournament_category_id}
              style={{ flex: "0 0 auto", padding: ".65rem .9rem", border: "1px solid #ff0000", borderRadius: "8px", background: selectedView === "category" && activeCategory?.tournament_category_id === category.tournament_category_id ? "#ff0000" : "#171c27", color: "#fff", fontWeight: 900 }}>
              {category.name}
            </button>
          ))}
        </nav>
      )}

      {selectedView === "general" && (
        <section className="tc-fefutin-general-standings" style={{ display: "grid", gap: ".7rem", padding: ".9rem", background: "#171c27", border: "1px solid #ff0000", borderRadius: "10px", color: "#fff" }}>
          <header style={{ textAlign: "center" }}>
            <strong style={{ display: "block", color: "#fff", letterSpacing: ".05em" }}>TABLA GENERAL · {competition?.branch_name?.toLocaleUpperCase("es") || ""}</strong>
            <small style={{ color: "#ff0000" }}>{competition?.turno?.toLocaleUpperCase("es") || ""} · TODAS LAS CATEGORÍAS</small>
            <p style={{ color: "#bbb", fontSize: ".74rem", margin: ".4rem 0 0" }}>Cada club suma los puntos obtenidos en todas sus categorías dentro de esta rama y este día. Los demás días se calculan por separado.</p>
          </header>
          {!generalStandings.length ? (
            <p style={{ color: "#ddd", textAlign: "center", margin: ".5rem 0" }}>Todavía no hay clubes inscriptos en este día.</p>
          ) : (
            <div className={`tc-fefutin-general-table ${standingsExpanded ? "is-expanded" : "is-compact"}`} style={{ overflowX: "auto", width: "100%", WebkitOverflowScrolling: "touch" }}>
              <table style={{ width: "100%", minWidth: "650px", borderCollapse: "collapse", color: "#fff", fontSize: ".74rem" }}>
                <thead><tr style={{ background: "#ff0000" }}>
                  {["POS", "CLUB", "PTS", "PJ", "PG", "PE", "PP", "GF", "GC", "DIF"].map((heading) => (
                    <th key={heading} style={{ padding: ".55rem .4rem", textAlign: heading === "CLUB" ? "left" : "center", whiteSpace: "nowrap" }}>{heading}</th>
                  ))}
                </tr></thead>
                <tbody>{generalStandings.map((team, index) => (
                  <tr key={team.clubId} className="tc-fefutin-standings-row" style={{ borderBottom: "1px solid #454545", background: index % 2 ? "#202633" : "#11151d" }}>
                    <td style={{ padding: ".55rem .4rem", textAlign: "center", fontWeight: 900 }}>{index + 1}</td>
                    <td style={{ padding: ".5rem .4rem", fontWeight: 800 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: ".45rem", minWidth: 0 }}>
                        {team.logo_path ? <img src={supabase.storage.from("fefutin-clubs").getPublicUrl(team.logo_path).data.publicUrl} alt={`Escudo de ${team.name}`} style={{ width: "26px", height: "26px", objectFit: "contain", flexShrink: 0 }} /> : null}
                        <span>{team.name}</span>
                      </span>
                    </td>
                    {[team.points, team.played, team.wins, team.draws, team.losses, team.goalsFor, team.goalsAgainst, team.goalDifference].map((value, i) => (
                      <td key={i} style={{ padding: ".55rem .4rem", textAlign: "center", whiteSpace: "nowrap", color: i === 0 ? "#ff0000" : "#fff", fontWeight: i === 0 ? 900 : 600 }}>{value}</td>
                    ))}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <div className="tc-fefutin-table-actions"><small>La tabla general consolida los puntos cuando se cierra la jornada completa.</small><button type="button" onClick={() => setStandingsExpanded((expanded) => !expanded)} aria-expanded={standingsExpanded}>{standingsExpanded ? "OCULTAR ESTADÍSTICAS ▲" : "VER TABLA COMPLETA ▼"}</button></div>
        </section>
      )}

      {selectedView === "category" && activeCategory && (
        <div style={{ display: "grid", gridColumn: "1 / -1", justifySelf: "stretch", alignSelf: "stretch", gap: ".85rem", width: "100%", minWidth: 0, boxSizing: "border-box" }}>
          <section className="tc-fefutin-category-standings" style={{ display: "grid", gridColumn: "1 / -1", justifySelf: "stretch", width: "100%", maxWidth: "none", minWidth: 0, padding: ".9rem", boxSizing: "border-box", overflow: "hidden", background: "#171c27", border: "1px solid #444", borderRadius: "10px" }}>
            <strong style={{ display: "block", color: "#fff" }}>{activeCategory.name} · {activeCategory.format === "league" ? "TODOS CONTRA TODOS" : activeCategory.format}</strong>
            <small style={{ color: "#bbb" }}>{activeCategory.clubs?.length || 0} clubes inscriptos</small>
            {standingsError && <p role="alert" style={{ color: "#ff0000", fontSize: ".76rem" }}>{standingsError}</p>}
            {!standingsError && !standingsByGroup.some((group) => group.rows.length) && <p style={{ color: "#bbb", fontSize: ".76rem", textAlign: "center" }}>La tabla se actualiza con los resultados de los partidos normalizados al cerrarse digitalmente cada encuentro.</p>}
            {standingsByGroup.some((group) => group.rows.length > 0) && (
              <>
                <style>{`
                  @media (max-width: 700px) {
                    .fefutin-standings--compact th:nth-child(n+5),
                    .fefutin-standings--compact td:nth-child(n+5) { display: none; }
                    .fefutin-standings--compact table { width: 100% !important; min-width: 0 !important; }
                    .fefutin-standings--expanded table { width: max-content !important; min-width: 620px !important; }
                  }
                `}</style>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: ".35rem" }}>
                  <button type="button" onClick={() => setStandingsExpanded((expanded) => !expanded)} aria-expanded={standingsExpanded} style={{ display: "inline-flex", alignItems: "center", gap: ".25rem", padding: ".2rem .35rem", border: "1px solid #ff0000", borderRadius: "5px", background: "transparent", color: "#ff0000", fontSize: ".58rem", fontWeight: 800, letterSpacing: ".025em", textAlign: "right", cursor: "pointer" }}>
                    <span>{standingsExpanded ? "OCULTAR ESTADÍSTICAS" : "VER TABLA COMPLETA"}</span>
                    <span aria-hidden="true">{standingsExpanded ? "▲" : "▼"}</span>
                  </button>
                </div>
                {standingsByGroup.map((group) => group.rows.length > 0 && (
                  <div key={group.groupNo ?? "general"} style={{ display: "grid", gap: ".45rem", marginTop: ".75rem" }}>
                    {group.groupNo !== null && <strong style={{ color: "#ff0000", fontSize: ".82rem", letterSpacing: ".06em" }}>GRUPO {group.label}</strong>}
                    <div
                      role="region"
                      className={`fefutin-standings ${standingsExpanded ? "fefutin-standings--expanded" : "fefutin-standings--compact"}`}
                      aria-label={group.groupNo === null ? `Tabla de posiciones de ${activeCategory.name}` : `Tabla de posiciones del grupo ${group.label} de ${activeCategory.name}`}
                      tabIndex={0}
                      style={{ display: "block", width: "100%", maxWidth: "none", minWidth: 0, justifySelf: "stretch", boxSizing: "border-box", overflowX: "scroll", overflowY: "hidden", WebkitOverflowScrolling: "touch", overscrollBehaviorX: "contain", touchAction: "pan-x" }}
                    >
                      <table style={{ width: "100%", minWidth: "100%", borderCollapse: "collapse", tableLayout: "auto", fontSize: ".74rem", color: "#fff" }}>
                        <thead>
                          <tr style={{ background: "#ff0000" }}>
                            {["POS", "CLUB", "PTS", "PJ", "PG", "PE", "PP", "GF", "GC", "DIF"].map((name) => (
                              <th key={name} style={{ padding: ".55rem .45rem", whiteSpace: "nowrap", textAlign: name === "CLUB" ? "left" : "center", ...(name === "POS" ? { width: "7%", minWidth: "44px" } : {}), ...(name === "CLUB" ? { width: "34%", minWidth: "150px" } : {}) }}>{name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {group.rows.map((team, index) => (
                            <tr key={normalize(team.name)} style={{ borderBottom: "1px solid #444" }}>
                              <td style={{ padding: ".55rem .45rem", textAlign: "center", whiteSpace: "nowrap", background: index % 2 ? "#202633" : "#11151d" }}>{index + 1}</td>
                              <td style={{ padding: ".5rem .4rem", fontWeight: 800, whiteSpace: "nowrap", background: index % 2 ? "#202633" : "#11151d" }}>
                                <span style={{ display: "flex", alignItems: "center", gap: ".45rem", minWidth: 0 }}>
                                  {team.logo_path ? (
                                    <img src={supabase.storage.from("fefutin-clubs").getPublicUrl(team.logo_path).data.publicUrl} alt={`Escudo de ${team.name}`} loading="lazy" style={{ width: "24px", height: "24px", objectFit: "contain", borderRadius: "5px", background: "transparent", flexShrink: 0 }} />
                                  ) : (
                                    <span aria-hidden="true" style={{ width: "24px", height: "24px", display: "grid", placeItems: "center", borderRadius: "5px", background: "#ff0000", color: "#fff", fontSize: ".85rem", flexShrink: 0 }}>⚽</span>
                                  )}
                                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: team.name.length > 18 ? ".62rem" : team.name.length > 14 ? ".68rem" : ".76rem", fontWeight: 800, letterSpacing: ".005em" }}>{team.name}</span>
                                </span>
                              </td>
                              {[team.points, team.played, team.wins, team.draws, team.losses, team.goalsFor, team.goalsAgainst, team.goalDifference].map((value, i) => (
                                <td key={i} style={{ padding: ".55rem .4rem", textAlign: "center", whiteSpace: "nowrap", color: i === 0 ? "#ff0000" : "#fff", fontWeight: i === 0 ? 900 : 600, background: index % 2 ? "#202633" : "#11151d" }}>{value}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </>
            )}
          </section>

          <style>{".tc-fefutin-competition-screen .tc-fefutin-scorers{background:linear-gradient(145deg,#202938 0%,#171c27 58%,#111720 100%)!important;border:1px solid rgba(174,184,199,.2)!important;border-left:3px solid #ff0000!important;box-shadow:0 12px 28px rgba(0,0,0,.24),inset 0 1px 0 rgba(255,255,255,.045)!important}.tc-fefutin-competition-screen .tc-fefutin-scorers>button{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:.55rem!important;min-height:62px;padding:.25rem .1rem!important;border:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;color:#fff!important;text-align:left!important;transition:opacity .2s ease,transform .2s ease!important}.tc-fefutin-competition-screen .tc-fefutin-scorers>button:hover{background:transparent!important;filter:brightness(1.12);transform:translateX(2px)}.tc-fefutin-competition-screen .tc-fefutin-scorers>button>span:first-child{flex:1 1 auto;min-width:0}.tc-fefutin-competition-screen .tc-fefutin-scorers>button>span:last-child{flex:0 0 auto;white-space:nowrap}.tc-fefutin-scorers-content{display:grid;gap:.65rem;animation:fefutin-scorers-reveal .32s cubic-bezier(.2,.75,.25,1) both;transform-origin:top}.tc-fefutin-competition-tabs button{position:relative;min-height:44px;padding:.62rem .9rem!important;border:1px solid rgba(255,255,255,.16)!important;border-bottom:2px solid rgba(255,0,0,.55)!important;border-radius:10px!important;background:linear-gradient(145deg,#222b3a,#151b26)!important;color:#dce2eb!important;box-shadow:0 5px 12px rgba(0,0,0,.2),inset 0 1px rgba(255,255,255,.06)!important;transition:transform .22s ease,border-color .22s ease,background .22s ease,box-shadow .22s ease!important}.tc-fefutin-competition-tabs button[aria-pressed=true]{border-color:rgba(255,0,0,.62)!important;border-bottom-color:#ff0000!important;background:linear-gradient(145deg,#ff0000,#ff0000)!important;color:#fff!important;box-shadow:0 7px 17px rgba(0,0,0,.28),0 0 18px rgba(255,0,0,.13),inset 0 1px rgba(255,255,255,.12)!important}.tc-fefutin-competition-tabs button:hover{transform:translateY(-2px)}.tc-fefutin-table-actions button{border:1px solid rgba(255,0,0,.48)!important;border-bottom:2px solid #ff0000!important;border-radius:9px!important;background:linear-gradient(145deg,#303a4b,#1b2330)!important;color:#f5d9de!important;box-shadow:0 5px 12px rgba(0,0,0,.2),inset 0 1px rgba(255,255,255,.06);transition:transform .2s ease,box-shadow .2s ease,border-color .2s ease!important}.tc-fefutin-table-actions button:hover{transform:translateY(-2px);border-color:#ff0000!important;box-shadow:0 8px 16px rgba(0,0,0,.26),0 0 14px rgba(255,0,0,.12)}.tc-fefutin-category-standings,.tc-fefutin-scorers,.tc-fefutin-team-filter,.tc-fefutin-round{animation:fefutin-section-arrive .38s ease both}.tc-fefutin-match-card{transition:transform .2s ease,border-color .2s ease,box-shadow .2s ease!important}.tc-fefutin-match-card:hover{transform:translateY(-2px);border-color:rgba(255,0,0,.38)!important;box-shadow:0 9px 20px rgba(0,0,0,.28)!important}.tc-fefutin-scorers-content>div>div{animation:fefutin-row-arrive .28s ease both}@keyframes fefutin-scorers-reveal{from{opacity:0;transform:translateY(-7px) scaleY(.97)}to{opacity:1;transform:translateY(0) scaleY(1)}}@keyframes fefutin-section-arrive{from{opacity:.65;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}@keyframes fefutin-row-arrive{from{opacity:0;transform:translateX(-6px)}to{opacity:1;transform:translateX(0)}}@media(max-width:600px){.tc-fefutin-competition-screen .tc-fefutin-scorers>button{min-height:58px}.tc-fefutin-competition-tabs button{font-size:.72rem!important}}@media(prefers-reduced-motion:reduce){.tc-fefutin-competition-screen *,.tc-fefutin-competition-screen *:before,.tc-fefutin-competition-screen *:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}.tc-fefutin-competition-screen .tc-fefutin-match-card:hover,.tc-fefutin-competition-tabs button:hover{transform:none!important}}"}</style>
          <section className="tc-fefutin-scorers" style={{ position: "relative", display: "grid", gap: ".75rem", padding: ".9rem", background: "linear-gradient(145deg, #202938 0%, #171c27 52%, #111720 100%)", border: "1px solid #3b4657", borderLeft: "3px solid #ff0000", borderRadius: "12px", boxShadow: "0 8px 22px rgba(0,0,0,.18)", overflow: "hidden" }}>
            <button className="tc-fefutin-scorers-toggle" type="button" onClick={() => setTopScorersExpanded((expanded) => !expanded)} aria-expanded={topScorersExpanded} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".7rem", width: "100%", padding: ".15rem 0", border: 0, background: "transparent", color: "#fff", textAlign: "left", cursor: "pointer" }}>
              <span style={{ display: "grid", gap: ".22rem", minWidth: 0 }}>
                <span style={{ color: "#ff0000", fontSize: ".62rem", fontWeight: 900, letterSpacing: ".14em" }}>GOLES · RENDIMIENTO INDIVIDUAL</span>
                <strong style={{ fontSize: ".88rem", letterSpacing: ".025em" }}>TABLA DE GOLEADORES</strong>
                <small style={{ color: "#aeb8c7", fontSize: ".7rem", fontWeight: 600 }}>{activeCategory.name.toLocaleUpperCase("es")}</small>
              </span>
              <span style={{ flexShrink: 0, display: "inline-flex", alignItems: "center", gap: ".35rem", padding: ".48rem .62rem", border: "1px solid #ff0000", borderRadius: "7px", background: "rgba(255,0,0,.12)", color: "#ff0000", fontSize: ".65rem", fontWeight: 900, letterSpacing: ".035em" }}>{topScorersExpanded ? "MINIMIZAR ▲" : "VER GOLEADORES ▼"}</span>
            </button>
            {topScorersExpanded && (
              <div className="tc-fefutin-scorers-content">
                <small style={{ color: "#aeb8c7", fontSize: ".7rem", lineHeight: 1.45, padding: ".55rem .65rem", borderRadius: "7px", background: "rgba(255,255,255,.035)", border: "1px solid rgba(255,255,255,.07)" }}>Se actualiza con los goles de las planillas digitales cerradas de este día. No incluye registros de torneos anteriores.</small>
                {topScorersError ? (
                  <p role="alert" style={{ color: "#ff0000", fontSize: ".76rem", margin: 0 }}>{topScorersError}</p>
                ) : (
                  <div style={{ display: "grid", gap: ".4rem" }}>
                    {topScorers.filter((item) => normalize(item.categoria) === normalize(activeCategory.name)).map((item, index) => (
                      <div key={item.player_id + "-" + (item.club || "")} style={{ display: "grid", gridTemplateColumns: "32px minmax(0,1fr) 48px", alignItems: "center", gap: ".6rem", padding: ".65rem .7rem", border: index === 0 ? "1px solid #8b6d3d" : "1px solid rgba(174,184,199,.16)", borderRadius: "9px", background: index === 0 ? "linear-gradient(100deg, rgba(255,0,0,.16), rgba(32,41,56,.92) 48%)" : "rgba(10,14,21,.58)" }}>
                        <strong style={{ display: "grid", placeItems: "center", width: "27px", height: "27px", margin: "auto", borderRadius: "8px", background: index === 0 ? "#ff0000" : "rgba(174,184,199,.1)", color: index === 0 ? "#fff" : "#c4ccd8", fontSize: ".78rem", textAlign: "center" }}>{index + 1}</strong>
                        <div style={{ minWidth: 0 }}>
                          <strong style={{ display: "block", color: "#fff", fontSize: ".8rem", overflowWrap: "anywhere" }}>{item.jugador || "Jugador"}</strong>
                          <small style={{ color: "#aaa", fontSize: ".7rem" }}>{item.club || "Sin club"}</small>
                        </div>
                        <strong style={{ display: "grid", placeItems: "center", minHeight: "34px", borderRadius: "8px", background: "rgba(255,0,0,.16)", color: "#fff", border: "1px solid rgba(255,0,0,.38)", textAlign: "center", fontSize: "1rem" }}>{item.goles}<small style={{ color: "#ff0000", fontSize: ".52rem", letterSpacing: ".08em" }}>GOLES</small></strong>
                      </div>
                    ))}
                    {!topScorers.some((item) => normalize(item.categoria) === normalize(activeCategory.name)) && (
                      <p style={{ color: "#bbb", fontSize: ".76rem", textAlign: "center", margin: ".3rem 0" }}>Todavía no hay goles registrados en planillas cerradas de esta categoría.</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="tc-fefutin-team-filter" style={{ display: "grid", gap: ".65rem", padding: ".85rem", background: "#101010", border: "1px solid #444", borderRadius: "10px" }}>
            <strong style={{ color: "#ff0000", fontSize: ".82rem" }}>CONSULTAR PARTIDOS POR EQUIPO</strong>
            <select value={selectedTeamName} onChange={(event) => setSelectedTeamName(event.target.value)} aria-label="Elegir equipo para filtrar sus partidos" style={{ width: "100%", boxSizing: "border-box", padding: ".7rem", borderRadius: "8px", background: "#fff", color: "#171c27", fontWeight: 700 }}>
              <option value="">Todos los equipos · ver fixture completo</option>
              {(activeCategory.clubs || []).map((club) => <option key={club.club_id || club.club_name} value={club.club_name}>{club.club_name}</option>)}
            </select>
            {selectedTeamName ? (
              <>
                <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
                  <button type="button" onClick={() => setTeamMatchesView("pending")} aria-pressed={teamMatchesView === "pending"} style={{ flex: "1 1 120px", padding: ".6rem .7rem", borderRadius: "7px", border: teamMatchesView === "pending" ? "1px solid #fbbf24" : "1px solid #765d20", background: teamMatchesView === "pending" ? "#49380d" : "#241d0b", color: "#fbbf24", fontWeight: 900 }}>⏳ {pendingTeamMatches.length} pendientes</button>
                  <button type="button" onClick={() => setTeamMatchesView("played")} aria-pressed={teamMatchesView === "played"} style={{ flex: "1 1 120px", padding: ".6rem .7rem", borderRadius: "7px", border: teamMatchesView === "played" ? "1px solid #4ade80" : "1px solid #245b38", background: teamMatchesView === "played" ? "#12351f" : "#0c2115", color: "#4ade80", fontWeight: 900 }}>✓ {playedTeamMatches.length} disputados</button>
                </div>
                <small style={{ color: "#aaa" }}>Mostrando los partidos {teamMatchesView === "pending" ? "pendientes" : "disputados"} de {selectedTeamName}.</small>
              </>
            ) : <small style={{ color: "#aaa" }}>Elegí un equipo para consultar sus partidos pendientes o disputados.</small>}
          </section>

          {selectedTeamName && filteredRounds.length === 0 && <p style={{ color: "#bbb", textAlign: "center" }}>{teamMatchesView === "pending" ? "Este equipo no tiene partidos pendientes." : "Este equipo todavía no tiene partidos disputados."}</p>}
          {filteredRounds.map((round) => (
            <section key={round.round_id} className="tc-fefutin-round" style={{ padding: ".85rem", background: "#101010", border: "1px solid #444", borderRadius: "10px" }}>
              <strong style={{ color: "#ff0000" }}>JORNADA {round.round_number} · {round.scheduled_date ? new Date(`${round.scheduled_date}T12:00:00`).toLocaleDateString("es-AR") : "Fecha a confirmar"}</strong>
              <div style={{ display: "grid", gap: ".5rem", marginTop: ".6rem" }}>
                {(round.matches || []).map((match) => {
                  const homeClub = (activeCategory.clubs || []).find((club) => normalize(club.club_name) === normalize(match.team1));
                  const awayClub = (activeCategory.clubs || []).find((club) => normalize(club.club_name) === normalize(match.team2));
                  const homeLogo = homeClub?.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(homeClub.logo_path).data.publicUrl : null;
                  const awayLogo = awayClub?.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(awayClub.logo_path).data.publicUrl : null;
                  const hasResult = match.score1 != null && match.score2 != null;
                  return (
                    <div key={match.id} style={{ display: "grid", gap: ".45rem" }}>
                      {activeCategory.format === "groups" && <small style={{ justifySelf: "start", padding: ".22rem .5rem", borderRadius: "999px", background: "#252d3a", border: "1px solid #ff0000", color: "#fff", fontSize: ".65rem", fontWeight: 900 }}>GRUPO {String.fromCharCode(64 + Number(activeCategory.settings?.groupAssignments?.[match.local_club_id] || 0))}</small>}
                      <div className="tc-fefutin-match-card" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto minmax(0,1fr)", gap: ".55rem", alignItems: "center", padding: ".75rem .6rem", background: "#171c27", border: "1px solid #333", borderRadius: "9px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-start", gap: ".4rem", minWidth: 0 }}>
                          {homeLogo ? <img src={homeLogo} alt={`Escudo de ${match.team1}`} loading="lazy" style={{ width: "30px", height: "30px", objectFit: "contain", flexShrink: 0 }} /> : <span aria-hidden="true" style={{ width: "30px", textAlign: "center", flexShrink: 0 }}>⚽</span>}
                          <strong style={{ fontSize: ".78rem", lineHeight: 1.2, overflowWrap: "anywhere" }}>{match.team1}</strong>
                        </div>
                        <strong style={{ minWidth: "54px", textAlign: "center", color: hasResult ? "#fff" : "#ff0000", fontSize: "1rem", fontWeight: 900, whiteSpace: "nowrap" }}>{hasResult ? `${match.score1} - ${match.score2}` : "VS"}</strong>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: ".4rem", minWidth: 0 }}>
                          <strong style={{ fontSize: ".78rem", lineHeight: 1.2, textAlign: "right", overflowWrap: "anywhere" }}>{match.team2}</strong>
                          {awayLogo ? <img src={awayLogo} alt={`Escudo de ${match.team2}`} loading="lazy" style={{ width: "30px", height: "30px", objectFit: "contain", flexShrink: 0 }} /> : <span aria-hidden="true" style={{ width: "30px", textAlign: "center", flexShrink: 0 }}>⚽</span>}
                        </div>
                      </div>
                      {match.referee_closed && hasResult && (
                        <button type="button" onClick={() => setSheetMatch({ ...match, category: activeCategory.name, roundNumber: round.round_number, scheduledDate: round.scheduled_date })} style={{ justifySelf: "start", display: "inline-flex", alignItems: "center", gap: ".4rem", padding: ".48rem .72rem", border: "1px solid #ff0000", borderRadius: "7px", background: "rgba(255,0,0,.1)", color: "#fff", fontSize: ".68rem", fontWeight: 900, letterSpacing: ".04em", cursor: "pointer" }}>
                          <span aria-hidden="true">▤</span> VER PLANILLA
                        </button>
                      )}
                    </div>
                  );
                })}
                {!round.matches?.length && <p style={{ color: "#aaa", fontSize: ".8rem" }}>Esta categoría no tiene partidos en esta jornada.</p>}
              </div>
            </section>
          ))}
          {!activeCategory.rounds?.length && <p style={{ color: "#bbb", textAlign: "center" }}>El fixture de esta categoría todavía no fue generado.</p>}
        </div>
      )}

      {(canReopenTournament || canContinueTournamentEdit) && (
        <section style={{ display: "grid", gap: ".65rem", padding: "1rem", border: "1px solid #ff0000", borderRadius: "10px", background: "#171c27" }}>
          <strong style={{ color: "#ff0000" }}>¿SE INCORPORA UN EQUIPO A ÚLTIMO MOMENTO?</strong>
          <p style={{ color: "#ddd", fontSize: ".78rem", margin: 0 }}>Podés reabrir la configuración para sumar equipos y ajustar fechas. Los partidos disputados, resultados, puntos, goleadores y planillas quedan protegidos.</p>
          <button type="button" onClick={canReopenTournament ? beginTournamentEdit : () => setShowTournamentEditor(true)} disabled={starting} style={{ minHeight: "44px", padding: ".75rem", border: 0, borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900 }}>
            {starting ? "ABRIENDO EDICIÓN..." : canReopenTournament ? "EDITAR TORNEO" : "CONTINUAR EDICIÓN"}
          </button>
        </section>
      )}

      {tournamentEditing && canManage && showTournamentEditor && (
        <section style={{ display: "grid", gap: ".8rem", padding: "1rem", border: "1px solid #f59e0b", borderRadius: "10px", background: "#171c27" }}>
          <strong style={{ color: "#fbbf24" }}>EDICIÓN SEGURA DEL TORNEO</strong>
          <p style={{ color: "#ddd", fontSize: ".76rem", margin: 0 }}>Los encuentros con resultados o planillas cerradas son de solo lectura. El equipo nuevo recibe cruces contra los rivales de su categoría; en modalidad por grupos elegís su grupo.</p>
          <label style={{ display: "grid", gap: ".3rem", fontSize: ".76rem" }}>Categoría
            <select value={quickCategoryId} onChange={(event) => { setQuickCategoryId(event.target.value); setSelectedCategoryId(event.target.value); setQuickClubId(""); setQuickGroupNo(""); }} style={{ width: "100%", padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
              {categories.map((category) => <option key={category.tournament_category_id} value={category.tournament_category_id}>{category.name}</option>)}
            </select>
          </label>
          {quickCategory?.format === "groups" && (
            <label style={{ display: "grid", gap: ".3rem", fontSize: ".76rem" }}>Grupo de incorporación
              <select value={quickGroupNo} onChange={(event) => setQuickGroupNo(event.target.value)} style={{ width: "100%", padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
                <option value="">Seleccionar grupo...</option>
                {Array.from({ length: Number(quickCategory.settings?.numGroups) || 0 }, (_, index) => <option key={index + 1} value={index + 1}>GRUPO {String.fromCharCode(65 + index)}</option>)}
              </select>
            </label>
          )}
          <label style={{ display: "grid", gap: ".3rem", fontSize: ".76rem" }}>Equipo existente en Fichas de equipos
            <select value={quickClubId} onChange={(event) => setQuickClubId(event.target.value)} style={{ width: "100%", padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
              <option value="">Seleccionar equipo...</option>
              {quickClubs.filter((club) => !(categories.find((category) => String(category.tournament_category_id) === String(quickCategoryId))?.clubs || []).some((registered) => String(registered.club_id) === String(club.club_id))).map((club) => <option key={club.club_id} value={club.club_id}>{club.club_name}</option>)}
            </select>
          </label>
          {quickError && <small role="alert" style={{ color: "#fecaca" }}>{quickError}</small>}
          <button type="button" onClick={addQuickRegistration} disabled={quickSaving || !quickClubId || !quickCategoryId || (quickCategory?.format === "groups" && !quickGroupNo)} style={{ minHeight: "42px", padding: ".65rem", border: 0, borderRadius: "7px", background: "#ff0000", color: "#fff", fontWeight: 900 }}>
            {quickSaving ? "INCORPORANDO..." : "INCORPORAR EQUIPO Y GENERAR SUS CRUCES"}
          </button>
          <div style={{ display: "grid", gap: ".55rem", paddingTop: ".35rem", borderTop: "1px solid #465164" }}>
            <strong style={{ color: "#fff", fontSize: ".78rem" }}>REPROGRAMAR JORNADAS PENDIENTES</strong>
            {(quickCategory?.rounds || []).filter((round) => round.turn_journey_id && round.status !== "finalizada" && !round.matches?.some((match) => match.referee_closed || match.score1 != null || match.score2 != null)).map((round) => (
              <div key={round.turn_journey_id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: ".45rem", alignItems: "end" }}>
                <label style={{ display: "grid", gap: ".25rem", color: "#ddd", fontSize: ".72rem" }}>Jornada {round.round_number}
                  <input type="date" value={draftDates[round.turn_journey_id] || round.scheduled_date || ""} onChange={(event) => setDraftDates((current) => ({ ...current, [round.turn_journey_id]: event.target.value }))} style={{ width: "100%", boxSizing: "border-box", padding: ".58rem", borderRadius: "7px", background: "#fff", color: "#171c27" }} />
                </label>
                <button type="button" onClick={() => saveEditJourneyDate(round.turn_journey_id)} disabled={starting} style={{ padding: ".62rem .7rem", border: "1px solid #f59e0b", borderRadius: "7px", background: "#422006", color: "#fbbf24", fontWeight: 900 }}>GUARDAR</button>
              </div>
            ))}
          </div>
          <p style={{ color: "#9ca3af", fontSize: ".7rem", margin: 0 }}>La confirmación no recalcula ni borra resultados: solo vuelve a publicar las incorporaciones y fechas pendientes.</p>
          <button type="button" onClick={finishTournamentEdit} disabled={starting} style={{ minHeight: "44px", padding: ".75rem", border: 0, borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900 }}>
            {starting ? "GUARDANDO..." : "CONFIRMAR CAMBIOS Y PUBLICAR"}
          </button>
        </section>
      )}

      {(competition?.fixture_state === "borrador" || (tournamentEditing && showTournamentEditor)) && canManage && (
        <section style={{ display: "grid", gap: ".85rem", padding: "1rem", border: "1px solid #ff0000", borderRadius: "10px", background: "#111" }}>
          <header>
            <strong style={{ color: "#ff0000" }}>ORGANIZADOR DE FIXTURE</strong>
            <p style={{ color: "#ccc", fontSize: ".78rem", margin: ".35rem 0 0" }}>
              Los cruces se organizan por categoría. En formato de grupos, solo se permiten enfrentamientos dentro del mismo grupo.
            </p>
          </header>

          <div style={{ display: "grid", gap: ".55rem" }}>
            <strong style={{ color: "#fff", fontSize: ".88rem" }}>JORNADAS · {activeCategory?.name || "CATEGORÍA"}</strong>
            <label style={{ display: "grid", gap: ".3rem", color: "#ddd", fontSize: ".72rem", fontWeight: 800 }}>CATEGORÍA PARA ARMAR EL FIXTURE
              <select value={selectedCategoryId} onChange={(event) => setSelectedCategoryId(event.target.value)} style={{ padding: ".65rem", borderRadius: "7px", background: "#fff", color: "#171c27" }}>
                {categories.map((category) => <option key={category.tournament_category_id} value={category.tournament_category_id}>{category.name}</option>)}
              </select>
            </label>
            <p style={{ color: "#9ca3af", fontSize: ".72rem", margin: 0 }}>La aplicación ya generó las jornadas y los cruces según la modalidad elegida. Desde acá podés ajustar fechas y sedes de esos partidos; no hace falta cargar enfrentamientos manualmente.</p>
            {draftJourneys.map((journey) => {
              const journeyMatches = journey.matches || [];
              const configuredGroupCount = Number(activeCategory?.settings?.numGroups) || 0;
              const groupNumbers = activeCategory?.format === "groups"
                ? Array.from({ length: configuredGroupCount }, (_, index) => index + 1)
                : [];
              const renderMatch = (match) => {
                const assignments = activeCategory?.settings?.groupAssignments || {};
                const groupNo = Number(assignments[match.local_club_id] || 0);
                const groupLabel = groupNo > 0
                  ? (groupNo <= 26 ? String.fromCharCode(64 + groupNo) : String(groupNo))
                  : "";
                const clubs = activeCategory?.clubs || [];
                const groupClubs = activeCategory?.format === "groups"
                  ? clubs.filter((club) => Number(assignments[club.club_id] || 0) === groupNo)
                  : clubs;
                const edit = draftMatchTeams[match.id] || {};
                const localId = edit.local_club_id || match.local_club_id || "";
                const visitorId = edit.visitor_club_id || match.visitor_club_id || "";
                const localName = clubs.find((club) => String(club.club_id) === String(match.local_club_id))?.club_name || match.team1;
                const visitorName = clubs.find((club) => String(club.club_id) === String(match.visitor_club_id))?.club_name || match.team2;
                const isEditing = editingMatchId === match.id;
                return (
                  <div key={match.id} style={{ display: "grid", gap: ".55rem", padding: ".7rem", background: "#101010", border: "1px solid #465164", borderRadius: "9px" }}>
                    <button
                      type="button"
                      disabled={Boolean(match.referee_closed || match.score1 != null || match.score2 != null)}
                      onClick={() => {
                        if (match.referee_closed || match.score1 != null || match.score2 != null) return;
                        setEditingMatchId(isEditing ? null : match.id);
                        setDraftMatchTeams((current) => ({ ...current, [match.id]: { local_club_id: match.local_club_id || "", visitor_club_id: match.visitor_club_id || "" } }));
                      }}
                      aria-expanded={isEditing}
                      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".6rem", width: "100%", padding: 0, border: 0, background: "transparent", color: "#fff", textAlign: "left", cursor: match.referee_closed || match.score1 != null || match.score2 != null ? "not-allowed" : "pointer", opacity: match.referee_closed || match.score1 != null || match.score2 != null ? .65 : 1 }}
                    >
                      <span style={{ display: "grid", gap: ".25rem", minWidth: 0 }}>
                        <strong style={{ color: "#fff", fontSize: ".78rem", lineHeight: 1.45 }}>
                          {activeCategory?.format === "groups" ? `GRUPO ${groupLabel} · ` : ""}
                          {localName} <span style={{ color: "#ff0000" }}>vs</span> {visitorName}
                        </strong>
                        <small style={{ color: "#ff6666", fontWeight: 800 }}>
                          {formatFixtureDate(draftDates[journey.id] ?? journey.scheduled_date)}
                        </small>
                      </span>
                      <span style={{ color: "#ff0000", fontSize: ".65rem", fontWeight: 900, whiteSpace: "nowrap" }}>{match.referee_closed || match.score1 != null || match.score2 != null ? "PARTIDO PROTEGIDO" : isEditing ? "CERRAR ▲" : "EDITAR ✎"}</span>
                    </button>
                    {isEditing && (
                      <div style={{ display: "grid", gap: ".55rem", paddingTop: ".55rem", borderTop: "1px solid #394354" }}>
                        <label style={{ display: "grid", gap: ".25rem", color: "#cbd5e1", fontSize: ".65rem", fontWeight: 800 }}>LOCAL
                          <select value={localId} onChange={(event) => setDraftMatchTeams((current) => ({ ...current, [match.id]: { ...current[match.id], local_club_id: event.target.value } }))} style={{ width: "100%", minWidth: 0, padding: ".6rem", borderRadius: "7px", background: "#202633", color: "#fff", border: "1px solid #687080" }}>
                            {groupClubs.map((club) => <option key={club.club_id} value={club.club_id}>{club.club_name}</option>)}
                          </select>
                        </label>
                        <label style={{ display: "grid", gap: ".25rem", color: "#cbd5e1", fontSize: ".65rem", fontWeight: 800 }}>VISITANTE
                          <select value={visitorId} onChange={(event) => setDraftMatchTeams((current) => ({ ...current, [match.id]: { ...current[match.id], visitor_club_id: event.target.value } }))} style={{ width: "100%", minWidth: 0, padding: ".6rem", borderRadius: "7px", background: "#202633", color: "#fff", border: "1px solid #687080" }}>
                            {groupClubs.map((club) => <option key={club.club_id} value={club.club_id}>{club.club_name}</option>)}
                          </select>
                        </label>
                        <div style={{ display: "flex", gap: ".5rem" }}>
                          <button type="button" disabled={starting || !localId || !visitorId || localId === visitorId} onClick={() => saveDraftMatch(match)} style={{ flex: 1, padding: ".65rem", border: 0, borderRadius: "7px", background: "#ff0000", color: "#fff", fontWeight: 900, fontSize: ".68rem" }}>GUARDAR ENCUENTRO</button>
                          <button type="button" disabled={starting} onClick={() => { setEditingMatchId(null); setDraftMatchTeams((current) => { const next = { ...current }; delete next[match.id]; return next; }); }} style={{ padding: ".65rem .8rem", border: "1px solid #687080", borderRadius: "7px", background: "transparent", color: "#fff", fontWeight: 800, fontSize: ".68rem" }}>CANCELAR</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              };
              return (
                <section key={journey.id} style={{ display: "grid", gap: ".65rem", padding: ".8rem", background: "#171c27", border: "1px solid #465164", borderRadius: "10px" }}>
                  <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: ".6rem" }}>
                    <strong style={{ color: "#ff0000", fontSize: ".9rem" }}>JORNADA {journey.number}</strong>
                    <small style={{ color: "#cbd5e1" }}>{journeyMatches.length} cruces</small>
                  </header>
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: ".5rem", alignItems: "end" }}>
                    <label style={{ display: "grid", gap: ".25rem", color: "#cbd5e1", fontSize: ".65rem", fontWeight: 800 }}>FECHA
                      <input type="date" value={draftDates[journey.id] ?? journey.scheduled_date} onChange={(event) => setDraftDates((current) => ({ ...current, [journey.id]: event.target.value }))} style={{ width: "100%", minWidth: 0, padding: ".55rem", borderRadius: "7px", background: "#101010", color: "#fff", border: "1px solid #687080" }} />
                    </label>
                    <button type="button" onClick={() => saveDraftJourneyDate(journey.id)} disabled={starting} style={{ padding: ".6rem .75rem", border: 0, borderRadius: "7px", background: "#ff0000", color: "#fff", fontWeight: 900, fontSize: ".68rem" }}>GUARDAR FECHA</button>
                  </div>
                  {!singleVenue && <label style={{ display: "grid", gap: ".25rem", color: "#cbd5e1", fontSize: ".65rem", fontWeight: 800 }}>SEDE
                    <input type="text" value={draftVenues[journey.id] ?? journey.venue_address ?? ""} onChange={(event) => setDraftVenues((current) => ({ ...current, [journey.id]: event.target.value }))} placeholder="Dirección de juego" style={{ width: "100%", padding: ".55rem", borderRadius: "7px", background: "#101010", color: "#fff", border: "1px solid #687080", boxSizing: "border-box" }} />
                  </label>}
                  {singleVenue && <small style={{ color: "#aaa" }}>Sede única: {venueAddress}</small>}
                  {groupNumbers.length ? groupNumbers.map((groupNo) => {
                    const label = groupNo <= 26 ? String.fromCharCode(64 + groupNo) : String(groupNo);
                    return <div key={groupNo} style={{ display: "grid", gap: ".45rem" }}>
                      <strong style={{ color: "#fff", fontSize: ".75rem", padding: ".35rem .5rem", background: "#252d3a", borderLeft: "3px solid #ff0000" }}>GRUPO {label}</strong>
                      {journeyMatches.filter((match) => Number(activeCategory.settings?.groupAssignments?.[match.local_club_id] || 0) === groupNo).map(renderMatch)}
                    </div>;
                  }) : journeyMatches.map(renderMatch)}
                  {!journeyMatches.length && <small style={{ color: "#aaa" }}>Esta jornada todavía no tiene cruces generados.</small>}
                </section>
              );
            })}
            {!draftJourneys.length && <p style={{ color: "#ddd", fontSize: ".78rem" }}>Todavía no hay jornadas generadas por la aplicación.</p>}
          </div>

                    {!tournamentEditing && <button type="button" onClick={publishDraft} disabled={starting || !draftJourneys.length} style={{ padding: ".85rem", border: 0, borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900 }}>
            {starting ? "GUARDANDO..." : "CONFIRMAR Y PUBLICAR FIXTURE"}
          </button>}
        </section>
      )}

      {!categories.length && <p style={{ color: "#bbb", textAlign: "center" }}>Este día todavía no tiene categorías configuradas.</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
        <button type="button" onClick={loadCompetition} disabled={loading} className="tc-form-back">↻ Actualizar día</button>
      </div>
      {sheetMatch && (
        <div role="presentation" onClick={() => setSheetMatch(null)} style={{ position: "fixed", inset: 0, zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem", background: "rgba(0,0,0,.82)", backdropFilter: "blur(5px)" }}>
          <section role="dialog" aria-modal="true" aria-labelledby="fefutin-sheet-title" onClick={(event) => event.stopPropagation()} style={{ width: "min(720px, 100%)", maxHeight: "90vh", overflowY: "auto", padding: "1rem", boxSizing: "border-box", background: "#101010", color: "#fff", border: "1px solid #ff0000", borderRadius: "14px", boxShadow: "0 18px 60px rgba(0,0,0,.55)" }}>
            <header style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: ".8rem", marginBottom: ".9rem" }}>
              <div style={{ minWidth: 0 }}>
                <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".13em" }}>FEFUTIN · PLANILLA OFICIAL</small>
                <h3 id="fefutin-sheet-title" style={{ margin: ".35rem 0", fontSize: "1.05rem" }}>{sheetMatch.category} · JORNADA {sheetMatch.roundNumber}</h3>
                <p style={{ margin: 0, color: "#aeb8c7", fontSize: ".75rem" }}>{sheetMatch.scheduledDate ? formatFixtureDate(sheetMatch.scheduledDate) : "Fecha no informada"}{sheetMatch.scheduled_time ? " · " + String(sheetMatch.scheduled_time).slice(0, 5) : ""}{sheetMatch.venue_address ? " · " + sheetMatch.venue_address : ""}</p>
              </div>
              <button type="button" onClick={() => setSheetMatch(null)} aria-label="Cerrar planilla" style={{ flexShrink: 0, width: "36px", height: "36px", border: "1px solid #515b6b", borderRadius: "8px", background: "#202938", color: "#fff", fontSize: "1.1rem", cursor: "pointer" }}>×</button>
            </header>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto minmax(0,1fr)", alignItems: "center", gap: ".55rem", padding: ".8rem", marginBottom: ".9rem", border: "1px solid #343c49", borderRadius: "10px", background: "#171c27" }}>
              <strong style={{ overflowWrap: "anywhere", fontSize: ".82rem" }}>{sheetMatch.team1}</strong>
              <strong style={{ color: "#ff0000", fontSize: "1.25rem", whiteSpace: "nowrap" }}>{sheetMatch.score1} - {sheetMatch.score2}</strong>
              <strong style={{ textAlign: "right", overflowWrap: "anywhere", fontSize: ".82rem" }}>{sheetMatch.team2}</strong>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: ".7rem" }}>
              {[
                { key: "local", label: sheetMatch.team1 },
                { key: "visitante", label: sheetMatch.team2 },
              ].map((side) => {
                const summary = sheetMatch.sheet_summary?.[side.key] || {};
                const events = Array.isArray(summary.events) ? summary.events : [];
                const goals = events.filter((item) => Number(item.goals) > 0);
                const sanctions = events.filter((item) => Number(item.yellow_cards) > 0 || Number(item.red_cards) > 0);
                return (
                  <section key={side.key} style={{ display: "grid", alignContent: "start", gap: ".55rem", padding: ".8rem", border: "1px solid #343c49", borderRadius: "10px", background: "#171c27", minWidth: 0 }}>
                    <strong style={{ fontSize: ".82rem", overflowWrap: "anywhere" }}>{side.label}</strong>
                    <div>
                      <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".08em" }}>GOLES</small>
                      {goals.length ? goals.map((item, index) => (
                        <p key={side.key + "-goal-" + index} style={{ margin: ".35rem 0", color: "#e5e7eb", fontSize: ".78rem" }}>
                          ⚽ {item.name || "Jugador sin nombre"} · {item.goals} {Number(item.goals) === 1 ? "gol" : "goles"}
                        </p>
                      )) : <p style={{ margin: ".35rem 0", color: "#9ca3af", fontSize: ".75rem" }}>Sin goles individuales registrados.</p>}
                    </div>
                    <div>
                      <small style={{ color: "#ff0000", fontWeight: 900, letterSpacing: ".08em" }}>SANCIONES</small>
                      {sanctions.length ? sanctions.map((item, index) => (
                        <p key={side.key + "-card-" + index} style={{ margin: ".35rem 0", color: "#e5e7eb", fontSize: ".78rem" }}>
                          {item.name || "Jugador sin nombre"}{Number(item.shirt_number) > 0 ? " · Nº " + item.shirt_number : ""} — {[
                            Number(item.yellow_cards) > 0 ? item.yellow_cards + " amarilla(s)" : "",
                            Number(item.red_cards) > 0 ? item.red_cards + " roja(s)" : "",
                          ].filter(Boolean).join(" · ")}
                        </p>
                      )) : <p style={{ margin: ".35rem 0", color: "#9ca3af", fontSize: ".75rem" }}>Sin tarjetas registradas.</p>}
                    </div>
                  </section>
                );
              })}
            </div>
            <p style={{ margin: ".8rem 0 0", color: "#86efac", textAlign: "center", fontSize: ".7rem", fontWeight: 800 }}>PLANILLA CERRADA · CONSULTA DE SOLO LECTURA</p>
          </section>
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: ".65rem", paddingBottom: ".5rem" }}>
        <button type="button" className="tc-form-back" onClick={onBack} style={{ width: "auto", minWidth: "0", padding: ".58rem .9rem", borderRadius: "8px", fontSize: ".76rem" }}>← Volver a los días</button>
      </div>
    </section>
  );
}

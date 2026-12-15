import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

const PHOTO_BUCKET = "fefutin-jornada-photos";

const formatDate = (value) => {
  if (!value) return "Fecha sin registrar";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("es-AR", { day: "2-digit", month: "long", year: "numeric" });
};

export function FefutinSheetArchive({ mode = "archive", currentUser, assignedMatches = [], onBack }) {
  const [section, setSection] = useState("digital");
  const [sheets, setSheets] = useState([]);
  const [jornadaSheets, setJornadaSheets] = useState([]);
  const [voidedSheetIds, setVoidedSheetIds] = useState(() => new Set());
  const [voidedPhotoIds, setVoidedPhotoIds] = useState(() => new Set());
  const [playersBySheet, setPlayersBySheet] = useState({});
  const [matchesById, setMatchesById] = useState({});
  const [photos, setPhotos] = useState([]);
  const [tournaments, setTournaments] = useState([]);
  const [tournamentTurns, setTournamentTurns] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedTournamentId, setSelectedTournamentId] = useState("");
  const [jornadaDate, setJornadaDate] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  });
  const [jornadaLabel, setJornadaLabel] = useState("");
  const [photoFile, setPhotoFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");

  const assignedJourneys = useMemo(() => {
    const unique = new Map();
    assignedMatches.forEach((item) => {
      if (!item?.tournament?.id) return;
      const legacyKey = `${item.tournament.id}::legacy::${item.turno || "Semanal"}::${item.scheduled_date || item.round || ""}`;
      const key = String(item.turn_journey_id || legacyKey);
      if (!unique.has(key)) {
        unique.set(key, {
          key,
          tournamentId: item.tournament.id,
          turnId: item.turn_id || null,
          turnJourneyId: item.turn_journey_id || null,
          turno: item.turno || (String(item.tournament.game || "").toLocaleLowerCase("es").includes("fin de semana") ? "fin de semana" : String(item.tournament.game || "").toLocaleLowerCase("es").includes("semanal") ? "entre semana" : "Día sin identificar"),
          journeyNumber: item.journey_number || item.round || null,
          scheduledDate: item.scheduled_date || null,
          title: item.tournamentTitle || item.tournament.title || "Torneo FEFUTIN",
        });
      }
    });
    return [...unique.values()];
  }, [assignedMatches]);

  const loadArchive = async () => {
    setLoading(true);
    setError("");
    const [
      { data: sheetRows, error: sheetsError },
      { data: photoRows, error: photosError },
      { data: jornadaSheetRows, error: jornadaSheetsError },
      { data: tournamentRows, error: tournamentsError },
      { data: turnRows, error: turnsError },
      { data: voidedRows, error: voidedError },
    ] = await Promise.all([
      supabase.from("fefutin_match_sheets").select("*").order("updated_at", { ascending: false }),
      supabase.from("fefutin_jornada_photos").select("*").order("jornada_date", { ascending: false }),
      supabase.from("fefutin_jornada_sheets").select("*").order("jornada_date", { ascending: false }),
      supabase.from("tournaments").select("id, title, game"),
      supabase.rpc("get_fefutin_tournament_turns", { p_tournament_id: null }),
      supabase.from("fefutin_voided_match_sheets").select("sheet_id, photo_ids"),
    ]);

    // La tabla de anulaciones es complementaria: la migración de archivo vigente
    // no la crea. Su ausencia no debe impedir consultar planillas cerradas y fotos.
    const optionalVoidedTableMissing = ["42P01", "PGRST205"].includes(voidedError?.code);
    if (voidedError && optionalVoidedTableMissing) {
      console.warn("Archivo FEFUTIN: tabla opcional de anulaciones no instalada; se continúa sin marcas de anulación.", voidedError);
    }

    if (sheetsError || photosError || jornadaSheetsError || tournamentsError || turnsError || (voidedError && !optionalVoidedTableMissing)) {
      console.error("Error al cargar el archivo FEFUTIN:", { sheetsError, photosError, tournamentsError, voidedError });
      const failedQuery = sheetsError ? "fefutin_match_sheets" :
        photosError ? "fefutin_jornada_photos" :
        jornadaSheetsError ? "fefutin_jornada_sheets (aplicá la migración digital de jornada)" :
        tournamentsError ? "tournaments" : turnsError ? "fefutin_tournament_turns" : "fefutin_voided_match_sheets";
      const failure = sheetsError || photosError || jornadaSheetsError || tournamentsError || turnsError || voidedError;
      setError(`No se pudo cargar ${failedQuery}: ${failure?.message || failure?.details || "error de consulta o permisos"}`);
      setLoading(false);
      return;
    }

    const closedSheets = (sheetRows || []).filter((sheet) =>
      ["cerrada", "cerrado"].includes(String(sheet.estado || "").trim().toLocaleLowerCase("es"))
    );
    const sheetIds = closedSheets.map((sheet) => sheet.id);
    let playersMap = {};

    if (sheetIds.length) {
      const { data: playerRows, error: playersError } = await supabase
        .from("fefutin_match_sheet_players")
        .select("*")
        .in("match_sheet_id", sheetIds);
      if (playersError) {
        console.error("Error al cargar jugadores de planillas cerradas:", playersError);
        setError("Se encontraron planillas cerradas, pero no se pudieron consultar sus jugadores.");
        setLoading(false);
        return;
      }
      playersMap = (playerRows || []).reduce((acc, player) => {
        (acc[player.match_sheet_id] ||= []).push(player);
        return acc;
      }, {});
    }

    const normalizedMatchIds = [...new Set(closedSheets.map((sheet) => sheet.normalized_match_id).filter(Boolean))];
    let matchesMap = {};
    if (normalizedMatchIds.length) {
      const { data: matchRows, error: matchesError } = await supabase
        .from("fefutin_matches")
        .select("id, referee_id, local_score, visitor_score, status, local_name_snapshot, visitor_name_snapshot, scheduled_date")
        .in("id", normalizedMatchIds);
      if (matchesError) {
        console.error("Error al cargar los resultados normalizados:", matchesError);
        setError("Se encontraron planillas cerradas, pero no se pudieron consultar los marcadores definitivos.");
        setLoading(false);
        return;
      }
      matchesMap = (matchRows || []).reduce((acc, match) => {
        acc[match.id] = match;
        return acc;
      }, {});
    }

    const photoItems = await Promise.all((photoRows || []).map(async (photo) => {
      const { data, error: urlError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrl(photo.storage_path, 60 * 30);
      return { ...photo, signedUrl: urlError ? "" : data?.signedUrl || "" };
    }));

    setSheets(closedSheets);
    setJornadaSheets(jornadaSheetRows || []);
    setVoidedSheetIds(new Set((voidedRows || []).map((item) => String(item.sheet_id))));
    setVoidedPhotoIds(new Set((voidedRows || []).flatMap((item) => item.photo_ids || []).map(String)));
    setPlayersBySheet(playersMap);
    setMatchesById(matchesMap);
    setPhotos(photoItems);
    setTournaments(tournamentRows || []);
    setTournamentTurns(turnRows || []);
    setLoading(false);
  };

  useEffect(() => {
    if (mode === "archive") loadArchive();
  }, [mode]);

  useEffect(() => {
    if (assignedJourneys.length && !assignedJourneys.some((item) => item.key === selectedTournamentId)) {
      setSelectedTournamentId(assignedJourneys[0].key);
      if (assignedJourneys[0].scheduledDate) setJornadaDate(assignedJourneys[0].scheduledDate);
    }
  }, [assignedJourneys, selectedTournamentId]);

  const uploadPhoto = async (event) => {
    event.preventDefault();
    if (!currentUser?.id || !selectedTournamentId || !jornadaDate || !photoFile || uploading) return;
    setUploading(true);
    setError("");
    setNotice("");

    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedTypes.includes(photoFile.type)) {
      setError("La foto debe estar en formato JPG, PNG o WEBP.");
      setUploading(false);
      return;
    }
    if (photoFile.size > 12 * 1024 * 1024) {
      setError("La imagen no puede superar los 12 MB.");
      setUploading(false);
      return;
    }

    const extension = photoFile.name.split(".").pop()?.toLowerCase() || "jpg";
    const storagePath = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
    const selectedJourney = assignedJourneys.find((item) => item.key === selectedTournamentId);
    if (!selectedJourney) { setError("No se pudo identificar el día y la jornada de la foto."); setUploading(false); return; }
    const tournament = tournaments.find((item) => item.id === selectedJourney.tournamentId);

    try {
      const { error: uploadError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .upload(storagePath, photoFile, { contentType: photoFile.type, upsert: false });
      if (uploadError) throw uploadError;

      const { error: insertError } = await supabase.from("fefutin_jornada_photos").insert({
        tournament_id: selectedJourney.tournamentId,
        turn_id: selectedJourney.turnId,
        turn_journey_id: selectedJourney.turnJourneyId,
        turno: selectedJourney.turno,
        journey_number: Number(selectedJourney.journeyNumber) || null,
        jornada_date: jornadaDate,
        jornada_label: jornadaLabel.trim() || (selectedJourney.journeyNumber ? `Jornada ${selectedJourney.journeyNumber}` : null),
        referee_id: currentUser.id,
        referee_name: currentUser.username || null,
        storage_path: storagePath,
        original_filename: photoFile.name,
      });
      if (insertError) {
        await supabase.storage.from(PHOTO_BUCKET).remove([storagePath]);
        throw insertError;
      }

      setPhotoFile(null);
      setJornadaLabel("");
      setNotice(`Foto de ${tournament?.title || "la rama"} · ${selectedJourney.turno} · Jornada ${selectedJourney.journeyNumber || "sin número"} guardada correctamente.`);
    } catch (uploadError) {
      console.error("No se pudo guardar la foto de la jornada:", uploadError);
      setError(uploadError.message || "No se pudo guardar la foto. Intentá nuevamente.");
    } finally {
      setUploading(false);
    }
  };

  const getTournamentTitle = (id) =>
    tournaments.find((item) => item.id === id)?.title || "Torneo FEFUTIN";

  const getScore = (sheet, players) => ({
    local: (players || []).filter((player) => String(player.club || "").trim().toLocaleLowerCase("es") === String(sheet.club_local || "").trim().toLocaleLowerCase("es")).reduce((sum, player) => sum + Number(player.goles || 0), 0),
    visitor: (players || []).filter((player) => String(player.club || "").trim().toLocaleLowerCase("es") === String(sheet.club_visitante || "").trim().toLocaleLowerCase("es")).reduce((sum, player) => sum + Number(player.goles || 0), 0),
  });

  const [filterBranch, setFilterBranch] = useState("");
  const [filterTurn, setFilterTurn] = useState("");
  const [filterReferee, setFilterReferee] = useState("");
  const [documentViewBySheet, setDocumentViewBySheet] = useState({});

  const normalizeBranch = (value) => {
    const branch = String(value || "").trim().toLocaleLowerCase("es");
    if (branch.includes("infantil") || branch.includes("baby")) return "Baby fútbol";
    if (branch.includes("femenin") || branch.includes("mujer")) return "Femenino";
    if (branch.includes("mayor") || branch.includes("senior") || branch.includes("sénior")) return "Sénior";
    if (branch.includes("futsal")) return "Futsal";
    return value ? String(value).trim() : "Sin rama";
  };
  const getTournamentBranch = (tournament) => {
    const parts = String(tournament?.game || "").split("·").map((part) => part.trim());
    const explicit = parts.find((part) =>
      ["Infantil", "Femenino", "Mayores", "Baby fútbol", "Sénior", "Futsal"].includes(part)
    );
    if (explicit) return normalizeBranch(explicit);
    const game = String(tournament?.game || "").toLocaleLowerCase("es");
    if (game.includes("futsal")) return "Futsal";
    if (game.includes("femenin") || game.includes("mujer")) return "Femenino";
    if (game.includes("senior") || game.includes("sénior") || game.includes("mayor")) return "Sénior";
    return "Baby fútbol";
  };
  const getTournamentTurn = (tournament) => {
    const parts = String(tournament?.game || "").split("·").map((part) => part.trim().toLocaleLowerCase("es"));
    const days = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo", "entre semana", "fin de semana"];
    const storedDay = parts.find((part) => days.includes(part));
    if (storedDay) return storedDay;
    if (parts.includes("semanal")) return "entre semana";
    return null;
  };
  const getSheetTurn = (sheet) =>
    sheet?.turno ||
    tournamentTurns.find((turn) => String(turn.turn_id) === String(sheet?.turn_id))?.turno ||
    getTournamentTurn(tournaments.find((item) => String(item.id) === String(sheet?.tournament_id)));
  const archivedTournaments = [...tournaments].sort((a, b) =>
    String(a.title || "Torneo sin nombre").localeCompare(String(b.title || "Torneo sin nombre"), "es")
  );
  const ramas = ["Baby fútbol", "Femenino", "Sénior", "Futsal"];
  const findTournamentsForSheet = (sheet) => {
    const ids = [sheet?.tournament_id, ...(Array.isArray(sheet?.tournament_ids) ? sheet.tournament_ids : [])]
      .filter(Boolean).map(String);
    return archivedTournaments.filter((item) => ids.includes(String(item.id)));
  };
  const matchesSheetFilters = (sheet) => {
    const linkedTournaments = findTournamentsForSheet(sheet);
    const sheetBranch = normalizeBranch(sheet?.rama);
    const branchMatches = !filterBranch || (
      (sheet?.rama && sheetBranch === filterBranch) ||
      linkedTournaments.some((item) => getTournamentBranch(item) === filterBranch)
    );
    const turnMatches = !filterTurn || getSheetTurn(sheet) === filterTurn ||
      (!sheet?.turno && !sheet?.turn_id && linkedTournaments.some((item) => getTournamentTurn(item) === filterTurn));
    return branchMatches && turnMatches;
  };

  const normalizeRefereeName = (value) => String(value || "").trim().toLocaleLowerCase("es").replace(/\s+/g, " ");
  const refereeNameById = sheets.reduce((acc, sheet) => {
    const refereeId = matchesById[sheet.normalized_match_id]?.referee_id;
    if (refereeId && sheet.arbitro_designado && !acc[String(refereeId)]) acc[String(refereeId)] = sheet.arbitro_designado;
    return acc;
  }, {});
  const refereeOptions = (() => {
    const options = new Map();
    sheets.forEach((sheet) => {
      const refereeId = matchesById[sheet.normalized_match_id]?.referee_id;
      const label = sheet.arbitro_designado || (refereeId ? `Árbitro ${String(refereeId).slice(0, 8)}` : "");
      if (!label) return;
      const value = refereeId ? String(refereeId) : `name:${normalizeRefereeName(label)}`;
      if (!options.has(value)) options.set(value, { value, label });
    });
    [...jornadaSheets.map((sheet) => ({ id: sheet.referee_id, name: sheet.referee_name })), ...photos.filter((photo) => !photo.match_sheet_id).map((photo) => ({ id: photo.referee_id, name: photo.referee_name }))]
      .filter((item) => item.name || item.id).forEach((item) => {
        const label = item.name || `Árbitro ${String(item.id).slice(0, 8)}`;
        const value = item.id ? String(item.id) : `name:${normalizeRefereeName(label)}`;
        if (!options.has(value)) options.set(value, { value, label });
      });
    return [...options.values()].sort((a, b) => a.label.localeCompare(b.label, "es"));
  })();
  const refereeMatches = (refereeId, refereeName) => {
    if (!filterReferee) return true;
    if (filterReferee.startsWith("name:")) return normalizeRefereeName(refereeName) === filterReferee.slice(5);
    return String(refereeId || "") === filterReferee ||
      normalizeRefereeName(refereeName) === normalizeRefereeName(refereeNameById[filterReferee]);
  };

  const filteredJornadaSheets = filterBranch ? jornadaSheets.filter((sheet) =>
    matchesSheetFilters(sheet) && refereeMatches(sheet.referee_id, sheet.referee_name)
  ) : [];
  const filteredSheets = filterBranch ? sheets.filter((sheet) => {
    const tournament = archivedTournaments.find((item) => String(item.id) === String(sheet.tournament_id));
    const matchRefereeId = matchesById[sheet.normalized_match_id]?.referee_id;
    return Boolean(tournament) &&
      (!filterBranch || getTournamentBranch(tournament) === filterBranch) &&
      (!filterTurn || getSheetTurn(sheet) === filterTurn) &&
      refereeMatches(matchRefereeId, sheet.arbitro_designado);
  }) : [];

  // Una planilla local y otra visitante pertenecen al mismo partido normalizado.
  // Las planillas históricas sin vínculo normalizado conservan una tarjeta propia.
  const filteredMatchGroups = (() => {
    const groups = new Map();
    filteredSheets.forEach((sheet) => {
      const key = sheet.normalized_match_id
        ? `match:${sheet.normalized_match_id}`
        : `sheet:${sheet.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(sheet);
    });
    return [...groups.entries()].map(([key, groupSheets]) => {
      const match = groupSheets[0]?.normalized_match_id
        ? matchesById[groupSheets[0].normalized_match_id] || null
        : null;
      return { key, sheets: groupSheets, match };
    }).filter((group) => refereeMatches(
      group.match?.referee_id,
      group.sheets.find((item) => item.arbitro_designado)?.arbitro_designado
    ));
  })();

  const isPhotoForSheet = (photo, sheet) => {
    if (String(photo.tournament_id) !== String(sheet.tournament_id)) return false;

    const sheetIsVoided = voidedSheetIds.has(String(sheet.id));
    const photoIsVoided = voidedPhotoIds.has(String(photo.id));
    if (sheetIsVoided) return photoIsVoided;
    if (photoIsVoided) return false;

    if (photo.document_type === "category") return String(photo.match_sheet_id) === String(sheet.id);

    if (photo.turn_id && sheet.turn_id && String(photo.turn_id) !== String(sheet.turn_id)) return false;
    const photoJornada = String(photo.jornada_label || "").trim().toLocaleLowerCase("es");
    const sheetJornada = String(sheet.jornada || "").trim().toLocaleLowerCase("es");
    const sameJornada = photoJornada && (
      photoJornada === sheetJornada ||
      photoJornada === `jornada ${sheetJornada}`
    );
    const sameDate = photo.jornada_date && sheet.fecha_partido &&
      photo.jornada_date === sheet.fecha_partido;

    // Si la planilla no tiene fecha y la foto no tiene jornada identificada,
    // la mostramos como respaldo para que el documento físico no quede oculto.
    const missingAssociationData = !sheet.fecha_partido && !photoJornada;

    return Boolean(sameJornada || sameDate || missingAssociationData);
  };

  const filteredPhotos = filterBranch ? photos.filter((photo) => {
    const associatedSheet = photo.match_sheet_id ? sheets.find((item) => String(item.id) === String(photo.match_sheet_id)) : null;
    const assignedRefereeId = matchesById[associatedSheet?.normalized_match_id]?.referee_id;
    if (!refereeMatches(assignedRefereeId || (!associatedSheet ? photo.referee_id : null), associatedSheet?.arbitro_designado || (!associatedSheet ? photo.referee_name : ""))) return false;
    const photoTournament = archivedTournaments.find((item) => String(item.id) === String(photo.tournament_id));
    return Boolean(photoTournament) &&
      (!filterBranch || getTournamentBranch(photoTournament) === filterBranch) &&
      (!filterTurn || getSheetTurn(photo) === filterTurn || (!photo?.turn_id && getTournamentTurn(photoTournament) === filterTurn));
  }) : [];

  const photosForSheet = (sheet) => filteredPhotos.filter((photo) => isPhotoForSheet(photo, sheet));
  const photosForJourney = (sheet) => filteredPhotos.filter((photo) =>
    photo.document_type === "general" && photo.turn_journey_id && sheet.turn_journey_id &&
    String(photo.turn_journey_id) === String(sheet.turn_journey_id)
  );

  return (
    <main className="tc-form-screen" style={{ width: "100%", maxWidth: "100%", minWidth: 0, minHeight: "70vh", padding: "0", color: "#fff", boxSizing: "border-box" }}>
      <section style={{ width: "100%", maxWidth: "100%", minWidth: 0, margin: 0, padding: "clamp(.85rem, 2vw, 1.25rem)", background: "#101010", border: "1px solid #ff0000", borderRadius: "14px", boxSizing: "border-box" }}>
        <button type="button" className="tc-form-back" onClick={onBack}>← Volver</button>
        <h2 style={{ color: "#fff", margin: "1rem 0 .35rem", letterSpacing: ".06em" }}>
          {mode === "upload" ? "FOTO DE PLANILLA GENERAL" : "ARCHIVO DE PLANILLAS"}
        </h2>
        <p style={{ color: "#bbb", fontSize: ".82rem", marginTop: 0, lineHeight: 1.5 }}>
          {mode === "upload"
            ? "Subí una foto legible de la planilla general de la jornada, firmada por los dos referentes."
            : "Buscá una jornada o partido y elegí qué documento querés consultar."}
        </p>

        {mode === "upload" ? (
          <form onSubmit={uploadPhoto} style={{ display: "grid", gap: ".8rem", marginTop: "1rem" }}>
            <label style={{ display: "grid", gap: ".35rem", color: "#eee", fontSize: ".82rem" }}>
              Jornada asignada
              <select required value={selectedTournamentId} onChange={(event) => { const key = event.target.value; setSelectedTournamentId(key); const selected = assignedJourneys.find((item) => item.key === key); if (selected?.scheduledDate) setJornadaDate(selected.scheduledDate); }} style={{ padding: ".75rem", borderRadius: "8px", background: "#fff", color: "#171c27", border: "1px solid #777" }}>
                {assignedJourneys.map((item) => <option key={item.key} value={item.key}>{item.title} · {item.turno} · Jornada {item.journeyNumber || "—"}</option>)}
              </select>
            </label>
            <label style={{ display: "grid", gap: ".35rem", color: "#eee", fontSize: ".82rem" }}>
              Fecha de la jornada
              <input type="date" required value={jornadaDate} onChange={(event) => setJornadaDate(event.target.value)} style={{ padding: ".7rem", borderRadius: "8px", background: "#fff", color: "#171c27", border: "1px solid #777" }} />
            </label>
            <label style={{ display: "grid", gap: ".35rem", color: "#eee", fontSize: ".82rem" }}>
              Número o identificación de jornada (opcional)
              <input value={jornadaLabel} onChange={(event) => setJornadaLabel(event.target.value)} placeholder="Ej.: Jornada 1" style={{ padding: ".7rem", borderRadius: "8px", background: "#fff", color: "#171c27", border: "1px solid #777" }} />
            </label>
            <label style={{ display: "grid", gap: ".4rem", color: "#eee", fontSize: ".82rem" }}>
              Foto de la planilla general firmada
              <input type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setPhotoFile(event.target.files?.[0] || null)} style={{ padding: ".65rem", borderRadius: "8px", background: "#171c27", color: "#fff", border: "1px solid #555" }} />
              <small style={{ color: "#aaa" }}>JPG, PNG o WEBP · Máximo 12 MB.</small>
            </label>
            {error && <p role="alert" style={{ color: "#ff0000", margin: 0 }}>{error}</p>}
            {notice && <p role="status" style={{ color: "#86efac", margin: 0 }}>{notice}</p>}
            <button type="submit" disabled={uploading || !assignedJourneys.length} style={{ padding: ".8rem", border: "1px solid #ff0000", borderRadius: "8px", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: "pointer", opacity: uploading ? .65 : 1 }}>
              {uploading ? "GUARDANDO FOTO..." : "GUARDAR FOTO DE LA JORNADA"}
            </button>
            {!assignedJourneys.length && <p style={{ color: "#ff0000", fontSize: ".8rem" }}>No tenés jornadas designadas que permitan asociar la foto a un día y una fecha.</p>}
          </form>
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: ".65rem", margin: "1rem 0" }}>
              <label style={{ display: "grid", gap: ".3rem", color: "#eee", fontSize: ".76rem", fontWeight: 800 }}>
                1. RAMA
                <select value={filterBranch} onChange={(event) => setFilterBranch(event.target.value)} style={{ minWidth: 0, padding: ".7rem", borderRadius: "8px", background: "#fff", color: "#171c27", border: "1px solid #777" }}>
                  <option value="">Elegí la rama</option>
                  {ramas.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              {filterBranch && (
                <label style={{ display: "grid", gap: ".3rem", color: "#eee", fontSize: ".76rem", fontWeight: 800 }}>
                  2. DÍA
                  <select value={filterTurn} onChange={(event) => setFilterTurn(event.target.value)} style={{ minWidth: 0, padding: ".7rem", borderRadius: "8px", background: "#fff", color: "#171c27", border: "1px solid #777" }}>
                    <option value="">Todos los días</option>
                    {["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo", "entre semana", "fin de semana"].map((dia) => <option key={dia} value={dia}>{dia.charAt(0).toLocaleUpperCase("es") + dia.slice(1)}</option>)}
                  </select>
                </label>
              )}
              {filterBranch && (
                <label style={{ display: "grid", gap: ".3rem", color: "#eee", fontSize: ".76rem", fontWeight: 800 }}>
                  3. ÁRBITRO
                  <select value={filterReferee} onChange={(event) => setFilterReferee(event.target.value)} style={{ minWidth: 0, padding: ".7rem", borderRadius: "8px", background: "#fff", color: "#171c27", border: "1px solid #777" }}>
                    <option value="">Todos los árbitros</option>
                    {refereeOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>
              )}
            </div>
            {filterBranch && (
              <p style={{ color: "#ff0000", textAlign: "center", fontSize: ".8rem", margin: "0 0 .8rem" }}>
                {filterBranch} · {filterTurn || "Todos los días"} · {filterReferee ? refereeOptions.find((item) => item.value === filterReferee)?.label || "Árbitro seleccionado" : "Todos los árbitros"} · Todas las categorías
              </p>
            )}
            {!filterBranch ? (
              <p style={{ color: "#bbb", textAlign: "center", padding: "1.2rem" }}>Elegí una rama para consultar las planillas cargadas de todas sus categorías.</p>
            ) : (
              <>
            <div style={{ display: "grid", gap: ".25rem", margin: "1rem 0 .7rem" }}>
              <strong style={{ color: "#fff", fontSize: ".85rem" }}>PLANILLAS CARGADAS</strong>
              <span style={{ color: "#bbb", fontSize: ".75rem" }}>
                {filteredMatchGroups.length} partido(s) · {filteredJornadaSheets.length} resumen(es) de jornada · {filteredPhotos.length} foto(s) física(s)
              </span>
            </div>
            {loading ? <p style={{ color: "#ccc", textAlign: "center", padding: "1.5rem" }}>Cargando archivo...</p> : error ? <p role="alert" style={{ color: "#ff0000" }}>{error}</p> : (
              <div style={{ display: "grid", gap: ".75rem" }}>
                {filteredMatchGroups.map((group) => {
                  const sheet = group.sheets.find((item) => item.lado === "local") || group.sheets[0];
                  const players = group.sheets.flatMap((item) => playersBySheet[item.id] || []);
                  const score = group.match
                    ? { local: Number(group.match.local_score ?? 0), visitor: Number(group.match.visitor_score ?? 0) }
                    : getScore(sheet, players);
                  const localName = group.match?.local_name_snapshot || sheet.club_local;
                  const visitorName = group.match?.visitor_name_snapshot || sheet.club_visitante;
                  const relatedPhotos = [...new Map(group.sheets
                    .flatMap((item) => photosForSheet(item))
                    .filter((photo) => photo.document_type === "category")
                    .map((photo) => [String(photo.id), photo])).values()];
                  const selectedView = documentViewBySheet[group.key] || "digital";
                  const groupVoided = group.sheets.some((item) => voidedSheetIds.has(String(item.id)));
                  return (
                    <article key={group.key} style={{ border: "1px solid #ff0000", borderRadius: "10px", background: "#171c27", padding: ".85rem" }}>
                      <strong style={{ color: "#fff", display: "block", lineHeight: 1.45 }}>{localName} {score.local} - {score.visitor} {visitorName}</strong>
                      {groupVoided && (
                        <strong style={{ display: "inline-block", marginTop: ".35rem", padding: ".25rem .45rem", border: "1px solid #ff0000", borderRadius: "5px", color: "#ff0000", fontSize: ".68rem", letterSpacing: ".05em" }}>
                          RESULTADO ANULADO · SOLO HISTORIAL
                        </strong>
                      )}
                      <small style={{ display: "block", color: "#bbb", marginTop: ".25rem" }}>{getTournamentTitle(sheet.tournament_id)} · {sheet.categoria || "Sin categoría"} · {sheet.jornada ? `Jornada ${sheet.jornada}` : "Jornada sin indicar"} · {formatDate(group.match?.scheduled_date || sheet.fecha_partido)} · Árbitro: {refereeNameById[String(group.match?.referee_id || "")] || sheet.arbitro_designado || "Sin identificar"}</small>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: ".55rem", marginTop: ".8rem" }}>
                        <button type="button" onClick={() => setDocumentViewBySheet((previous) => ({ ...previous, [group.key]: "digital" }))} style={{ padding: ".65rem .35rem", border: "1px solid #ff0000", borderRadius: "8px", background: selectedView === "digital" ? "#ff0000" : "#101010", color: "#fff", fontWeight: 900, fontSize: ".75rem" }}>PLANILLAS DIGITALES · {group.sheets.length}</button>
                        <button type="button" onClick={() => setDocumentViewBySheet((previous) => ({ ...previous, [group.key]: "physical" }))} style={{ padding: ".65rem .35rem", border: "1px solid #ff0000", borderRadius: "8px", background: selectedView === "physical" ? "#ff0000" : "#101010", color: "#fff", fontWeight: 900, fontSize: ".75rem" }}>PLANILLAS FÍSICAS</button>
                      </div>
                      {selectedView === "digital" ? (
                        <div style={{ marginTop: ".8rem", borderTop: "1px solid #444", paddingTop: ".7rem" }}>
                          <p style={{ margin: ".2rem 0", color: "#ddd", fontSize: ".8rem" }}>Sede: {sheet.sede || "Sin registrar"} · Árbitro: {sheet.arbitro_designado || "Sin registrar"}</p>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: ".7rem", marginTop: ".65rem" }}>
                            {[sheet.club_local, sheet.club_visitante].map((club) => (
                              <div key={club}>
                                <strong style={{ color: "#ff0000", fontSize: ".78rem" }}>{club}</strong>
                                {players.filter((player) => String(player.club || "").trim().toLocaleLowerCase("es") === String(club || "").trim().toLocaleLowerCase("es")).map((player) => (
                                  <div key={player.id} style={{ padding: ".35rem 0", borderBottom: "1px solid #333", color: "#eee", fontSize: ".76rem" }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", gap: ".4rem" }}>
                                      <span>#{player.numero_camiseta || "—"} · {player.apellido} {player.nombre}{player.es_capitan ? " · CAPITÁN" : ""}</span>
                                      <strong>{Number(player.goles || 0)} gol(es)</strong>
                                    </div>
                                    <small style={{ display: "block", color: "#aaa", marginTop: ".15rem" }}>
                                      {player.estado_habilitacion || "Estado sin registrar"} · Amarillas: {Number(player.tarjetas_amarillas || 0)} · Rojas: {Number(player.tarjetas_rojas || 0)}
                                      {player.observaciones ? " · " + player.observaciones : ""}
                                    </small>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div style={{ marginTop: ".8rem", borderTop: "1px solid #444", paddingTop: ".7rem" }}>
                          {relatedPhotos.length ? relatedPhotos.map((photo) => (
                            <div key={photo.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(100px, 160px)", gap: ".7rem", alignItems: "center", marginTop: ".4rem" }}>
                              <div>
                                <strong style={{ color: "#fff", fontSize: ".8rem" }}>{photo.document_type === "category" ? `Planilla firmada · ${photo.categoria || sheet.categoria || "Categoría"}` : (photo.jornada_label || "Planilla general de jornada")}</strong>
                                <small style={{ display: "block", color: "#aaa", marginTop: ".2rem" }}>Firmada · {formatDate(photo.jornada_date)} · {photo.referee_name || "Árbitro sin identificar"}</small>
                                {photo.signedUrl && <a href={photo.signedUrl} target="_blank" rel="noreferrer" style={{ color: "#ff0000", display: "inline-block", marginTop: ".35rem", fontSize: ".78rem" }}>Abrir foto</a>}
                              </div>
                              {photo.signedUrl ? <a href={photo.signedUrl} target="_blank" rel="noreferrer"><img src={photo.signedUrl} alt={photo.document_type === "category" ? "Planilla de categoría firmada" : "Planilla general de jornada firmada"} style={{ width: "100%", maxHeight: "125px", objectFit: "cover", borderRadius: "6px" }} /></a> : <span style={{ color: "#ff0000", fontSize: ".75rem" }}>Foto sin acceso disponible</span>}
                            </div>
                          )) : <p style={{ color: "#f0c3ca", fontSize: ".8rem", margin: 0 }}>Pendiente de archivo: todavía no se cargó la foto física de esta jornada.</p>}
                        </div>
                      )}
                    </article>
                  );
                })}
                {filteredJornadaSheets.map((sheet) => {
                  const generalClubPoints = (Array.isArray(sheet.detalles) ? sheet.detalles : []).reduce((totals, detail) => {
                    if (!detail.resultadoCargado) return totals;
                    const team1 = String(detail.team1 || "").trim();
                    const team2 = String(detail.team2 || "").trim();
                    if (team1) totals.set(team1, (totals.get(team1) || 0) + Number(detail.puntosTeam1 || 0));
                    if (team2) totals.set(team2, (totals.get(team2) || 0) + Number(detail.puntosTeam2 || 0));
                    return totals;
                  }, new Map());
                  const orderedClubPoints = [...generalClubPoints.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es"));
                  return (
                  <article key={sheet.id} style={{ border: "1px solid #ff0000", borderRadius: "12px", background: "#171c27", padding: "clamp(.8rem, 2vw, 1rem)" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: ".65rem" }}>
                      <div>
                        <strong style={{ display: "block", color: "#fff", fontSize: ".9rem", letterSpacing: ".05em" }}>RESUMEN DE JORNADA</strong>
                        <small style={{ display: "block", color: "#bbb", marginTop: ".2rem" }}>
                          {sheet.tournament_title} · {sheet.rama} · {sheet.turno || "Día histórico"} · Jornada {sheet.journey_number || "—"} · {formatDate(sheet.jornada_date)} · {sheet.referee_name || "Árbitro sin identificar"}
                        </small>
                      </div>
                      <div style={{ display: "grid", gap: ".4rem", minWidth: "min(100%, 240px)", padding: ".55rem .7rem", border: "1px solid #555", borderRadius: "9px", background: "#101010" }}>
                        <span style={{ color: "#fff", fontSize: ".72rem", fontWeight: 800, textAlign: "center" }}>PUNTAJE GENERAL</span>
                        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: ".45rem .8rem" }}>
                          {orderedClubPoints.length ? orderedClubPoints.map(([club, points]) => (
                            <strong key={club} style={{ color: "#ff0000", fontSize: ".9rem", overflowWrap: "anywhere" }}>{club} <span style={{ color: "#fff" }}>{points}</span></strong>
                          )) : (
                            <strong style={{ color: "#ff0000", fontSize: "1.05rem" }}>{sheet.puntos_local ?? 0} <span style={{ color: "#aaa", fontSize: ".75rem" }}>-</span> {sheet.puntos_visitante ?? 0}</strong>
                          )}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 245px), 1fr))", gap: ".7rem", marginTop: ".85rem" }}>
                      {(Array.isArray(sheet.detalles) ? sheet.detalles : []).map((detail, index) => {
                        const team1 = detail.team1 || "Equipo local";
                        const team2 = detail.team2 || "Equipo visitante";
                        return (
                          <section key={`${sheet.id}-${index}`} style={{ minWidth: 0, border: "1px solid #454b58", borderRadius: "10px", background: "#101010", padding: ".75rem" }}>
                            <strong style={{ display: "block", color: "#ff0000", fontSize: ".78rem", letterSpacing: ".06em", marginBottom: ".65rem" }}>{detail.categoria || "Categoría"}</strong>
                            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", gap: ".45rem", alignItems: "center" }}>
                              <strong style={{ color: "#fff", fontSize: ".82rem", overflowWrap: "anywhere" }}>{team1}</strong>
                              <strong style={{ color: "#fff", fontSize: "1.2rem", whiteSpace: "nowrap" }}>{detail.score1 == null ? "—" : detail.score1} <span style={{ color: "#ff0000" }}>-</span> {detail.score2 == null ? "—" : detail.score2}</strong>
                              <strong style={{ color: "#fff", fontSize: ".82rem", textAlign: "right", overflowWrap: "anywhere" }}>{team2}</strong>
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: ".5rem", marginTop: ".7rem" }}>
                              <div style={{ borderRadius: "7px", background: "#202633", padding: ".45rem", textAlign: "center" }}>
                                <small style={{ display: "block", color: "#aaa", fontSize: ".65rem" }}>PUNTOS · {team1}</small>
                                <strong style={{ color: "#fff", fontSize: ".95rem" }}>{detail.resultadoCargado ? Number(detail.puntosTeam1 || 0) : "—"}</strong>
                              </div>
                              <div style={{ borderRadius: "7px", background: "#202633", padding: ".45rem", textAlign: "center" }}>
                                <small style={{ display: "block", color: "#aaa", fontSize: ".65rem" }}>PUNTOS · {team2}</small>
                                <strong style={{ color: "#fff", fontSize: ".95rem" }}>{detail.resultadoCargado ? Number(detail.puntosTeam2 || 0) : "—"}</strong>
                              </div>
                            </div>
                          </section>
                        );
                      })}
                    </div>
                    <small style={{ display: "block", color: "#bbb", textAlign: "right", marginTop: ".65rem" }}>Cerrada el {formatDate(String(sheet.closed_at || sheet.jornada_date).slice(0, 10))}</small>
                    {photosForJourney(sheet).length > 0 ? (
                      <div style={{ display: "grid", gap: ".45rem", marginTop: ".75rem", paddingTop: ".65rem", borderTop: "1px solid #444" }}>
                        <strong style={{ color: "#ff0000", fontSize: ".78rem" }}>PLANILLA FÍSICA GENERAL</strong>
                        {photosForJourney(sheet).map((photo) => (
                          <a key={photo.id} href={photo.signedUrl || undefined} target="_blank" rel="noreferrer" style={{ display: "flex", alignItems: "center", gap: ".65rem", color: "#fff", textDecoration: "none" }}>
                            {photo.signedUrl && <img src={photo.signedUrl} alt="Planilla general firmada" style={{ width: "88px", height: "64px", objectFit: "cover", borderRadius: "6px" }} />}
                            <span style={{ fontSize: ".76rem" }}>{photo.original_filename || "Abrir foto de planilla general"} · {formatDate(photo.jornada_date)} · {photo.referee_name || "Árbitro"}</span>
                          </a>
                        ))}
                      </div>
                    ) : <p style={{ color: "#aaa", fontSize: ".76rem", margin: ".6rem 0 0" }}>Foto física general pendiente de carga.</p>}
                  </article>
                  );
                })}
                {filteredPhotos.filter((photo) =>
                  !filteredMatchGroups.some((group) => group.sheets.some((sheet) =>
                    photo.document_type === "category" && String(photo.match_sheet_id) === String(sheet.id)
                  )) &&
                  !filteredJornadaSheets.some((sheet) => photosForJourney(sheet).some((item) => item.id === photo.id))
                ).map((photo) => (
                  <article key={`photo-${photo.id}`} style={{ border: "1px solid #555", borderRadius: "10px", background: "#171c27", padding: ".85rem" }}>
                    <strong style={{ color: "#fff" }}>{getTournamentTitle(photo.tournament_id)} · {photo.jornada_label || "Jornada"}</strong>
                    <small style={{ display: "block", color: "#bbb", margin: ".25rem 0 .6rem" }}>{formatDate(photo.jornada_date)} · {photo.referee_name || "Árbitro sin identificar"}</small>
                    {photo.signedUrl ? <a href={photo.signedUrl} target="_blank" rel="noreferrer" style={{ color: "#ff0000" }}>Abrir planilla física de la jornada</a> : <span style={{ color: "#ff0000", fontSize: ".8rem" }}>Foto sin acceso disponible</span>}
                  </article>
                ))}
                {!filteredMatchGroups.length && !filteredJornadaSheets.length && !filteredPhotos.length && <p style={{ color: "#bbb", textAlign: "center", padding: "1.2rem" }}>No hay documentos que coincidan con esos filtros.</p>}
              </div>
            )}
            <button type="button" className="tc-form-back" onClick={loadArchive} disabled={loading} style={{ marginTop: "1rem" }}>↻ Actualizar archivo</button>
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}

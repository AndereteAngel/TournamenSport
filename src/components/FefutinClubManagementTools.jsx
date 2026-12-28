import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

const entityLabels = {
  fefutin_clubs: "datos institucionales",
  fefutin_club_rosters: "categoría del plantel",
  fefutin_club_roster_players: "ficha de jugador",
  fefutin_club_documents: "documentación del club",
  fefutin_tournament_category_clubs: "participación en torneo",
  fefutin_club_referentes: "vínculo de referente",
  fefutin_club_referente_people: "referente del club",
};

const actionLabels = { insert: "CREÓ", update: "MODIFICÓ", delete: "ELIMINÓ" };
const fieldLabels = {
  name: "nombre",
  headquarters_address: "domicilio",
  locality: "localidad",
  logo_path: "escudo",
  referente_phone: "teléfono de contacto",
  category_label: "categoría",
  first_name: "nombre del jugador",
  last_name: "apellido del jugador",
  dni: "DNI",
  birth_date: "fecha de nacimiento",
  photo_path: "foto",
  approval_status: "estado de aprobación",
  status: "estado",
  jersey_number: "número de camiseta",
  invite_token_hash: "enlace de invitación",
  alias: "alias del referente",
  full_name: "identidad del referente",
};

function changedFieldNames(item) {
  const before = item.before_data || {};
  const after = item.after_data || {};
  const source = item.action === "delete" ? before : after;
  const keys = item.action === "update"
    ? Object.keys(after).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    : Object.keys(source);
  return keys
    .filter((key) => !["id", "club_id", "roster_id", "updated_at", "created_at"].includes(key))
    .map((key) => fieldLabels[key] || key.replaceAll("_", " "))
    .slice(0, 5);
}

const buttonStyle = {
  border: "1px solid #ff0000",
  borderRadius: "8px",
  padding: ".65rem .85rem",
  background: "#171c27",
  color: "#fff",
  fontWeight: 800,
  cursor: "pointer",
};

export function FefutinClubManagementTools({ clubId, clubName, onClubDeactivated }) {
  const [inviteUrl, setInviteUrl] = useState("");
  const [inviteAlias, setInviteAlias] = useState("");
  const [people, setPeople] = useState([]);
  const [inviteError, setInviteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [activity, setActivity] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [membersLoading, setMembersLoading] = useState(false);

  const loadActivity = useCallback(async () => {
    if (!clubId) return;
    setActivityLoading(true);
    const { data, error } = await supabase.rpc("fefutin_get_club_activity", {
      p_club_id: clubId,
      p_limit: 100,
    });
    if (error) {
      setInviteError(error.message || "No se pudo consultar el historial.");
      setActivity([]);
    } else {
      setActivity(data || []);
    }
    setActivityLoading(false);
  }, [clubId]);

  useEffect(() => {
    if (showActivity) loadActivity();
  }, [showActivity, loadActivity]);

  const loadMembers = useCallback(async () => {
    if (!clubId) return;
    setMembersLoading(true);
    const { data, error } = await supabase.rpc("fefutin_list_club_referente_people", { p_club_id: clubId });
    if (error) {
      setInviteError(error.message || "No se pudieron consultar los referentes.");
      setPeople([]);
    } else {
      setPeople(data || []);
    }
    setMembersLoading(false);
  }, [clubId]);

  const revokePerson = async (personId) => {
    setBusy(true);
    setInviteError("");
    const { error } = await supabase.rpc("fefutin_revoke_club_referente_person", { p_person_id: personId });
    if (error) setInviteError(error.message || "No se pudo revocar el acceso.");
    else {
      setInviteError("Acceso del referente revocado.");
      await loadMembers();
    }
    setBusy(false);
  };

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const deactivateClub = async () => {
    if (!clubId || busy) return;
    const confirmed = window.confirm(
      `¿Dar de baja a ${clubName || "este club"}? Dejará de aparecer entre los clubes activos, pero se conservarán sus jugadores, partidos, planillas e historial. Esta acción puede revertirse desde la gestión de clubes.`
    );
    if (!confirmed) return;
    setBusy(true);
    setInviteError("");
    const { error } = await supabase.rpc("set_fefutin_club_active", {
      p_club_id: clubId,
      p_is_active: false,
    });
    if (error) {
      setInviteError(error.message || "No se pudo dar de baja el club.");
      setBusy(false);
      return;
    }
    await onClubDeactivated?.();
    setBusy(false);
  };

  const generateInvite = async () => {
    if (!clubId) return;
    setBusy(true);
    setInviteError("");
    if (!inviteAlias.trim()) {
      setInviteError("Ingresá un alias para identificar a este referente.");
      setBusy(false);
      return;
    }
    const { data: token, error } = await supabase.rpc("fefutin_create_club_referente_invite", {
      p_club_id: clubId,
      p_alias: inviteAlias.trim(),
    });
    if (error) {
      setInviteError(error.message || "No se pudo generar el enlace.");
      setBusy(false);
      return;
    }
    const slug = String(clubName || "club").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "club"; setInviteUrl(`${window.location.origin}/i/${slug}/${encodeURIComponent(token)}`);
    setInviteAlias("");
    setBusy(false);
    loadMembers();
  };

  return (
    <section style={{ display: "grid", gap: ".8rem", margin: "1rem 0", padding: "1rem", border: "1px solid #ff0000", borderRadius: "12px", background: "#111" }}>
      <div>
        <strong style={{ color: "#fff" }}>REFERENTES Y ACTIVIDAD DEL CLUB</strong>
        <p style={{ color: "#aaa", fontSize: ".8rem", margin: ".3rem 0 0" }}>{clubName || "Club seleccionado"} · Cada referente tendrá su propio alias, enlace y PIN.</p>
      </div>
      <div style={{ display: "grid", gap: ".45rem", padding: ".75rem", borderRadius: "9px", background: "#1b1b1b", border: "1px solid #333" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: ".5rem", alignItems: "center" }}>
          <strong style={{ color: "#fff", fontSize: ".78rem" }}>REFERENTES VINCULADOS</strong>
          <button type="button" onClick={loadMembers} disabled={membersLoading} style={{ ...buttonStyle, padding: ".3rem .55rem" }}>↻</button>
        </div>
        {membersLoading ? <span style={{ color: "#aaa", fontSize: ".75rem" }}>Cargando referentes...</span> : people.length ? people.map((person) => (
          <div key={person.person_id} style={{ display: "flex", justifyContent: "space-between", gap: ".6rem", alignItems: "center", borderTop: "1px solid #333", paddingTop: ".45rem" }}>
            <div style={{ minWidth: 0 }}>
              <strong style={{ color: "#fff", fontSize: ".78rem", display: "block" }}>{person.alias}</strong>
              <span style={{ color: "#999", fontSize: ".68rem" }}>{person.is_registered ? person.full_name : "Pendiente de registro"}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: ".4rem" }}>
              <span style={{ color: person.status === "activo" ? "#86efac" : "#fca5a5", fontSize: ".66rem", fontWeight: 900, whiteSpace: "nowrap" }}>{String(person.status).toUpperCase()}</span>
              {person.status === "activo" && <button type="button" disabled={busy} onClick={() => revokePerson(person.person_id)} style={{ ...buttonStyle, padding: ".3rem .45rem", fontSize: ".62rem" }}>REVOCAR</button>}
            </div>
          </div>
        )) : <span style={{ color: "#aaa", fontSize: ".75rem" }}>Todavía no hay referentes vinculados.</span>}
      </div>
      <div style={{ display: "grid", gap: ".5rem", padding: ".75rem", borderRadius: "9px", background: "#1b1b1b", border: "1px solid #333" }}>
        <strong style={{ color: "#fff", fontSize: ".78rem" }}>CREAR INVITACIÓN INDIVIDUAL</strong>
        <label style={{ display: "grid", gap: ".35rem", color: "#ddd", fontSize: ".72rem", fontWeight: 800 }}>
          ALIAS DEL REFERENTE
          <input value={inviteAlias} onChange={(event) => setInviteAlias(event.target.value)} maxLength={24} placeholder="Ej.: juan82" autoComplete="off" style={{ width: "100%", boxSizing: "border-box", padding: ".7rem", borderRadius: "8px", border: "1px solid #555", background: "#fff", color: "#171c27" }} />
        </label>
        <button type="button" onClick={generateInvite} disabled={busy || !inviteAlias.trim()} style={{ ...buttonStyle, background: "#ff0000" }}>
          {busy ? "PROCESANDO..." : "GENERAR LINK PERSONAL"}
        </button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".55rem" }}>
        <button type="button" onClick={() => setShowActivity((value) => !value)} style={buttonStyle}>
          {showActivity ? "OCULTAR HISTORIAL" : "VER HISTORIAL DE ACTIVIDAD"}
        </button>

      </div>
      {inviteUrl && (
        <div style={{ display: "grid", gap: ".45rem" }}>
          <input readOnly value={inviteUrl} onFocus={(event) => event.target.select()} style={{ width: "100%", boxSizing: "border-box", padding: ".7rem", borderRadius: "8px", border: "1px solid #555", background: "#fff", color: "#171c27", fontSize: ".8rem" }} />
          <button type="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText(inviteUrl);
              setInviteError("Enlace copiado. Podés enviarlo a los referentes.");
            } catch {
              setInviteError("Seleccioná el enlace y copialo manualmente.");
            }
          }} style={{ ...buttonStyle, background: "#ff0000", minHeight: "46px", fontSize: ".82rem" }}>📋 COPIAR LINK</button>
        </div>
      )}
      <div style={{ display: "grid", gap: ".4rem", padding: ".75rem", border: "1px solid #7f1d1d", borderRadius: "9px", background: "#240b0b" }}>
        <strong style={{ color: "#fecaca", fontSize: ".78rem" }}>BAJA DEL CLUB</strong>
        <span style={{ color: "#d1d5db", fontSize: ".72rem", lineHeight: 1.45 }}>El club dejará de figurar como activo. Se conservarán sus jugadores, partidos, planillas e historial.</span>
        <button type="button" onClick={deactivateClub} disabled={busy} style={{ ...buttonStyle, background: "#ff0000", borderColor: "#ff0000", minHeight: "44px" }}>
          {busy ? "PROCESANDO..." : "DAR DE BAJA CLUB"}
        </button>
      </div>
      {inviteError && <p role="status" style={{ margin: 0, color: "#fecaca", fontSize: ".8rem" }}>{inviteError}</p>}
      {showActivity && (
        <div style={{ display: "grid", gap: ".5rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: ".5rem" }}>
            <strong style={{ color: "#fff", fontSize: ".82rem" }}>HISTORIAL · ÚLTIMOS 100 MOVIMIENTOS</strong>
            <button type="button" onClick={loadActivity} disabled={activityLoading} style={{ ...buttonStyle, padding: ".35rem .55rem" }}>↻</button>
          </div>
          {activityLoading ? (
            <p style={{ color: "#aaa", margin: 0 }}>Cargando historial...</p>
          ) : activity.length ? (
            <div style={{ display: "grid", gap: ".45rem", maxHeight: "420px", overflowY: "auto" }}>
              {activity.map((item) => (
                <article key={item.id} style={{ padding: ".65rem", borderRadius: "8px", background: "#1b1b1b", border: "1px solid #333" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: ".5rem", flexWrap: "wrap" }}>
                    <strong style={{ color: "#fff", fontSize: ".78rem" }}>{item.actor_alias ? `${item.actor_name || "Referente"} · @${item.actor_alias}` : item.actor_name || "Usuario del sistema"}</strong>
                    <time style={{ color: "#aaa", fontSize: ".68rem" }}>{new Date(item.created_at).toLocaleString("es-AR")}</time>
                  </div>
                  <div style={{ color: "#fca5a5", fontSize: ".72rem", fontWeight: 900, marginTop: ".2rem" }}>
                    {actionLabels[item.action] || String(item.action || "").toUpperCase()} · {entityLabels[item.entity_table] || item.entity_table}
                  </div>
                  <div style={{ color: "#cbd5e1", fontSize: ".7rem", marginTop: ".15rem" }}>
                    {changedFieldNames(item).length ? `Cambios: ${changedFieldNames(item).join(", ")}` : "Movimiento registrado"}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p style={{ color: "#aaa", margin: 0, fontSize: ".8rem" }}>Todavía no hay movimientos registrados para este club.</p>
          )}
        </div>
      )}
    </section>
  );
}

export default FefutinClubManagementTools;

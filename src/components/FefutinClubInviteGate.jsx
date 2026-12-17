import { useEffect, useState } from "react";
import { supabase, setFefutinOperatorSession } from "../supabaseClient";

const fieldStyle = {
  width: "100%", boxSizing: "border-box", padding: ".85rem",
  borderRadius: "9px", border: "1px solid #555", background: "#fff",
  color: "#171c27", fontSize: "1rem",
};

export function FefutinClubInviteGate({ currentUser, onAccepted }) {
  const [token] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const segments = window.location.pathname.split("/").filter(Boolean);
    return (segments[0]?.toLowerCase() === "i" ? (segments.length > 2 ? segments[2] : segments[1]) : "") || params.get("club_invite") || "";
  });
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [club, setClub] = useState(null);

  useEffect(() => {
    if (!token) { setChecking(false); return; }
    let cancelled = false;
    const load = async () => {
      setChecking(true);
      const { data, error: previewError } = await supabase.rpc("fefutin_get_club_referente_invite_preview", { p_token: token });
      if (cancelled) return;
      const preview = Array.isArray(data) ? data[0] : data;
      if (previewError || !preview) {
        setError(previewError?.message || "La invitación no existe, fue revocada o el club no está habilitado.");
        setClub(null);
      } else {
        const logoUrl = preview.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(preview.logo_path).data.publicUrl : "";
        setClub({ ...preview, logoUrl });
      }
      setChecking(false);
    };
    load();
    return () => { cancelled = true; };
  }, [token]);

  const submit = async (event) => {
    event.preventDefault();
    if (!currentUser?.id) { setError("Iniciá sesión en FEFUTIN para continuar."); return; }
    if (!/^\d{4,6}$/.test(pin)) { setError("El PIN debe tener entre 4 y 6 números."); return; }
    if (!club?.is_registered && (!firstName.trim() || !lastName.trim())) {
      setError("Completá tu nombre y apellido."); return;
    }
    setLoading(true);
    setError("");
    let result;
    if (club.is_registered) {
      const response = await supabase.rpc("fefutin_login_invited_club_referente", { p_token: token, p_pin: pin });
      result = response.data;
      if (response.error) {
        setError(response.error.message || "No se pudo validar el PIN.");
        setLoading(false);
        return;
      }
    } else {
      const response = await supabase.rpc("fefutin_register_invited_club_referente", {
        p_token: token, p_full_name: (firstName.trim() + " " + lastName.trim()).trim(), p_pin: pin,
      });
      if (response.error) {
        setError(response.error.message || "No se pudo registrar el referente.");
        setLoading(false);
        return;
      }
      const login = await supabase.rpc("fefutin_login_invited_club_referente", { p_token: token, p_pin: pin });
      result = login.data;
      if (login.error) {
        setError(login.error.message || "El registro se guardó, pero no se pudo iniciar la sesión. Volvé a ingresar con tu PIN.");
        setLoading(false);
        return;
      }
    }
    if (!result?.session_token || !result?.club_id) {
      setError("No se recibió una sesión válida del referente.");
      setLoading(false);
      return;
    }
    sessionStorage.setItem("fefutin_referente_session", result.session_token);
    setFefutinOperatorSession(result.session_token);
    sessionStorage.setItem("fefutin_referente_person", JSON.stringify({
      personId: result.person_id, clubId: result.club_id, alias: result.alias, fullName: result.full_name,
    }));
    const { data: membershipId, error: membershipError } = await supabase.rpc("fefutin_activate_referente_membership", { p_club_id: result.club_id });
    if (membershipError || !membershipId) {
      setError(membershipError?.message || "No se pudo habilitar el acceso al club.");
      setLoading(false);
      return;
    }
    window.history.replaceState({}, "", "/");
    if (onAccepted) {
      const ok = await onAccepted(result.club_id, {
        personId: result.person_id, alias: result.alias, fullName: result.full_name,
      });
      if (!ok) setError("La identidad se validó, pero no pudimos actualizar la aplicación.");
      setLoading(false);
      return;
    }
    window.location.reload();
  };

  if (!token || !currentUser?.id) return null;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", padding: "12px", overflowY: "auto", background: "rgba(5,7,11,.97)" }}>
      <section style={{ width: "min(100%, 480px)", maxHeight: "calc(100dvh - 24px)", overflowY: "auto", boxSizing: "border-box", padding: "clamp(1rem, 4vw, 2rem)", borderRadius: "18px", border: "1px solid #ff0000", background: "linear-gradient(145deg,#20242d,#101319)", color: "#fff" }}>
        <div style={{ textAlign: "center", marginBottom: "1.2rem" }}>
          {club?.logoUrl ? <img src={club.logoUrl} alt={"Escudo de " + club.club_name} style={{ width: "104px", height: "104px", objectFit: "contain", borderRadius: "16px", background: "#fff", padding: "6px" }} /> : <img src="/fefutin-logo-2026.png" alt="FEFUTIN" style={{ width: "84px", height: "84px", objectFit: "contain" }} />}
          {club?.club_name && <h2 style={{ margin: ".55rem 0 .2rem", color: "#fff" }}>{club.club_name}</h2>}
          {club?.locality && <p style={{ margin: 0, color: "#aaa", fontSize: ".8rem" }}>{club.locality}</p>}
          <div style={{ color: "#ff5555", fontSize: ".72rem", fontWeight: 900, letterSpacing: "2px", marginTop: ".5rem" }}>INVITACIÓN PERSONAL DE CLUB</div>
          <h1 style={{ margin: ".45rem 0", fontSize: "1.4rem" }}>Ingreso de referente</h1>
          {club?.referente_alias && <div style={{ margin: ".6rem auto", padding: ".7rem", borderRadius: "9px", background: "#171c27", border: "1px solid #475569" }}><span style={{ display: "block", color: "#aaa", fontSize: ".7rem" }}>ALIAS ASIGNADO</span><strong style={{ fontSize: "1.1rem" }}>{club.referente_alias}</strong></div>}
        </div>
        {checking ? <p style={{ textAlign: "center", color: "#cbd5e1" }}>Verificando invitación...</p> :
          !club ? <p role="alert" style={{ color: "#fecaca" }}>{error || "Invitación no disponible."}</p> :
          !currentUser?.id ? <p style={{ textAlign: "center", color: "#cbd5e1" }}>Iniciá sesión en FEFUTIN para validar tu identidad y continuar.</p> :
          <form onSubmit={submit} style={{ display: "grid", gap: ".8rem" }}>
            {!club.is_registered && <>
              <label style={{ display: "grid", gap: ".4rem", color: "#e5e7eb", fontSize: ".82rem", fontWeight: 800 }}>NOMBRE
                <input value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" maxLength={80} style={fieldStyle} required />
              </label>
              <label style={{ display: "grid", gap: ".4rem", color: "#e5e7eb", fontSize: ".82rem", fontWeight: 800 }}>APELLIDO
                <input value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" maxLength={80} style={fieldStyle} required />
              </label>
              <p style={{ margin: 0, color: "#cbd5e1", fontSize: ".78rem" }}>Es tu primer ingreso: registrá tu nombre y apellido y creá un PIN personal.</p>
            </>}
            {club.is_registered && <p style={{ margin: 0, color: "#cbd5e1", fontSize: ".82rem", textAlign: "center" }}>Tu referente ya está registrado. Ingresá tu PIN personal.</p>}
            <label style={{ display: "grid", gap: ".4rem", color: "#e5e7eb", fontSize: ".82rem", fontWeight: 800 }}>PIN PERSONAL (4 A 6 NÚMEROS)
              <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} style={fieldStyle} required />
            </label>
            {error && <p role="alert" style={{ margin: 0, padding: ".7rem", borderRadius: "8px", background: "#450a0a", color: "#fecaca", fontSize: ".82rem" }}>{error}</p>}
            <button type="submit" disabled={loading} style={{ border: "1px solid #ff0000", borderRadius: "9px", padding: ".9rem", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: loading ? "wait" : "pointer" }}>
              {loading ? "VALIDANDO..." : club.is_registered ? "INGRESAR AL CLUB" : "REGISTRARME Y ENTRAR"}
            </button>
          </form>}
      </section>
    </div>
  );
}
export default FefutinClubInviteGate;

import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "0.85rem",
  borderRadius: "9px",
  border: "1px solid #555",
  background: "#fff",
  color: "#171c27",
  fontSize: "1rem",
};

export function FefutinClubInviteGate({ currentUser, onAccepted }) {
  const [token, setToken] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const segments = window.location.pathname.split("/").filter(Boolean);
    const routeToken = segments[0]?.toLowerCase() === "i"
      ? (segments.length > 2 ? segments[2] : segments[1])
      : "";
    return routeToken || params.get("club_invite") || "";
  });
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [club, setClub] = useState(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const loadProfile = async () => {
      setChecking(true);
      setError("");
      const { data: clubPreview, error: previewError } = await supabase.rpc("fefutin_get_club_invite_preview", { p_token: token });
      if (cancelled) return;
      const preview = Array.isArray(clubPreview) ? clubPreview[0] : clubPreview;
      if (previewError || !preview) {
        setError(previewError?.message || "La invitación no existe, fue revocada o el club todavía no está habilitado.");
        setChecking(false);
        return;
      }
      const logoUrl = preview.logo_path ? supabase.storage.from("fefutin-clubs").getPublicUrl(preview.logo_path).data.publicUrl : ""; setClub({ ...preview, logoUrl });
      if (!currentUser?.id) { setChecking(false); return; }
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("first_name,last_name,role")
        .eq("id", currentUser.id)
        .maybeSingle();
      if (cancelled) return;
      if (profileError || !profile) {
        setError(profileError?.message || "No se pudo cargar tu perfil.");
        setChecking(false);
        return;
      }
      setFirstName(profile.first_name || "");
      setLastName(profile.last_name || "");
      setError("");
      setChecking(false);
    };
    loadProfile();
    return () => { cancelled = true; };
  }, [token, currentUser?.id]);

  const acceptInvite = async (inviteToken) => {
    setLoading(true);
    setError("");
    const { data: clubId, error: acceptError } = await supabase.rpc("fefutin_accept_club_invite", {
      p_token: inviteToken,
    });
    if (acceptError) {
      setError(acceptError.message || "No se pudo aceptar la invitación.");
      setLoading(false);
      return;
    }
    const { data: membership, error: membershipError } = await supabase
      .from("fefutin_club_referentes")
      .select("club_id,status")
      .eq("user_id", currentUser.id)
      .eq("club_id", clubId)
      .eq("status", "activo")
      .maybeSingle();
    if (membershipError || !membership) {
      setError(membershipError?.message || "La invitación no pudo habilitar tu acceso a este club.");
      setLoading(false);
      return;
    }
    window.history.replaceState({}, "", "/");
    if (onAccepted) { const refreshed = await onAccepted(clubId); if (!refreshed) { setError("El club te vinculó, pero no pudimos actualizar tu sesión. Cerrá sesión y volvé a ingresar."); setLoading(false); } return; }
    window.location.reload();
  };

  const hasSavedIdentity = Boolean(firstName.trim() && lastName.trim());

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!hasSavedIdentity && (!firstName.trim() || !lastName.trim())) {
      setError("Completá tu nombre y apellido para continuar.");
      return;
    }
    setLoading(true);
    setError("");
    if (!hasSavedIdentity) {
      const { error: identityError } = await supabase.rpc("fefutin_save_referente_identity", {
        p_first_name: firstName.trim(),
        p_last_name: lastName.trim(),
      });
      if (identityError) {
        setError(identityError.message || "No se pudieron guardar tus datos.");
        setLoading(false);
        return;
      }
    }
    await acceptInvite(token);
  };

  if (!token) return null;

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", padding: "max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom))", overflowY: "auto", WebkitOverflowScrolling: "touch", background: "rgba(5,7,11,.97)" }}>
      <section style={{ width: "min(100%, 480px)", maxHeight: "calc(100dvh - 24px)", overflowY: "auto", boxSizing: "border-box", padding: "clamp(1rem, 4vw, 2rem)", borderRadius: "18px", border: "1px solid #ff0000", background: "linear-gradient(145deg,#20242d,#101319)", boxShadow: "0 20px 70px rgba(0,0,0,.55)", color: "#fff" }}>
        <div style={{ textAlign: "center", marginBottom: "1.3rem" }}>
          {club?.logoUrl ? <img src={club.logoUrl} alt={"Escudo de " + club.club_name} style={{ width: "104px", height: "104px", objectFit: "contain", borderRadius: "16px", background: "#fff", padding: "6px" }} /> : <img src="/fefutin-logo-2026.png" alt="FEFUTIN" style={{ width: "84px", height: "84px", objectFit: "contain" }} />} {club?.club_name && <h2 style={{ margin: ".55rem 0 .2rem", color: "#fff", fontSize: "1.2rem" }}>{club.club_name}</h2>} {club?.locality && <p style={{ margin: 0, color: "#aaa", fontSize: ".8rem" }}>{club.locality}</p>}
          <div style={{ color: "#ff5555", fontSize: ".72rem", fontWeight: 900, letterSpacing: "2px", marginTop: ".5rem" }}>INVITACIÓN DE CLUB</div>
          <h1 style={{ margin: ".45rem 0", fontSize: "1.45rem" }}>Bienvenido a FEFUTIN</h1>
          <p style={{ margin: 0, color: "#cbd5e1", lineHeight: 1.5 }}>{hasSavedIdentity ? "Tu identidad ya está registrada. Podés ingresar al club con esta cuenta." : "Antes de ingresar, necesitamos identificarte para que cada cambio que realices quede registrado a tu nombre."}</p>
        </div>
        {!currentUser?.id ? (
          <p style={{ textAlign: "center", color: "#cbd5e1" }}>Para aceptar esta invitación, iniciá sesión con tu cuenta FEFUTIN. La invitación se mantiene abierta y, al ingresar, vas a poder completar tus datos.</p>
        ) : checking ? (
          <p style={{ textAlign: "center", color: "#cbd5e1" }}>Verificando invitación...</p>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "grid", gap: ".85rem" }}>
            {hasSavedIdentity ? (
              <div style={{ padding: ".85rem", borderRadius: "10px", background: "#171c27", border: "1px solid #475569", color: "#fff", textAlign: "center" }}>
                <div style={{ color: "#94a3b8", fontSize: ".72rem", fontWeight: 800, marginBottom: ".25rem" }}>IDENTIDAD YA REGISTRADA</div>
                <strong>{firstName} {lastName}</strong>
                <div style={{ color: "#cbd5e1", fontSize: ".78rem", marginTop: ".25rem" }}>No necesitás completar tus datos nuevamente.</div>
              </div>
            ) : (
              <>
                <label style={{ display: "grid", gap: ".45rem", color: "#e5e7eb", fontSize: ".85rem", fontWeight: 800 }}>
                  NOMBRE
                  <input value={firstName} onChange={(event) => setFirstName(event.target.value)} autoComplete="given-name" maxLength={80} style={{ ...fieldStyle, minHeight: "48px", display: "block" }} required />
                </label>
                <label style={{ display: "grid", gap: ".45rem", color: "#e5e7eb", fontSize: ".85rem", fontWeight: 800 }}>
                  APELLIDO
                  <input value={lastName} onChange={(event) => setLastName(event.target.value)} autoComplete="family-name" maxLength={80} style={{ ...fieldStyle, minHeight: "48px", display: "block" }} required />
                </label>
              </>
            )}
            {error && <p role="alert" style={{ margin: 0, padding: ".7rem", borderRadius: "8px", background: "#450a0a", color: "#fecaca", fontSize: ".82rem" }}>{error}</p>}
            <button type="submit" disabled={loading} style={{ border: "1px solid #ff0000", borderRadius: "9px", padding: ".9rem", background: "#ff0000", color: "#fff", fontWeight: 900, cursor: loading ? "wait" : "pointer" }}>
              {loading ? "Ingresando..." : hasSavedIdentity ? "ENTRAR AL CLUB" : "GUARDAR Y ENTRAR AL CLUB"}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

export default FefutinClubInviteGate;

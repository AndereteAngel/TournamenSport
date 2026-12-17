import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  console.warn("TournamenSport: configurá VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY para conectar tu proyecto Supabase independiente.");
}

export const supabase = SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
    })
  : null;

export function setFefutinOperatorSession(token) {
  const headers = supabase?.rest?.headers;
  if (!headers || typeof headers.set !== "function") return;
  if (token) headers.set("x-fefutin-operator-session", token);
  else if (typeof headers.delete === "function") headers.delete("x-fefutin-operator-session");
}

if (typeof window !== "undefined") {
  try { setFefutinOperatorSession(window.sessionStorage.getItem("fefutin_referente_session")); } catch {}
  supabase?.auth?.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      setFefutinOperatorSession(null);
      try {
        window.sessionStorage.removeItem("fefutin_referente_session");
        window.sessionStorage.removeItem("fefutin_referente_person");
      } catch {}
    }
  });
}

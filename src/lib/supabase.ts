import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && anon);

/**
 * Lien reçu par e-mail (invitation, mot de passe oublié), lu AVANT que Supabase ne nettoie l'adresse.
 * - nos modèles : #type=invite&token_hash=… (vérifié à la validation du formulaire)
 * - modèles par défaut de Supabase : #access_token=…&type=invite (session déjà ouverte)
 */
const PENDING = "mz.setpw";
const link = new URLSearchParams(window.location.hash.slice(1));
const linkType = link.get("type") ?? sessionStorage.getItem(PENDING);
export const authLink = {
  type: linkType === "invite" || linkType === "recovery" ? (linkType as "invite" | "recovery") : null,
  token: link.get("token_hash"),
  failed: link.has("error_description"),
};
if (authLink.type && link.has("access_token")) sessionStorage.setItem(PENDING, authLink.type);

// Lien ouvert dans un onglet où le site est déjà affiché : seule la fin de l'adresse change, le navigateur ne recharge rien.
window.addEventListener("hashchange", () => {
  if (new URLSearchParams(window.location.hash.slice(1)).has("token_hash")) window.location.reload();
});

export function clearAuthLink(): void {
  authLink.type = null;
  authLink.token = null;
  sessionStorage.removeItem(PENDING);
  if (link.has("type")) window.history.replaceState(null, "", window.location.pathname);
}

export const supabase = createClient(url ?? "https://invalid.supabase.co", anon ?? "invalid", {
  auth: { persistSession: true, autoRefreshToken: true },
});

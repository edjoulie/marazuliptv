import { useState } from "react";
import { authLink, supabase } from "../lib/supabase";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    authLink.failed ? "Ce lien a expiré ou a déjà servi. Saisis ton email puis clique sur « Mot de passe oublié ? »." : null,
  );
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message === "Invalid login credentials" ? "Email ou mot de passe incorrect" : error.message);
    setBusy(false);
  };

  const reset = async () => {
    if (!email) return setError("Saisis ton email d'abord");
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
    if (error) setError(error.message);
    else setResetSent(true);
  };

  return (
    <div className="login-bg">
      <form className="login-card" id="login" name="login" method="post" action="/" onSubmit={submit}>
        <h1 className="logo big">
          marazul<span>iptv</span>
        </h1>
        <h2>Connexion</h2>
        <label htmlFor="username">Email</label>
        <input id="username" name="username" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        <label htmlFor="password">Mot de passe</label>
        <input
          id="password"
          name="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
        {error && <p className="error">{error}</p>}
        {resetSent && <p className="ok">Email envoyé : ouvre le lien pour choisir un nouveau mot de passe.</p>}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Connexion…" : "Se connecter"}
        </button>
        <button type="button" className="link" onClick={reset}>
          Mot de passe oublié ?
        </button>
        <p className="hint">Les comptes sont créés par l'administrateur.</p>
      </form>
    </div>
  );
}

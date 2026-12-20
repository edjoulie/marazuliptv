import { useState } from "react";
import { supabase } from "../lib/supabase";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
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
      <form className="login-card" onSubmit={submit}>
        <h1 className="logo big">
          marazul<span>iptv</span>
        </h1>
        <h2>Connexion</h2>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        <input
          type="password"
          placeholder="Mot de passe"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
        {error && <p className="error">{error}</p>}
        {resetSent && <p className="ok">Email de réinitialisation envoyé.</p>}
        <button className="primary" disabled={busy}>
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

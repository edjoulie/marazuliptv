import { useState } from "react";
import Help from "./Help";
import { requestAccount } from "../lib/accounts";
import { authLink, supabase } from "../lib/supabase";

/** Demande de compte : l'administrateur l'accepte ou la refuse depuis « Mon compte ». */
function RequestAccount({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestAccount(email, name, website);
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="login-bg">
      <form className="login-card" id="request-account" name="request-account" method="post" action="/" onSubmit={submit}>
        <h1 className="logo big">
          marazul<span>iptv</span>
        </h1>
        <h2>Demander un compte</h2>
        {sent ? (
          <p className="ok">Demande envoyée. Si elle est acceptée, tu recevras un email à {email.trim()} pour choisir ton mot de passe. Pense à regarder dans les spams.</p>
        ) : (
          <>
            <p className="hint">Ce site est privé : l'administrateur doit accepter ta demande.</p>
            <label htmlFor="request-email">Email</label>
            <input id="request-email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} required />
            <label htmlFor="request-name">Prénom et nom (facultatif)</label>
            <input id="request-name" name="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} />
            <input className="trap" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" />
            {error && <p className="error">{error}</p>}
            <button type="submit" className="primary" disabled={busy}>{busy ? "Envoi…" : "Envoyer la demande"}</button>
          </>
        )}
        <button type="button" className="link" onClick={onBack}>Retour à la connexion</button>
      </form>
    </div>
  );
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    authLink.failed ? "Ce lien a expiré ou a déjà servi. Saisis ton email puis clique sur « Mot de passe oublié ? »." : null,
  );
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [helping, setHelping] = useState(false);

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

  if (helping)
    return (
      <div className="app">
        <header className="topbar">
          <h1 className="logo">marazul<span>iptv</span></h1>
          <div className="spacer" />
          <button className="ghost" onClick={() => setHelping(false)}>Retour</button>
        </header>
        <Help />
      </div>
    );
  if (requesting) return <RequestAccount onBack={() => setRequesting(false)} />;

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
        <button type="button" className="ghost" onClick={() => setRequesting(true)}>
          Demander un compte
        </button>
        <button type="button" className="link" onClick={() => setHelping(true)}>
          Besoin d'aide ?
        </button>
      </form>
    </div>
  );
}

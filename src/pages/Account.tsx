import { useState } from "react";
import Requests from "../components/Requests";
import type { AccountRequest } from "../lib/accounts";
import { authLink, clearAuthLink, supabase } from "../lib/supabase";

const MIN = 8;

const MESSAGES: Record<string, string> = {
  same_password: "Choisis un mot de passe différent de l'actuel.",
  weak_password: "Mot de passe trop simple : allonge-le ou mélange lettres, chiffres et symboles.",
  otp_expired: "Ce lien a expiré ou a déjà servi. Utilise « Mot de passe oublié ? » sur la page de connexion pour en recevoir un nouveau.",
  reauthentication_needed: "Par sécurité, déconnecte-toi puis reconnecte-toi avant de changer ton mot de passe.",
  over_request_rate_limit: "Trop de tentatives. Patiente quelques minutes.",
};
const message = (e: { code?: string; message: string }) => MESSAGES[e.code ?? ""] ?? e.message;

function PasswordForm({ label, email, onDone }: { label: string; email?: string; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < MIN) return setError(`Il faut au moins ${MIN} caractères.`);
    if (password !== again) return setError("Les deux mots de passe ne sont pas identiques.");
    setBusy(true);
    setError(null);
    try {
      // Le lien n'est consommé qu'ici : les antivirus qui ouvrent les liens des e-mails ne le grillent pas.
      if (authLink.token) {
        const { error } = await supabase.auth.verifyOtp({ type: authLink.type!, token_hash: authLink.token });
        if (error) return setError(message(error));
        authLink.token = null;
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return setError(message(error));
      setPassword("");
      setAgain("");
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const type = visible ? "text" : "password";
  return (
    <form className="pw-form" id="new-password-form" method="post" action="/" onSubmit={submit}>
      {/* Pour que les gestionnaires de mots de passe rattachent le nouveau mot de passe au bon compte. */}
      {email && <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />}
      <label htmlFor="new-password">Nouveau mot de passe</label>
      <input id="new-password" name="new-password" minLength={MIN} type={type} placeholder={`${MIN} caractères minimum`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
      <label htmlFor="confirm-password">Confirme le mot de passe</label>
      <input id="confirm-password" name="confirm-password" minLength={MIN} type={type} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
      <label className="pw-show">
        <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Afficher
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? "Enregistrement…" : label}</button>
    </form>
  );
}

/** Arrivée depuis un e-mail d'invitation ou de réinitialisation. */
export function SetPassword({ email, onDone }: { email?: string; onDone: () => void }) {
  const invite = authLink.type === "invite";
  const leave = () => {
    clearAuthLink();
    onDone();
  };
  return (
    <div className="login-bg">
      <div className="login-card">
        <h1 className="logo big">
          marazul<span>iptv</span>
        </h1>
        <h2>{invite ? "Bienvenue !" : "Nouveau mot de passe"}</h2>
        {invite && (
          <>
            <p className="welcome">Un compte vient d'être créé pour toi sur ce site privé pour regarder des films, des séries et la télé. Tu pourras :</p>
            <ul className="welcome">
              <li>ajouter ton abonnement TV, avec les identifiants que tu as reçus</li>
              <li>regarder films, séries et chaînes TV dans ton navigateur, sans rien installer</li>
              <li>choisir la langue audio et les sous-titres</li>
              <li>reprendre ta lecture sur un autre appareil</li>
            </ul>
            <p className="hint">Commence par choisir ton mot de passe.</p>
          </>
        )}
        <PasswordForm label={invite ? "Activer mon compte" : "Enregistrer"} email={email} onDone={leave} />
        <button className="link" onClick={leave}>{authLink.token ? "Aller à la connexion" : "Plus tard"}</button>
      </div>
    </div>
  );
}

interface AccountProps {
  email?: string;
  /** null si l'utilisateur n'est pas administrateur. */
  requests: AccountRequest[] | null;
  onRequestsChanged: () => Promise<void>;
}

export default function Account({ email, requests, onRequestsChanged }: AccountProps) {
  const [saved, setSaved] = useState(false);
  return (
    <main className="page">
      <h2>Mon compte</h2>
      {email && <p className="hint">Connecté avec {email}</p>}
      {requests && <Requests requests={requests} onChanged={onRequestsChanged} />}
      <div className="pl-form">
        <h3>Changer mon mot de passe</h3>
        {saved && <p className="ok">Mot de passe modifié.</p>}
        <PasswordForm label="Changer le mot de passe" email={email} onDone={() => setSaved(true)} />
      </div>
      <div>
        <button className="ghost" onClick={() => supabase.auth.signOut({ scope: "local" }) /* cet appareil seulement */}>Déconnexion</button>
      </div>
    </main>
  );
}

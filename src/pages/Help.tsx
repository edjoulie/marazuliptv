import { useState } from "react";
import { sendMessage } from "../lib/accounts";
import { sendDiag } from "../lib/diag";

type Tab = "faq" | "support" | "idea";
const TABS: [Tab, string][] = [
  ["faq", "Questions fréquentes"],
  ["support", "Un problème ?"],
  ["idea", "Boîte à idées"],
];

const FAQ: [string, [string, string][]][] = [
  [
    "Mon compte",
    [
      ["J'ai oublié mon mot de passe", "Sur la page de connexion, saisis ton email puis touche « Mot de passe oublié ? ». Si rien n'arrive, vérifie que l'adresse est exactement celle de ton compte (.com ou .fr, par exemple), puis regarde dans les spams. Par sécurité, le site ne dit pas si l'adresse est inconnue."],
      ["Mon lien d'activation ne marche plus", "Il ne sert qu'une fois et finit par expirer. Touche « Mot de passe oublié ? » pour en recevoir un autre. Si tu n'as jamais activé ton compte, touche « Demander un compte » avec la même adresse."],
      ["Qui voit ce que je regarde ?", "Les autres utilisateurs ne voient rien. Ton mot de passe du site est chiffré, personne ne peut le lire. Ton abonnement, ton historique et tes avis sont enregistrés avec ton compte ; Edouard, qui gère le site, y a techniquement accès."],
    ],
  ],
  [
    "Mon abonnement",
    [
      ["Comment ajouter mon abonnement TV ?", "Ouvre « Mes abonnements » puis « + Ajouter un abonnement ». Si ton fournisseur t'a donné une adresse, un nom d'utilisateur et un mot de passe, choisis « J'ai des identifiants ». S'il t'a donné une seule adresse web, choisis « J'ai un lien »."],
      ["Il y a plein de films étrangers qui ne m'intéressent pas", "Touche « Sources » en haut de la page, décoche les pays dont tu ne veux pas, puis « Enregistrer ». Ils disparaissent de l'accueil, de la recherche et des idées. « Seulement » garde un seul pays."],
      ["Je ne trouve pas un film", "Le site montre uniquement ce que contient ton abonnement, il n'ajoute rien. Essaie aussi le titre original, et vérifie dans « Sources » que tu n'as pas masqué trop de choses."],
    ],
  ],
  [
    "Regarder",
    [
      ["Un film ne se lance pas", "Recharge la page, puis essaie un autre titre. Si l'autre marche, c'est ce fichier qui a un souci chez ton fournisseur. Si rien ne marche, vérifie que ton abonnement n'est pas déjà utilisé sur un autre appareil : beaucoup n'en autorisent qu'un à la fois. Sinon, écris-nous dans « Un problème ? »."],
      ["Sur quels appareils ça marche ?", "Dans un navigateur à jour, sur ordinateur, tablette ou téléphone. Il n'y a rien à installer."],
      ["Et sur ma télé ?", "Le site ne remplace pas une application pour télé. Pour regarder un film sur une télé, il faut y partager l'écran de ton appareil."],
      ["Comment changer la langue ou les sous-titres ?", "Pendant la lecture, touche « Audio & sous-titres ». Ton choix est gardé pour les prochaines vidéos. Le bouton « Aa » règle la taille et le décalage des sous-titres. S'il n'y a pas de bouton, le fichier n'a qu'une langue et pas de sous-titres."],
      ["Comment reprendre un film commencé ?", "Il est en haut de l'accueil, dans « Reprendre », sur tous tes appareils."],
    ],
  ],
  [
    "Trouver quoi regarder",
    [
      ["Je n'ai pas d'idée de film", "Ouvre « Que regarder ? » : choisis une ambiance, un genre, ou un titre que tu as aimé, et le site te propose des films ou des séries de ton abonnement."],
      ["Les idées ne me plaisent pas", "Donne quelques avis avec « Donner mes goûts en 1 minute », ou 👍 et 👎 sur les fiches. Si c'est toujours décevant, touche « Pas convaincu ? » sous les résultats et dis pourquoi."],
    ],
  ],
];

/** Pas de « ? » ni de guillemet seul en début de ligne. */
const tidy = (s: string) => s.replace(/ (?=[?!:;»])/g, "\u00a0").replace(/« /g, "«\u00a0");

/** Formulaire commun au support et à la boîte à idées. `email` absent : visiteur non connecté. */
function Contact({ kind, email }: { kind: "support" | "idea"; email?: string }) {
  const [address, setAddress] = useState("");
  const [text, setText] = useState("");
  const [website, setWebsite] = useState("");
  const [journal, setJournal] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await sendMessage({ kind, text, email: email ?? address, website });
      if (kind === "support" && email && journal) await sendDiag("support").catch(() => false);
      setSent(true);
      setText("");
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  if (sent)
    return (
      <div className="pl-form">
        <p className="ok">{kind === "idea" ? "Merci pour ton idée ! Elle est bien partie." : "Message envoyé."} Si besoin, la réponse arrivera à {email ?? address.trim()}.</p>
        <button className="ghost" onClick={() => setSent(false)}>Écrire un autre message</button>
      </div>
    );
  return (
    <form className="pl-form" onSubmit={submit}>
      <p className="hint">
        {kind === "idea"
          ? "Une fonction qui manque, quelque chose à simplifier ? Toutes les idées sont lues."
          : "Dis ce que tu faisais et ce qui s'est passé. Pour un film, donne son titre et l'heure."}
      </p>
      {!email && (
        <>
          <label htmlFor="help-email">Ton email, pour te répondre</label>
          <input id="help-email" type="email" autoComplete="email" maxLength={254} value={address} onChange={(e) => setAddress(e.target.value)} required />
          <input className="trap" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" />
        </>
      )}
      <label htmlFor="help-text">{kind === "idea" ? "Ton idée" : "Ton message"}</label>
      <textarea id="help-text" rows={6} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} required />
      <p className="hint">N'écris jamais de mot de passe ici.</p>
      {kind === "support" && email && (
        <label className="pw-show">
          <input type="checkbox" checked={journal} onChange={(e) => setJournal(e.target.checked)} /> Joindre le journal technique (dernières lectures et erreurs, sans mot de passe)
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy || !text.trim()}>{busy ? "Envoi…" : "Envoyer"}</button>
    </form>
  );
}

/** Aide : questions fréquentes, support, boîte à idées. Accessible aussi sans être connecté. */
export default function Help({ email }: { email?: string }) {
  const [tab, setTab] = useState<Tab>("faq");
  return (
    <div className="page help">
      <h2>Aide</h2>
      <div className="seg">
        {TABS.map(([id, label]) => (
          <button type="button" key={id} className={tab === id ? "on" : ""} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === "faq" ? (
        <>
          {FAQ.map(([title, list]) => (
            <section key={title}>
              <h3>{title}</h3>
              {list.map(([q, a]) => (
                <details key={q}>
                  <summary>{tidy(q)}</summary>
                  <p>{tidy(a)}</p>
                </details>
              ))}
            </section>
          ))}
          <p className="hint">
            Pas de réponse ici ? <button type="button" className="link" onClick={() => setTab("support")}>Écris-nous</button>
          </p>
        </>
      ) : (
        <Contact key={tab} kind={tab} email={email} />
      )}
    </div>
  );
}

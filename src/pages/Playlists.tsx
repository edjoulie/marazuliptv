import { useState } from "react";
import type { Playlist, PlaylistKind } from "../lib/types";
import { deletePlaylist, savePlaylist } from "../lib/store";
import { checkAccount, normalizeServer } from "../lib/xtream";

interface Props {
  playlists: Playlist[];
  onChanged: () => Promise<void>;
  onOpen: (id: string) => void;
  /** Ouvre l'abonnement sur le choix des sources affichées. */
  onSources: (id: string) => void;
}

const empty: Partial<Playlist> = { kind: "xtream", name: "", server: "", username: "", password: "", m3u_url: "" };

export default function Playlists({ playlists, onChanged, onOpen, onSources }: Props) {
  const [form, setForm] = useState<Partial<Playlist> | null>(playlists.length ? null : { ...empty });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof Playlist, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const test = async () => {
    if (!form) return;
    setMsg(null);
    setBusy(true);
    try {
      const r = await checkAccount({ ...(form as Playlist), server: normalizeServer(form.server ?? "") });
      setMsg({ ok: true, text: `Connexion OK${r.status ? ` · statut ${r.status}` : ""}${r.exp ? ` · expire le ${r.exp}` : ""}` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    try {
      await savePlaylist({ ...form, server: form.kind === "xtream" ? normalizeServer(form.server ?? "") : null });
      setForm(null);
      setMsg(null);
      await onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };

  const remove = async (p: Playlist) => {
    if (!confirm(`Supprimer l'abonnement « ${p.name} » ?`)) return;
    await deletePlaylist(p.id);
    await onChanged();
  };

  return (
    <main className="page">
      <h2>Mes abonnements</h2>
      {!playlists.length && <p className="hint">Ajoute ton abonnement TV pour commencer. Les informations à saisir sont celles que ton fournisseur t'a envoyées.</p>}
      <div className="pl-list">
        {playlists.map((p) => (
          <div key={p.id} className="pl-card">
            <div>
              <strong>{p.name}</strong>
              <small>{p.kind === "xtream" ? p.server : "Ajouté avec un lien"}</small>
            </div>
            <div className="row-actions">
              <button className="primary" onClick={() => onOpen(p.id)}>Ouvrir</button>
              <button className="ghost" onClick={() => onSources(p.id)}>Choisir ce qui s'affiche</button>
              <button className="ghost" onClick={() => setForm({ ...p })}>Modifier</button>
              <button className="ghost danger" onClick={() => remove(p)}>Supprimer</button>
            </div>
          </div>
        ))}
      </div>

      {!form && (
        <button className="primary" onClick={() => setForm({ ...empty })}>
          + Ajouter un abonnement
        </button>
      )}

      {form && (
        <form className="pl-form" onSubmit={save}>
          <h3>{form.id ? "Modifier" : "Nouvel abonnement"}</h3>
          <div className="seg">
            {(["xtream", "m3u"] as PlaylistKind[]).map((k) => (
              <button type="button" key={k} className={form.kind === k ? "on" : ""} onClick={() => set("kind", k)}>
                {k === "xtream" ? "J'ai des identifiants" : "J'ai un lien"}
              </button>
            ))}
          </div>
          <label htmlFor="sub-name">Donne-lui un nom</label>
          <input id="sub-name" placeholder="Exemple : Maison" value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} required />
          {form.kind === "xtream" ? (
            <>
              <label htmlFor="sub-server">Adresse du serveur</label>
              <input id="sub-server" placeholder="http://exemple.com:8080" value={form.server ?? ""} onChange={(e) => set("server", e.target.value)} required />
              <label htmlFor="sub-user">Nom d'utilisateur</label>
              <input id="sub-user" value={form.username ?? ""} onChange={(e) => set("username", e.target.value)} required autoComplete="off" />
              <label htmlFor="sub-pass">Mot de passe</label>
              <input id="sub-pass" type="password" value={form.password ?? ""} onChange={(e) => set("password", e.target.value)} required autoComplete="new-password" />
            </>
          ) : (
            <>
              <label htmlFor="sub-link">Lien reçu de ton fournisseur</label>
              <input id="sub-link" placeholder="http://…" value={form.m3u_url ?? ""} onChange={(e) => set("m3u_url", e.target.value)} required />
            </>
          )}
          {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
          <div className="row-actions">
            {form.kind === "xtream" && (
              <button type="button" className="ghost" onClick={test} disabled={busy}>
                Tester la connexion
              </button>
            )}
            <button className="primary" disabled={busy}>Enregistrer</button>
            <button type="button" className="ghost" onClick={() => setForm(null)}>Annuler</button>
          </div>
        </form>
      )}
    </main>
  );
}

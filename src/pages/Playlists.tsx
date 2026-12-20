import { useState } from "react";
import type { Playlist, PlaylistKind } from "../lib/types";
import { deletePlaylist, savePlaylist } from "../lib/store";
import { checkAccount, normalizeServer } from "../lib/xtream";

interface Props {
  playlists: Playlist[];
  onChanged: () => Promise<void>;
  onOpen: (id: string) => void;
}

const empty: Partial<Playlist> = { kind: "xtream", name: "", server: "", username: "", password: "", m3u_url: "" };

export default function Playlists({ playlists, onChanged, onOpen }: Props) {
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
    if (!confirm(`Supprimer la playlist « ${p.name} » ?`)) return;
    await deletePlaylist(p.id);
    await onChanged();
  };

  return (
    <main className="page">
      <h2>Mes playlists</h2>
      <div className="pl-list">
        {playlists.map((p) => (
          <div key={p.id} className="pl-card">
            <div>
              <strong>{p.name}</strong>
              <small>{p.kind === "xtream" ? `Xtream · ${p.server}` : "M3U"}</small>
            </div>
            <div className="row-actions">
              <button className="primary" onClick={() => onOpen(p.id)}>Ouvrir</button>
              <button className="ghost" onClick={() => setForm({ ...p })}>Modifier</button>
              <button className="ghost danger" onClick={() => remove(p)}>Supprimer</button>
            </div>
          </div>
        ))}
      </div>

      {!form && (
        <button className="primary" onClick={() => setForm({ ...empty })}>
          + Ajouter une playlist
        </button>
      )}

      {form && (
        <form className="pl-form" onSubmit={save}>
          <h3>{form.id ? "Modifier" : "Nouvelle playlist"}</h3>
          <div className="seg">
            {(["xtream", "m3u"] as PlaylistKind[]).map((k) => (
              <button type="button" key={k} className={form.kind === k ? "on" : ""} onClick={() => set("kind", k)}>
                {k === "xtream" ? "Xtream Codes" : "Lien M3U"}
              </button>
            ))}
          </div>
          <input placeholder="Nom (ex : Maison)" value={form.name ?? ""} onChange={(e) => set("name", e.target.value)} required />
          {form.kind === "xtream" ? (
            <>
              <input placeholder="Serveur (http://exemple.com:8080)" value={form.server ?? ""} onChange={(e) => set("server", e.target.value)} required />
              <input placeholder="Nom d'utilisateur" value={form.username ?? ""} onChange={(e) => set("username", e.target.value)} required autoComplete="off" />
              <input type="password" placeholder="Mot de passe" value={form.password ?? ""} onChange={(e) => set("password", e.target.value)} required autoComplete="new-password" />
            </>
          ) : (
            <input placeholder="URL de la playlist M3U" value={form.m3u_url ?? ""} onChange={(e) => set("m3u_url", e.target.value)} required />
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

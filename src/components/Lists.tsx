import { useState, useSyncExternalStore } from "react";
import type { Item } from "../lib/types";
import { createList, deleteList, getLists, moveList, renameList, setInList, subscribe } from "../lib/library";

let v = 0;
subscribe(() => {
  v++;
});
const useLibrary = () => useSyncExternalStore(subscribe, () => v, () => v);

/** Ajouter / retirer un titre de ses listes, et en créer une nouvelle au passage. */
export function ListPicker({ playlistId, item, onClose }: { playlistId: string; item: Item; onClose: () => void }) {
  useLibrary();
  const lists = getLists(playlistId);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const l = await createList(playlistId, name);
    setBusy(false);
    if (l) {
      setInList(playlistId, l.id, item, true);
      setName("");
    }
  };

  return (
    <div className="modal center top" onClick={onClose}>
      <div className="tracks-card goto-card list-picker" onClick={(e) => e.stopPropagation()}>
        <h4>Ajouter « {item.name} » à…</h4>
        {lists.length === 0 && <p className="hint">Tu n'as pas encore de liste : crée la première ci-dessous.</p>}
        <ul className="cat-list">
          {lists.map((l) => {
            const on = l.items.some((i) => i.key === item.key);
            return (
              <li key={l.id}>
                <label>
                  <input type="checkbox" checked={on} onChange={() => setInList(playlistId, l.id, item, !on)} />
                  <span>{l.name}</span>
                  <small>{l.items.length}</small>
                </label>
              </li>
            );
          })}
        </ul>
        <form
          className="cat-tools"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input placeholder="Nouvelle liste (ex. Enfants)" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button className="ghost small" type="submit" disabled={!name.trim() || busy}>
            Créer
          </button>
        </form>
        <div className="tracks-actions static">
          <button className="primary" onClick={onClose}>OK</button>
        </div>
      </div>
    </div>
  );
}

/** Renommer, réordonner, supprimer ou créer des listes. */
export function ListManager({ playlistId, onClose }: { playlistId: string; onClose: () => void }) {
  useLibrary();
  const lists = getLists(playlistId);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  return (
    <div className="modal center" onClick={onClose}>
      <div className="tracks-card goto-card list-picker" onClick={(e) => e.stopPropagation()}>
        <h4>Mes listes</h4>
        <p className="hint">Chaque liste apparaît en rangée sur l'accueil, dans cet ordre. Ajoute des titres depuis leur fiche (« + Listes »).</p>
        <ul className="cat-list">
          {lists.map((l, i) => (
            <li key={l.id}>
              {editing?.id === l.id ? (
                <form
                  className="rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    renameList(playlistId, l.id, editing.name);
                    setEditing(null);
                  }}
                >
                  <input autoFocus value={editing.name} maxLength={40} onChange={(e) => setEditing({ id: l.id, name: e.target.value })} />
                  <button className="icon on" type="submit" aria-label="Valider le nom">✓</button>
                </form>
              ) : (
                <label onClick={() => setEditing({ id: l.id, name: l.name })} title="Renommer">
                  <span>{l.name}</span>
                  <small>{l.items.length}</small>
                </label>
              )}
              <button className="icon" onClick={() => moveList(playlistId, l.id, -1)} disabled={i === 0} aria-label="Monter">↑</button>
              <button className="icon" onClick={() => moveList(playlistId, l.id, 1)} disabled={i === lists.length - 1} aria-label="Descendre">↓</button>
              <button className="icon" onClick={() => setEditing({ id: l.id, name: l.name })} aria-label="Renommer">✎</button>
              <button
                className="icon"
                aria-label="Supprimer la liste"
                onClick={() => window.confirm(`Supprimer la liste « ${l.name} » (${l.items.length} titres) ?`) && deleteList(playlistId, l.id)}
              >
                🗑
              </button>
            </li>
          ))}
        </ul>
        <form
          className="cat-tools"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void createList(playlistId, name).then(() => setName(""));
          }}
        >
          <input placeholder="Nouvelle liste (ex. Enfants, Pour moi…)" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button className="ghost small" type="submit" disabled={!name.trim()}>
            Créer
          </button>
        </form>
        <div className="tracks-actions static">
          <button className="primary" onClick={onClose}>Fermer</button>
        </div>
      </div>
    </div>
  );
}

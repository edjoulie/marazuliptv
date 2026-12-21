import { useMemo, useState } from "react";
import type { Category, Item, Section } from "../lib/types";
import type { PlaylistPrefs } from "../lib/library";

interface Props {
  categories: Category[];
  items: Item[];
  prefs: PlaylistPrefs;
  initialSection: Section;
  onSave: (p: PlaylistPrefs) => void;
  onClose: () => void;
}

const LABEL: Record<Section, string> = { movie: "Films", series: "Séries", live: "TV en direct" };

/** Masquer des catégories et épingler ses préférées en tête (synchronisé entre appareils). */
export default function Categories({ categories, items, prefs, initialSection, onSave, onClose }: Props) {
  const [section, setSection] = useState<Section>(initialSection);
  const [hidden, setHidden] = useState(() => new Set(prefs.hidden));
  const [pinned, setPinned] = useState<string[]>(prefs.pinned);
  const [filter, setFilter] = useState("");

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.categoryId, (m.get(i.categoryId) ?? 0) + 1);
    return m;
  }, [items]);

  const list = categories
    .filter((c) => c.section === section && counts.has(c.id) && (!filter || c.name.toLowerCase().includes(filter.toLowerCase())))
    .sort((a, b) => {
      const pa = pinned.indexOf(a.id);
      const pb = pinned.indexOf(b.id);
      return (pa < 0 ? 1e6 : pa) - (pb < 0 ? 1e6 : pb);
    });

  const toggleHidden = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const togglePin = (id: string) => setPinned((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const move = (id: string, d: number) =>
    setPinned((p) => {
      const i = p.indexOf(id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= p.length) return p;
      const n = [...p];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  const sectionIds = categories.filter((c) => c.section === section).map((c) => c.id);
  const setAll = (visible: boolean) =>
    setHidden((h) => {
      const n = new Set(h);
      for (const id of sectionIds) visible ? n.delete(id) : n.add(id);
      return n;
    });

  const save = () => {
    onSave({ hidden: [...hidden], pinned });
    onClose();
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card cat-manager" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <div className="modal-body">
          <h2>Catégories</h2>
          <p className="hint">Décoche pour masquer une catégorie (elle disparaît aussi de la recherche). 📌 pour l'afficher en tête, dans l'ordre choisi.</p>
          <div className="seasons">
            {(["movie", "series", "live"] as Section[]).map((s) => (
              <button key={s} className={s === section ? "on" : ""} onClick={() => setSection(s)}>
                {LABEL[s]}
              </button>
            ))}
          </div>
          <div className="cat-tools">
            <input type="search" placeholder="Filtrer…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <button className="ghost small" onClick={() => setAll(true)}>Tout afficher</button>
            <button className="ghost small" onClick={() => setAll(false)}>Tout masquer</button>
          </div>
          <ul className="cat-list">
            {list.map((c) => {
              const pin = pinned.indexOf(c.id);
              return (
                <li key={c.id} className={hidden.has(c.id) ? "off" : ""}>
                  <label>
                    <input type="checkbox" checked={!hidden.has(c.id)} onChange={() => toggleHidden(c.id)} />
                    <span>{c.name}</span>
                    <small>{counts.get(c.id)}</small>
                  </label>
                  {pin >= 0 && (
                    <>
                      <button className="icon" onClick={() => move(c.id, -1)} aria-label="Monter" disabled={pin === 0}>↑</button>
                      <button className="icon" onClick={() => move(c.id, 1)} aria-label="Descendre" disabled={pin === pinned.length - 1}>↓</button>
                    </>
                  )}
                  <button className={`icon ${pin >= 0 ? "on" : ""}`} onClick={() => togglePin(c.id)} aria-pressed={pin >= 0} title="Épingler en tête">
                    📌
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="tracks-actions static">
            <button className="ghost" onClick={onClose}>Annuler</button>
            <button className="primary" onClick={save}>Enregistrer</button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useMemo, useState } from "react";
import type { Catalog, Category, Section } from "../lib/types";
import type { PlaylistPrefs } from "../lib/library";
import { categorySources, OTHER, SECTIONS, setSource, sourceKey, sourceLabel, toggleCategory } from "../lib/sources";

interface Props {
  catalog: Catalog;
  prefs: PlaylistPrefs;
  initialSection: Section;
  onSave: (p: PlaylistPrefs) => void;
  onClose: () => void;
}

const LABEL: Record<Section, string> = { movie: "Films", series: "Séries", live: "TV en direct" };
const count = (n: number) => n.toLocaleString("fr-FR");

/** Choisir ce qui s'affiche : par source (pays, langue), puis catégorie par catégorie. Synchronisé entre appareils. */
export default function Categories({ catalog, prefs, initialSection, onSave, onClose }: Props) {
  const { categories, items } = catalog;
  const [section, setSection] = useState<Section>(initialSection);
  const [hidden, setHidden] = useState(() => new Set(prefs.hidden));
  const [pinned, setPinned] = useState<string[]>(prefs.pinned);
  const [filter, setFilter] = useState("");
  const [everywhere, setEverywhere] = useState(true);
  const [open, setOpen] = useState<Set<string>>(new Set());

  const src = useMemo(() => categorySources(catalog), [catalog]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.categoryId, (m.get(i.categoryId) ?? 0) + 1);
    return m;
  }, [items]);

  const isOff = (c: Category) => hidden.has(c.id) || hidden.has(sourceKey(c.section, src.get(c.id)!));
  const size = (l: Category[]) => l.reduce((n, c) => n + (counts.get(c.id) ?? 0), 0);
  const here = categories.filter((c) => c.section === section && counts.has(c.id));

  /** Sources de la rubrique, de la plus fournie à la moins fournie ; les inclassables à la fin. */
  const groups = useMemo(() => {
    const m = new Map<string, Category[]>();
    for (const c of categories) {
      if (c.section !== section || !counts.has(c.id)) continue;
      const s = src.get(c.id)!;
      const l = m.get(s);
      if (l) l.push(c);
      else m.set(s, [c]);
    }
    return [...m].sort((a, b) => Number(a[0] === OTHER) - Number(b[0] === OTHER) || size(b[1]) - size(a[1]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, counts, section, src]);

  const words = filter.trim().toLowerCase();
  const matches = (c: Category) => !words || c.name.toLowerCase().includes(words) || sourceLabel(src.get(c.id)!).toLowerCase().includes(words);
  const targets = everywhere ? SECTIONS : [section];

  const showSource = (s: string, visible: boolean) => setHidden((h) => setSource(h, categories, src, s, targets, visible));
  const only = (s: string) =>
    setHidden((h) => {
      const all = new Set(categories.filter((c) => targets.includes(c.section)).map((c) => src.get(c.id)!));
      let n = h;
      for (const x of all) n = setSource(n, categories, src, x, targets, x === s);
      return n;
    });
  const showAll = () =>
    setHidden((h) => {
      let n = h;
      for (const [s] of groups) n = setSource(n, categories, src, s, [section], true);
      return n;
    });

  const togglePin = (id: string) => setPinned((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  /** Échange avec la catégorie épinglée voisine de la même rubrique. */
  const move = (id: string, d: number) =>
    setPinned((p) => {
      const ids = p.filter((x) => here.some((c) => c.id === x));
      const other = ids[ids.indexOf(id) + d];
      if (!other) return p;
      return p.map((x) => (x === id ? other : x === other ? id : x));
    });
  const pins = pinned.map((id) => here.find((c) => c.id === id)).filter((c): c is Category => !!c);

  const save = () => {
    onSave({ hidden: [...hidden], pinned });
    onClose();
  };

  const line = (c: Category, pin = -1) => (
    <li key={c.id} className={isOff(c) ? "off" : ""}>
      <label>
        <input type="checkbox" checked={!isOff(c)} onChange={() => setHidden((h) => toggleCategory(h, categories, src, c))} />
        <span>{c.name}</span>
        <small>{count(counts.get(c.id) ?? 0)}</small>
      </label>
      {pin >= 0 && (
        <>
          <button className="icon" onClick={() => move(c.id, -1)} aria-label="Monter" disabled={pin === 0}>↑</button>
          <button className="icon" onClick={() => move(c.id, 1)} aria-label="Descendre" disabled={pin === pins.length - 1}>↓</button>
        </>
      )}
      <button className={`icon ${pinned.includes(c.id) ? "on" : ""}`} onClick={() => togglePin(c.id)} aria-pressed={pinned.includes(c.id)} title="Épingler en tête">
        📌
      </button>
    </li>
  );

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card cat-manager" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <div className="modal-body">
          <h2>Choisir ce qui s'affiche</h2>
          <p className="hint">Décoche une source pour la masquer partout : accueil, recherche et « Que regarder ? ». Touche son nom pour voir ses catégories.</p>
          <div className="seasons">
            {SECTIONS.map((s) => (
              <button key={s} className={s === section ? "on" : ""} onClick={() => setSection(s)}>
                {LABEL[s]}
              </button>
            ))}
          </div>
          <div className="cat-tools">
            <input type="search" placeholder="Filtrer…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <button className="ghost small" onClick={showAll}>Tout afficher</button>
          </div>
          <label className="pw-show">
            <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} /> Une source décochée l'est pour les films, les séries et la TV
          </label>
          <div className="src-list">
            {pins.length > 0 && !words && (
              <section>
                <h3>📌 En tête de l'accueil</h3>
                <ul className="cat-list">{pins.map((c, i) => line(c, i))}</ul>
              </section>
            )}
            {groups.map(([s, list]) => {
              const found = list.filter(matches);
              if (!found.length) return null;
              const shown = list.filter((c) => !isOff(c));
              const expanded = open.has(s) || !!words;
              return (
                <section key={s}>
                  <div className={`src-head ${shown.length ? "" : "off"}`}>
                    <input
                      type="checkbox"
                      aria-label={sourceLabel(s)}
                      checked={shown.length === list.length}
                      ref={(el) => {
                        if (el) el.indeterminate = shown.length > 0 && shown.length < list.length;
                      }}
                      onChange={() => showSource(s, !shown.length)}
                    />
                    <button
                      className="src-name"
                      aria-expanded={expanded}
                      onClick={() => setOpen((o) => new Set(o.has(s) ? [...o].filter((x) => x !== s) : [...o, s]))}
                    >
                      <strong>{expanded ? "▾" : "▸"} {sourceLabel(s)}</strong>
                      <small>
                        {count(size(list))} titre{size(list) > 1 ? "s" : ""} · {shown.length < list.length && shown.length > 0 ? `${shown.length}/` : ""}{list.length} catégorie{list.length > 1 ? "s" : ""}
                      </small>
                    </button>
                    <button className="ghost small" onClick={() => only(s)}>Seulement</button>
                  </div>
                  {expanded && <ul className="cat-list">{found.map((c) => line(c))}</ul>}
                </section>
              );
            })}
          </div>
          <div className="tracks-actions static">
            <button className="ghost" onClick={onClose}>Annuler</button>
            <button className="primary" onClick={save}>Enregistrer</button>
          </div>
        </div>
      </div>
    </div>
  );
}

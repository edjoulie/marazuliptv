import { useEffect, useMemo, useState } from "react";
import type { Catalog, Item } from "../lib/types";
import { findInCatalog } from "../lib/titles";
import { tmdbImage, tmdbPerson, type TmdbActor, type TmdbPerson, type TmdbTitle } from "../lib/tmdb";
import Card from "./Card";

const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("");

function Face({ name, photo }: { name: string; photo: string | null }) {
  return <span className="face">{photo ? <img src={tmdbImage(photo)} alt="" loading="lazy" referrerPolicy="no-referrer" /> : initials(name)}</span>;
}

/** Bandeau des acteurs dans une fiche. */
export function CastStrip({ cast, onPerson }: { cast: TmdbActor[]; onPerson: (id: number) => void }) {
  return (
    <section>
      <h3>Acteurs</h3>
      <div className="strip">
        {cast.map((a) => (
          <button key={a.id} className="actor" onClick={() => onPerson(a.id)} title={`Voir les films avec ${a.name}`}>
            <Face name={a.name} photo={a.photo} />
            <strong>{a.name}</strong>
            {a.role && <small>{a.role}</small>}
          </button>
        ))}
      </div>
    </section>
  );
}

export const TmdbCredit = () => <p className="hint tmdb">Données et photos : TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>;

/** Associe des titres TMDB au catalogue, sans doublon. */
export function matchTitles(catalog: Catalog, titles: TmdbTitle[], hidden: Set<string>, lang?: string) {
  const seen = new Set<string>();
  const found: Item[] = [];
  const missing: TmdbTitle[] = [];
  for (const t of titles) {
    const it = findInCatalog(catalog, t, hidden, lang);
    // Présent mais masqué par l'utilisateur : ni proposé, ni annoncé comme absent.
    if (!it) findInCatalog(catalog, t, new Set()) || missing.push(t);
    else if (!seen.has(it.key)) {
      seen.add(it.key);
      found.push(it.image || !t.poster ? it : { ...it, image: tmdbImage(t.poster, "w342") });
    }
  }
  return { found, missing };
}

interface PersonProps {
  id: number;
  catalog: Catalog;
  hidden: string[];
  lang?: string;
  onItem: (it: Item) => void;
  onBack: () => void;
  onClose: () => void;
}

/** Fiche d'un acteur : ses films et séries, ceux du catalogue d'abord. */
export default function Person({ id, catalog, hidden, lang, onItem, onBack, onClose }: PersonProps) {
  const [person, setPerson] = useState<TmdbPerson | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    tmdbPerson(id).then((p) => (p ? setPerson(p) : setError(true)), () => setError(true));
  }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const { found, missing } = useMemo(
    () => (person ? matchTitles(catalog, person.credits, new Set(hidden), lang) : { found: [], missing: [] }),
    [person, catalog, hidden, lang],
  );
  const date = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <div className="modal-body person">
          <div>
            <button className="ghost small" onClick={onBack}>‹ Retour</button>
          </div>
          {error && <p className="error">Impossible de charger cette fiche pour le moment.</p>}
          {!person && !error && <p>Chargement…</p>}
          {person && (
            <>
              <div className="person-head">
                <Face name={person.name} photo={person.photo} />
                <div>
                  <h2>{person.name}</h2>
                  {person.born && (
                    <p className="meta">
                      {date(person.born)}
                      {person.died && ` - ${date(person.died)}`}
                      {person.place && ` · ${person.place}`}
                    </p>
                  )}
                </div>
              </div>
              {person.bio && <p className="bio">{person.bio}</p>}
              <h3>Dans ton catalogue <small>{found.length}</small></h3>
              {found.length ? (
                <div className="cat-grid">
                  {found.map((it) => (
                    <Card key={it.key} item={it} onOpen={onItem} />
                  ))}
                </div>
              ) : (
                <p className="hint">Aucun autre titre trouvé dans ton abonnement.</p>
              )}
              {missing.length > 0 && (
                <details>
                  <summary>Reste de la filmographie ({missing.length})</summary>
                  <ul className="missing">
                    {missing.map((t) => (
                      <li key={`${t.type}${t.id}`}>
                        {t.title} <small>{[t.year, t.type === "tv" && "série"].filter(Boolean).join(" · ")}</small>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <TmdbCredit />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

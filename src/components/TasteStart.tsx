import { useEffect, useState } from "react";
import type { Catalog, Item } from "../lib/types";
import { getRating, rate } from "../lib/library";
import { findInCatalog } from "../lib/titles";
import { tmdbIdeas, tmdbImage, type TmdbTitle } from "../lib/tmdb";

const GOAL = 10;
/** Des genres variés, pour cerner les goûts en peu de titres. */
const GENRES = { movie: [35, 53, 18, 28, 10749, 878], tv: [35, 80, 18, 10759, 10765, 9648] };

interface Props {
  type: "movie" | "tv";
  catalog: Catalog;
  hidden: string[];
  onClose: () => void;
  /** Avis donnés : on lance la recherche. */
  onDone: () => void;
}

/** Noter en une minute quelques titres très connus de l'abonnement. */
export default function TasteStart({ type, catalog, hidden, onClose, onDone }: Props) {
  const [list, setList] = useState<{ item: Item; t: TmdbTitle }[] | null>(null);
  const [error, setError] = useState(false);
  const [at, setAt] = useState(0);
  const [given, setGiven] = useState(0);

  useEffect(() => {
    let stop = false;
    const base = { type, origins: [], like: [], people: [], minRating: 0, maxRuntime: 0, from: 0, to: 0, sort: "popular" as const };
    Promise.all(GENRES[type].map((g) => tmdbIdeas({ ...base, genres: [g] }, 1).then((r) => r.wide, () => [] as TmdbTitle[])))
      .then((lists) => {
        if (stop) return;
        const off = new Set(hidden);
        const seen = new Set<number>();
        const perGenre = lists.map((l) =>
          l
            .map((t) => ({ t, item: findInCatalog(catalog, t, off, "FR") }))
            .filter((x): x is { t: TmdbTitle; item: Item } => !!x.item && !getRating(x.item))
            .slice(0, 8),
        );
        const out: { item: Item; t: TmdbTitle }[] = [];
        for (let i = 0; i < 8; i++) for (const l of perGenre) if (l[i] && !seen.has(l[i].t.id) && seen.add(l[i].t.id)) out.push(l[i]);
        setError(lists.every((l) => !l.length));
        setList(out);
      });
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = list?.[at];
  const finished = !!list && !error && (given >= GOAL || !current);
  const answer = (liked: boolean | null) => {
    if (!current) return;
    if (liked !== null) {
      rate(current.item, liked, current.t.id);
      setGiven((n) => n + 1);
    }
    setAt((n) => n + 1);
  };
  const image = current && (current.t.poster ? tmdbImage(current.t.poster, "w342") : current.item.image);

  return (
    <div className="modal center" onClick={onClose}>
      <div className="tracks-card goto-card taste-start" onClick={(e) => e.stopPropagation()}>
        <h4>{finished ? (given ? "Merci, c'est noté !" : "C'est tout pour cette fois") : `Tu as aimé ? (${given}/${GOAL})`}</h4>
        {!list && <p className="hint">On cherche des titres connus dans ton abonnement…</p>}
        {error && <p className="error">Impossible de charger les titres pour le moment. Réessaie dans un instant.</p>}
        {!finished && current && (
          <>
            {image && <img src={image} alt="" />}
            <p className="taste-title">
              <strong>{current.t.title}</strong> {current.t.year && <small>{current.t.year}</small>}
            </p>
            <div className="tracks-actions">
              <button className="ghost" onClick={() => answer(true)}>👍 J'ai aimé</button>
              <button className="ghost" onClick={() => answer(false)}>👎 Pas aimé</button>
            </div>
            <div className="tracks-actions">
              <button className="ghost" onClick={() => answer(null)}>Pas vu</button>
            </div>
          </>
        )}
        {finished && given > 0 && (
          <div className="tracks-actions">
            <button className="primary" onClick={onDone}>Donne-moi des idées</button>
          </div>
        )}
        <div className="tracks-actions">
          <button className="ghost" onClick={onClose}>{finished || error ? "Fermer" : "Arrêter"}</button>
        </div>
      </div>
    </div>
  );
}

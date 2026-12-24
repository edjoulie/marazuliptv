import { useEffect, useRef, useState } from "react";
import type { Catalog, Item, Playlist } from "../lib/types";
import { findHistory } from "../lib/library";
import { findInCatalog, parseTitle } from "../lib/titles";
import { tmdbIdeas, tmdbImage, tmdbSuggest, type IdeaQuery, type Origin, type Suggestion, type TmdbTitle } from "../lib/tmdb";
import { TmdbCredit } from "../components/People";
import Card from "../components/Card";

const ORIGINS: [Origin, string][] = [["fr", "Français"], ["us", "Américain"], ["eu", "Européen"], ["world", "D'ailleurs"]];
const GENRES: [number, string][] = [
  [35, "Comédie"], [53, "Thriller"], [28, "Action"], [18, "Drame"], [80, "Policier"], [10749, "Romance"], [878, "Science-fiction"], [12, "Aventure"], [27, "Horreur"],
  [9648, "Mystère"], [14, "Fantastique"], [16, "Animation"], [10751, "Famille"], [36, "Histoire"], [10752, "Guerre"], [10402, "Musique"], [37, "Western"], [99, "Documentaire"],
];
const RATINGS: [number, string][] = [[0, "Peu importe"], [6, "6 et plus"], [7, "7 et plus"], [8, "8 et plus"]];
const LENGTHS: [number, string][] = [[0, "Peu importe"], [95, "Court (1 h 35 max)"], [120, "2 h max"]];
const THIS_YEAR = new Date().getFullYear();
const PERIODS: [string, string, number, number][] = [
  ["", "Peu importe", 0, 0],
  ["new", "Récents", THIS_YEAR - 2, 0],
  ["2010", "Années 2010", 2010, 2019],
  ["2000", "Années 2000", 2000, 2009],
  ["90", "Années 80-90", 1980, 1999],
  ["old", "Avant 1980", 0, 1979],
];
const SORTS: [IdeaQuery["sort"], string][] = [["popular", "Les plus connus"], ["best", "Les mieux notés"], ["gems", "Les pépites méconnues"]];

interface Criteria {
  origins: Origin[];
  genres: number[];
  like: Suggestion[];
  people: Suggestion[];
  minRating: number;
  maxRuntime: number;
  period: string;
  sort: IdeaQuery["sort"];
  hideSeen: boolean;
}
const EMPTY: Criteria = { origins: [], genres: [], like: [], people: [], minRating: 0, maxRuntime: 0, period: "", sort: "popular", hideSeen: true };

/** Film proposé : la fiche du catalogue, avec la note et l'année de TMDB. */
interface Idea {
  item: Item;
  caption: string;
  close: boolean;
}
interface Results {
  query: IdeaQuery;
  ideas: Idea[];
  missing: TmdbTitle[];
  page: number;
  more: boolean;
}

/* Gardés le temps de la visite : on retrouve ses critères et ses idées en revenant sur la page. */
let savedCriteria = EMPTY;
let savedResults: { playlistId: string; results: Results } | null = null;

const WANTED = 12; // idées à trouver dans le catalogue avant de s'arrêter
const MAX_PAGES = 4; // lots interrogés au plus par clic

const shuffle = <T,>(l: T[]) => {
  const a = [...l];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function Chips<T extends string | number>({ options, on, pick }: { options: [T, string][]; on: (v: T) => boolean; pick: (v: T) => void }) {
  return (
    <div className="chips">
      {options.map(([v, label]) => (
        <button type="button" key={v} className={on(v) ? "on" : ""} aria-pressed={on(v)} onClick={() => pick(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Champ de recherche TMDB : trois choix au plus, affichés en pastilles. */
function Picker({ kind, label, placeholder, value, onChange }: { kind: "movie" | "person"; label: string; placeholder: string; value: Suggestion[]; onChange: (v: Suggestion[]) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Suggestion[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFound(null);
    setFailed(false);
    if (q.trim().length < 2) return;
    let live = true;
    const t = window.setTimeout(() => tmdbSuggest(kind, q.trim()).then((r) => live && setFound(r), () => live && setFailed(true)), 300);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q, kind]);

  const add = (s: Suggestion) => {
    if (!value.some((v) => v.id === s.id)) onChange([...value, s]);
    setQ("");
  };
  const id = `pick-${kind}`;
  return (
    <div className="picker">
      <label htmlFor={id}>{label}</label>
      {value.length > 0 && (
        <div className="chips">
          {value.map((v) => (
            <button type="button" key={v.id} className="on" onClick={() => onChange(value.filter((x) => x.id !== v.id))} aria-label={`Retirer ${v.name}`}>
              {v.name} ✕
            </button>
          ))}
        </div>
      )}
      {value.length < 3 && (
        <input
          id={id}
          value={q}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (found?.[0]) add(found[0]);
          }}
        />
      )}
      {failed && <p className="error">Recherche indisponible pour le moment.</p>}
      {found && (
        <ul className="suggest">
          {found.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => add(s)}>
                {s.image ? <img src={tmdbImage(s.image)} alt="" referrerPolicy="no-referrer" /> : <span />}
                <span>
                  {s.name}
                  {s.detail && <small>{s.detail}</small>}
                </span>
              </button>
            </li>
          ))}
          {!found.length && <li className="hint">Rien trouvé.</li>}
        </ul>
      )}
    </div>
  );
}

interface Props {
  playlist: Playlist;
  catalog: Catalog;
  hidden: string[];
  onOpen: (it: Item) => void;
  onBack: () => void;
}

/** « Que regarder ? » : des idées de films selon l'envie du moment, prises dans l'abonnement. */
export default function Ideas({ playlist, catalog, hidden, onOpen, onBack }: Props) {
  const [c, setC] = useState<Criteria>(savedCriteria);
  const [results, setResults] = useState<Results | null>(savedResults?.playlistId === playlist.id ? savedResults.results : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const fresh = useRef(false);

  useEffect(() => void (savedCriteria = c), [c]);
  useEffect(() => {
    savedResults = results && { playlistId: playlist.id, results };
    // Nouvelle recherche : on descend aux résultats une fois qu'ils sont affichés.
    if (results && fresh.current) top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (results) fresh.current = false;
  }, [results, playlist.id]);
  useEffect(() => () => void run.current++, []);

  const set = (p: Partial<Criteria>) => setC((x) => ({ ...x, ...p }));
  const toggle = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);

  /** Interroge TMDB par lots jusqu'à trouver assez de films présents dans l'abonnement. */
  const search = async (previous: Results | null) => {
    const me = ++run.current;
    const [, , from, to] = PERIODS.find((p) => p[0] === c.period)!;
    const query: IdeaQuery = previous?.query ?? {
      origins: c.origins,
      genres: c.genres,
      like: c.like.map((l) => l.id),
      people: c.people.map((p) => p.id),
      minRating: c.minRating,
      maxRuntime: c.maxRuntime,
      from,
      to,
      sort: c.sort,
    };
    const next: Results = previous ? { ...previous, ideas: [...previous.ideas], missing: [...previous.missing] } : { query, ideas: [], missing: [], page: 0, more: true };
    const seen = new Set(next.ideas.map((i) => i.item.key));
    const off = new Set(hidden);
    const goal = next.ideas.length + WANTED;
    setBusy(true);
    setError(false);
    if (!previous) {
      setResults(null);
      fresh.current = true;
    }
    const take = (titles: TmdbTitle[], close: boolean) => {
      const got: Idea[] = [];
      for (const t of titles) {
        const it = findInCatalog(catalog, t, off, "FR");
        if (!it) {
          next.missing.push(t);
          continue;
        }
        if (seen.has(it.key) || (c.hideSeen && findHistory(playlist.id, it.key))) continue;
        seen.add(it.key);
        got.push({
          item: it.image || !t.poster ? it : { ...it, image: tmdbImage(t.poster, "w342") },
          caption: [t.rating && `★ ${t.rating.toFixed(1).replace(".", ",")}`, t.year].filter(Boolean).join(" · "),
          close,
        });
      }
      return got;
    };
    try {
      for (let i = 0; i < MAX_PAGES && next.more && next.ideas.length < goal; i++) {
        const r = await tmdbIdeas(query, next.page + 1);
        if (me !== run.current) return;
        next.page++;
        next.more = r.more;
        const wide = take(r.wide, false);
        // Les plus connus et les pépites sont mélangés : deux soirs de suite, on n'a pas la même liste.
        next.ideas.push(...take(r.close, true), ...(query.sort === "best" ? wide : shuffle(wide)));
      }
      setResults(next);
    } catch (e) {
      console.warn("[idées]", e);
      if (me === run.current) setError(true);
    }
    if (me === run.current) setBusy(false);
  };

  const close = results?.ideas.filter((i) => i.close) ?? [];
  const wide = results?.ideas.filter((i) => !i.close) ?? [];
  const surprise = () => {
    const pool = close.length >= 5 ? close : results!.ideas;
    onOpen(pool[Math.floor(Math.random() * pool.length)].item);
  };
  const grid = (ideas: Idea[]) => (
    <div className="cat-grid movie">
      {ideas.map((i) => (
        <Card key={i.item.key} item={{ ...i.item, name: parseTitle(i.item.name).title }} caption={i.caption} onOpen={() => onOpen(i.item)} />
      ))}
    </div>
  );
  const extra = [c.minRating, c.maxRuntime, c.period, c.sort !== "popular", !c.hideSeen].filter(Boolean).length;

  return (
    <section className="cat-page ideas">
      <header>
        <button className="ghost small" onClick={onBack}>‹ Retour</button>
        <h2>Que regarder ce soir ?</h2>
      </header>
      <form
        className="pl-form"
        onSubmit={(e) => {
          e.preventDefault();
          void search(null);
        }}
      >
        <p className="hint">Choisis ce que tu veux, tout est facultatif. On ne te propose que des films présents dans ton abonnement.</p>
        <h3>Plutôt un film…</h3>
        <Chips options={ORIGINS} on={(v) => c.origins.includes(v)} pick={(v) => set({ origins: toggle(c.origins, v) })} />
        <h3>Du genre…</h3>
        <Chips options={GENRES} on={(v) => c.genres.includes(v)} pick={(v) => set({ genres: toggle(c.genres, v) })} />
        <Picker kind="movie" label="Dans le style de…" placeholder="Un film que tu as aimé" value={c.like} onChange={(like) => set({ like })} />
        <Picker kind="person" label="Avec…" placeholder="Un acteur, une actrice, un réalisateur" value={c.people} onChange={(people) => set({ people })} />
        <details open={extra > 0 || undefined}>
          <summary>Note, durée, époque…{extra > 0 && ` (${extra})`}</summary>
          <h3>Note minimum</h3>
          <Chips options={RATINGS} on={(v) => c.minRating === v} pick={(minRating) => set({ minRating })} />
          <h3>Durée</h3>
          <Chips options={LENGTHS} on={(v) => c.maxRuntime === v} pick={(maxRuntime) => set({ maxRuntime })} />
          <h3>Époque</h3>
          <Chips options={PERIODS.map(([v, l]) => [v, l] as [string, string])} on={(v) => c.period === v} pick={(period) => set({ period })} />
          <h3>Montrer d'abord</h3>
          <Chips options={SORTS} on={(v) => c.sort === v} pick={(sort) => set({ sort })} />
          <label className="pw-show">
            <input type="checkbox" checked={c.hideSeen} onChange={(e) => set({ hideSeen: e.target.checked })} /> Masquer les films que j'ai déjà lancés
          </label>
        </details>
        <div className="row-actions">
          <button className="primary" disabled={busy}>{busy ? "Recherche…" : "Donne-moi des idées"}</button>
          <button type="button" className="ghost" onClick={() => setC(EMPTY)}>Tout effacer</button>
        </div>
      </form>

      <div ref={top} className="ideas-results" aria-live="polite">
        {error && <p className="error">Impossible de chercher des idées pour le moment. Réessaie dans un instant.</p>}
        {busy && !results && <p className="hint">On cherche dans ton abonnement…</p>}
        {results && (
          <>
            {results.ideas.length > 1 && (
              <button className="ghost" onClick={surprise}>🎲 Choisis pour moi</button>
            )}
            {close.length > 0 && <h3>Dans le même esprit</h3>}
            {close.length > 0 && grid(close)}
            {close.length > 0 && wide.length > 0 && <h3>Du même genre</h3>}
            {wide.length > 0 && grid(wide)}
            {!results.ideas.length && <p>Aucun film de ton abonnement ne correspond. Enlève un critère et réessaie.</p>}
            {results.more && (
              <div className="more">
                <button className="ghost" disabled={busy} onClick={() => search(results)}>{busy ? "Recherche…" : "D'autres idées"}</button>
              </div>
            )}
            {results.missing.length > 0 && (
              <details>
                <summary>Correspondent aussi, mais absents de ton abonnement</summary>
                <ul className="missing">
                  {results.missing.slice(0, 30).map((t) => (
                    <li key={t.id}>
                      {t.title} <small>{t.year}</small>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <TmdbCredit />
          </>
        )}
      </div>
    </section>
  );
}

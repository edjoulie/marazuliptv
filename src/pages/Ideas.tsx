import { useEffect, useMemo, useRef, useState } from "react";
import type { Catalog, Item, Playlist } from "../lib/types";
import { findHistory, getHistory, getRating, getRatings, isFinished } from "../lib/library";
import { findInCatalog, norm, parseTitle, ratingKey } from "../lib/titles";
import { tmdbIdeas, tmdbImage, tmdbSuggest, type IdeaQuery, type Origin, type Suggestion, type TmdbTitle } from "../lib/tmdb";
import { TmdbCredit } from "../components/People";
import Card from "../components/Card";
import Rate from "../components/Rate";
import TasteStart from "../components/TasteStart";
import { diag, sendDiag } from "../lib/diag";

const ORIGINS: [Origin, string][] = [["fr", "Français"], ["us", "Américain"], ["eu", "Européen"], ["world", "D'ailleurs"]];
type Media = "movie" | "tv";
const MEDIA: [Media, string][] = [["movie", "Un film"], ["tv", "Une série"]];
const GENRES: Record<Media, [number, string][]> = {
  movie: [
    [35, "Comédie"], [53, "Thriller"], [28, "Action"], [18, "Drame"], [80, "Policier"], [10749, "Romance"], [878, "Science-fiction"], [12, "Aventure"], [27, "Horreur"],
    [9648, "Mystère"], [14, "Fantastique"], [16, "Animation"], [10751, "Famille"], [36, "Histoire"], [10752, "Guerre"], [10402, "Musique"], [37, "Western"], [99, "Documentaire"],
  ],
  // TMDB classe les séries autrement : ni thriller, ni horreur, ni romance.
  tv: [
    [35, "Comédie"], [80, "Policier"], [18, "Drame"], [9648, "Mystère"], [10759, "Action et aventure"], [10765, "Science-fiction et fantastique"],
    [16, "Animation"], [10751, "Famille"], [10762, "Pour enfants"], [10768, "Guerre et politique"], [37, "Western"], [99, "Documentaire"],
  ],
};
/** Ambiances : un clic règle les critères et lance la recherche. */
const MOODS: Record<Media, [string, Partial<Criteria>][]> = {
  movie: [
    ["👨‍👩‍👧 En famille", { genres: [10751], minRating: 6 }],
    ["😂 Envie de rire", { genres: [35], minRating: 6 }],
    ["😱 Frissons", { genres: [27, 53], minRating: 6 }],
    ["🔍 Enquête", { genres: [80, 9648], minRating: 6 }],
    ["💥 Ça bouge", { genres: [28], minRating: 6 }],
    ["🚀 Évasion", { genres: [12, 14, 878], minRating: 6 }],
    ["💕 Romantique", { genres: [10749], minRating: 6 }],
    ["🌙 Court, avant de dormir", { maxRuntime: 95, minRating: 6 }],
    ["💎 Pépite méconnue", { sort: "gems" }],
  ],
  tv: [
    ["👨‍👩‍👧 En famille", { genres: [10751], minRating: 6 }],
    ["😂 Envie de rire", { genres: [35], minRating: 7 }],
    ["🔍 Enquête", { genres: [80, 9648], minRating: 7 }],
    ["💥 Ça bouge", { genres: [10759], minRating: 7 }],
    ["🚀 Évasion", { genres: [10765], minRating: 7 }],
    ["🌙 Épisodes courts", { maxRuntime: 30, minRating: 7 }],
    ["💎 Pépite méconnue", { sort: "gems" }],
  ],
};
const RATINGS: [number, string][] = [[1, "Peu importe"], [6, "6 et plus"], [7, "7 et plus"], [8, "8 et plus"]];
const LENGTHS: Record<Media, [number, string][]> = {
  movie: [[0, "Peu importe"], [95, "Court (1 h 35 max)"], [120, "2 h max"]],
  tv: [[0, "Peu importe"], [30, "30 min max"], [50, "50 min max"]],
};
const THIS_YEAR = new Date().getFullYear();
const PERIODS: [string, string, number, number][] = [
  ["", "Peu importe", 0, 0],
  ["new", "Récents", THIS_YEAR - 2, 0],
  ["2010", "Années 2010", 2010, 2019],
  ["2000", "Années 2000", 2000, 2009],
  ["90", "Années 80-90", 1980, 1999],
  ["old", "Avant 1980", 0, 1979],
];
const SORTS: [IdeaQuery["sort"], string][] = [["popular", "Les valeurs sûres"], ["best", "Les mieux notés"], ["gems", "Les pépites méconnues"]];

interface Criteria {
  type: Media;
  /** Mode à deux : genres et titres aimés de l'autre personne. */
  duo: boolean;
  genres2: number[];
  like2: Suggestion[];
  origins: Origin[];
  genres: number[];
  like: Suggestion[];
  people: Suggestion[];
  minRating: number;
  maxRuntime: number;
  period: string;
  sort: IdeaQuery["sort"];
  hideSeen: boolean;
  /** Tenir compte des titres aimés et pas aimés. */
  mine: boolean;
}
const EMPTY: Criteria = { type: "movie", duo: false, genres2: [], like2: [], origins: [], genres: [], like: [], people: [], minRating: 6, maxRuntime: 0, period: "", sort: "popular", hideSeen: true, mine: true };

/** Titre proposé : la fiche du catalogue, avec la note et l'année de TMDB. */
interface Idea {
  item: Item;
  caption: string;
  close: boolean;
  /** Notre sélection : quelques valeurs sûres, en tête. */
  top?: boolean;
}
interface Results {
  query: IdeaQuery;
  type: Media;
  duo: boolean;
  ideas: Idea[];
  missing: TmdbTitle[];
  page: number;
  more: boolean;
}

/* Gardés le temps de la visite : on retrouve ses critères et ses idées en revenant sur la page. */
let savedCriteria = EMPTY;
let savedResults: { playlistId: string; results: Results } | null = null;

const SHOWN = 20; // idées affichées à la fois
const REASONS = ["Déjà vus", "Pas mon genre", "Pas assez bien", "Trop vieux", "Trop inconnus", "Hors sujet"];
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

/** Une courte sélection tirée des meilleurs, dans l'ordre ; le reste varie d'une fois à l'autre. */
const select = (l: Idea[]): Idea[] => {
  const best = new Set(shuffle(l.slice(0, 15)).slice(0, 9));
  return [...l.filter((i) => best.has(i)).map((i) => ({ ...i, top: true })), ...mix(l.filter((i) => !best.has(i)))];
};

/** Mélange par petits groupes : ça varie, mais les meilleures idées restent en haut. */
const mix = <T,>(l: T[]) => Array.from({ length: Math.ceil(l.length / 6) }, (_, i) => shuffle(l.slice(i * 6, i * 6 + 6))).flat();
const TASTES = 12; // avis pris en compte par recherche, tirés au sort au-delà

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

/** Suggestion, avec son type si elle vient de l'autre catégorie (une série quand on cherche un film, ou l'inverse). */
type Found = Suggestion & { other?: Media };

/** Films et séries ensemble : le titre exact d'abord, puis la catégorie choisie. */
async function suggestions(kind: Media | "person", q: string): Promise<Found[]> {
  if (kind === "person") return tmdbSuggest(kind, q);
  const other: Media = kind === "tv" ? "movie" : "tv";
  const [mine, theirs] = await Promise.all([tmdbSuggest(kind, q), tmdbSuggest(other, q).catch(() => [])]);
  const all: Found[] = [...mine.slice(0, 5), ...theirs.slice(0, 3).map((x) => ({ ...x, other }))];
  const exact = (x: Found) => (norm(x.name) === norm(q) ? 0 : 1);
  return all.sort((a, b) => exact(a) - exact(b));
}

/** Champ de recherche TMDB : trois choix au plus, affichés en pastilles. */
function Picker({ kind, id, label, placeholder, value, onChange, onOther }: { kind: Media | "person"; id: string; label: string; placeholder: string; value: Suggestion[]; onChange: (v: Suggestion[]) => void; onOther?: (s: Suggestion, type: Media) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFound(null);
    setFailed(false);
    if (q.trim().length < 2) return;
    let live = true;
    const t = window.setTimeout(() => suggestions(kind, q.trim()).then((r) => live && setFound(r), () => live && setFailed(true)), 300);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q, kind]);

  const add = ({ other, ...s }: Found) => {
    if (other) return onOther?.(s, other);
    if (!value.some((v) => v.id === s.id)) onChange([...value, s]);
    setQ("");
  };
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
            <li key={`${s.other ?? ""}${s.id}`}>
              <button type="button" onClick={() => add(s)}>
                {s.image ? <img src={tmdbImage(s.image)} alt="" referrerPolicy="no-referrer" /> : <span />}
                <span>
                  {s.name}
                  {(s.detail || kind !== "person") && <small>{[kind !== "person" && ((s.other ?? kind) === "tv" ? "Série" : "Film"), s.detail].filter(Boolean).join(" · ")}</small>}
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

/** « Que regarder ? » : des idées de films ou de séries selon l'envie du moment, prises dans l'abonnement. */
export default function Ideas({ playlist, catalog, hidden, onOpen, onBack }: Props) {
  const [c, setC] = useState<Criteria>(savedCriteria);
  const [results, setResults] = useState<Results | null>(savedResults?.playlistId === playlist.id ? savedResults.results : null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(SHOWN);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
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

  const started = useMemo(() => new Set(getHistory(playlist.id).map((h) => h.extra?.seriesId)), [playlist.id, results]); // eslint-disable-line react-hooks/exhaustive-deps
  const seenBefore = (it: Item) => (it.section === "series" ? started.has(it.id) : !!findHistory(playlist.id, it.key)) || !!getRating(it);

  /* Avis du compte, pour la catégorie choisie. */
  const section = c.type === "tv" ? "series" : "movie";
  const rated = getRatings().filter((r) => r.section === section);
  const usable = (liked: boolean) => rated.filter((r) => r.liked === liked && r.tmdb_id).map((r) => r.tmdb_id!);
  /** Titres regardés ici jusqu'au bout (au moins un épisode pour une série), et titres déjà notés. */
  const watched = useMemo(() => {
    const out = new Map<string, Item>();
    for (const h of getHistory(playlist.id)) {
      if (h.section !== section || !(isFinished(h) || (h.duration && h.position / h.duration > 0.8))) continue;
      const [id, name, image] = section === "movie" ? [h.key, h.name, h.image] : [h.extra?.seriesId, h.extra?.seriesName, h.extra?.seriesImage];
      if (!id || !name) continue;
      const it = catalog.items.find((i) => i.section === section && (section === "movie" ? i.key : i.id) === id) ?? { key: id, id, section, name, image, categoryId: "" };
      out.set(ratingKey(it), it);
    }
    for (const r of rated) if (!out.has(r.key)) out.set(r.key, { key: r.key, id: r.key, section, name: r.name, image: r.image ?? undefined, categoryId: "", year: r.key.split(":").pop() || undefined });
    return [...out.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist.id, catalog, section, rated.length, getHistory(playlist.id).length]);
  const unrated = watched.filter((it) => !getRating(it));

  /** Change de catégorie ; `keep` : titre choisi dans l'autre catégorie, à garder. */
  const setType = (type: Media, keep: Partial<Criteria> = {}) => {
    if (type === c.type) return;
    run.current++;
    setBusy(false);
    setResults(null);
    set({ type, genres: [], genres2: [], like: [], like2: [], maxRuntime: 0, ...keep });
  };
  const mood = (m: Partial<Criteria>) => {
    const next: Criteria = { ...EMPTY, type: c.type, origins: c.origins, hideSeen: c.hideSeen, mine: c.mine, ...m };
    setC(next);
    void search(null, next);
  };
  const ready = !c.duo || (c.genres.length + c.like.length > 0 && c.genres2.length + c.like2.length > 0);

  /** Interroge TMDB par lots jusqu'à trouver assez de films présents dans l'abonnement. */
  const search = async (previous: Results | null, c: Criteria) => {
    const me = ++run.current;
    const [, , from, to] = PERIODS.find((p) => p[0] === c.period)!;
    const query: IdeaQuery = previous?.query ?? {
      type: c.type,
      origins: c.origins,
      genres: c.genres,
      like: c.like.map((l) => l.id),
      people: c.duo ? [] : c.people.map((p) => p.id),
      partner: c.duo ? { genres: c.genres2, like: c.like2.map((l) => l.id) } : undefined,
      ...(c.mine && !c.duo ? { liked: shuffle(usable(true)).slice(0, TASTES), disliked: shuffle(usable(false)).slice(0, TASTES) } : {}),
      minRating: c.minRating,
      maxRuntime: c.maxRuntime,
      from,
      to,
      sort: c.sort,
    };
    const next: Results = previous ? { ...previous, ideas: [...previous.ideas], missing: [...previous.missing] } : { query, type: c.type, duo: c.duo, ideas: [], missing: [], page: 0, more: true };
    const seen = new Set(next.ideas.map((i) => i.item.key));
    const off = new Set(hidden);
    const no = new Set(c.mine ? usable(false) : []); // pas aimés : jamais proposés
    const personal = !!(query.liked?.length || query.disliked?.length);
    const goal = next.ideas.length + WANTED;
    setBusy(true);
    setError(false);
    if (!previous) {
      setShown(SHOWN);
      setFeedback(null);
      setResults(null);
      fresh.current = true;
    }
    const take = (titles: TmdbTitle[], close: boolean) => {
      const got: Idea[] = [];
      for (const t of titles) {
        if (no.has(t.id)) continue;
        const it = findInCatalog(catalog, t, off, "FR");
        if (!it) {
          if (!findInCatalog(catalog, t, new Set())) next.missing.push(t); // sinon : présent, mais masqué
          continue;
        }
        if (c.mine && getRating(it)?.liked === false) continue;
        if (seen.has(it.key) || (c.hideSeen && seenBefore(it))) continue;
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
        const first = take(r.close, true);
        next.ideas.push(...(personal && !query.like.length ? mix(first) : first), ...(query.sort === "best" ? wide : next.ideas.length || first.length || query.partner ? mix(wide) : select(wide)));
      }
      setResults(next);
    } catch (e) {
      console.warn("[idées]", e);
      if (me === run.current) setError(true);
    }
    if (me === run.current) setBusy(false);
  };

  // Une source masquée après la recherche disparaît aussi des idées déjà affichées.
  const ideas = results?.ideas.filter((i) => !hidden.includes(i.item.categoryId)) ?? [];
  const visible = ideas.slice(0, shown);
  const close = visible.filter((i) => i.close);
  const best = visible.filter((i) => i.top);
  const wide = visible.filter((i) => !i.close && !i.top);
  /** Encore des idées : celles déjà trouvées d'abord, sinon on en cherche d'autres. */
  const more = () => {
    setShown((n) => n + SHOWN);
    if (results && ideas.length < shown + SHOWN && results.more) void search(results, { ...c, duo: results.duo });
  };
  /** « Pas convaincu » : critères et titres affichés, envoyés seulement à la demande. */
  const complain = async (reason: string) => {
    setFeedback("…");
    diag("ideas.feedback", {
      reason,
      criteria: { ...results!.query, liked: results!.query.liked?.length, disliked: results!.query.disliked?.length, likeNames: c.like.map((l) => l.name), hiddenCategories: hidden.length },
      shown: visible.map((i) => `${parseTitle(i.item.name).title} (${i.caption})`),
    });
    setFeedback((await sendDiag(`idées : ${reason}`).catch(() => false)) ? "Merci, c'est envoyé." : "Envoi impossible. Réessaie dans quelques secondes.");
  };
  const surprise = () => {
    const pool = close.length >= 5 ? close : best.length ? best : visible;
    onOpen(pool[Math.floor(Math.random() * pool.length)].item);
  };
  const grid = (ideas: Idea[]) => (
    <div className={`cat-grid ${results!.type === "tv" ? "series" : "movie"}`}>
      {ideas.map((i) => (
        <Card key={i.item.key} item={{ ...i.item, name: parseTitle(i.item.name).title }} caption={i.caption} onOpen={() => onOpen(i.item)} />
      ))}
    </div>
  );
  const fromTastes = !!results && !results.duo && !results.query.like.length && !!results.query.liked?.length;
  const extra = [c.minRating !== EMPTY.minRating, c.maxRuntime, c.period, c.sort !== "popular", !c.hideSeen].filter(Boolean).length;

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
          if (ready) void search(null, c);
        }}
      >
        <p className="hint">Choisis ce que tu veux, tout est facultatif. Seuls les titres présents dans ton abonnement sont proposés.</p>
        <div className="seg">
          {MEDIA.map(([v, label]) => (
            <button type="button" key={v} className={c.type === v ? "on" : ""} aria-pressed={c.type === v} onClick={() => setType(v)}>{label}</button>
          ))}
        </div>
        <h3>Une ambiance, en un clic</h3>
        <div className="chips moods">
          {MOODS[c.type].map(([label, m]) => (
            <button type="button" key={label} disabled={busy} onClick={() => mood(m)}>{label}</button>
          ))}
        </div>
        <h3>Ou précise ton envie</h3>
        <div className="seg">
          <button type="button" className={c.duo ? "" : "on"} aria-pressed={!c.duo} onClick={() => set({ duo: false })}>Pour moi</button>
          <button type="button" className={c.duo ? "on" : ""} aria-pressed={c.duo} onClick={() => set({ duo: true })}>À deux</button>
        </div>
        <h3>{c.type === "tv" ? "Plutôt une série…" : "Plutôt un film…"}</h3>
        <Chips options={ORIGINS} on={(v) => c.origins.includes(v)} pick={(v) => set({ origins: toggle(c.origins, v) })} />
        {c.duo && <p className="hint">Chacun choisit au moins un genre ou un titre qu'il aime. On cherche ce qui plaira aux deux.</p>}
        {(c.duo ? [1, 2] : [1]).map((who) => {
          const [genres, like] = who === 1 ? (["genres", "like"] as const) : (["genres2", "like2"] as const);
          return (
            <div key={who} className={c.duo ? "taste duo" : "taste"}>
              {c.duo && <h3>{who === 1 ? "Toi" : "L'autre personne"}</h3>}
              <h3>Du genre…</h3>
              <Chips options={GENRES[c.type]} on={(v) => c[genres].includes(v)} pick={(v) => set({ [genres]: toggle(c[genres], v) })} />
              <Picker
                key={c.type}
                kind={c.type}
                id={`pick-like${who}`}
                label="Dans le style de…"
                placeholder={c.type === "tv" ? "Une série que tu as aimée" : "Un film que tu as aimé"}
                value={c[like]}
                onChange={(v) => set({ [like]: v })}
                onOther={(v, type) => setType(type, { [like]: [v] })}
              />
            </div>
          );
        })}
        {!c.duo && <Picker kind="person" id="pick-person" label="Avec…" placeholder="Un acteur, une actrice, un réalisateur" value={c.people} onChange={(people) => set({ people })} />}
        {!c.duo && (
          <div className="tastes">
            <label className="pw-show">
              <input type="checkbox" checked={c.mine} onChange={(e) => set({ mine: e.target.checked })} /> Tenir compte {c.type === "tv" ? "des séries que j'ai aimées" : "des films que j'ai aimés"}
            </label>
            {c.mine && rated.length < 8 && (
              <>
                <p className="hint">{rated.length ? "Plus tu donnes d'avis, mieux on vise." : "On ne connaît pas encore tes goûts : les idées seront bien meilleures après quelques avis."}</p>
                <button type="button" className="ghost" onClick={() => setStarting(true)}>👍 👎 Donner mes goûts en 1 minute</button>
              </>
            )}
            {watched.length > 0 && (
              <details>
                <summary>
                  Mes avis ({rated.length}){unrated.length > 0 && ` · ${unrated.length} à donner`}
                </summary>
                <ul className="rated">
                  {[...unrated, ...watched.filter((it) => getRating(it))].map((it) => (
                    <li key={it.key}>
                      <span>{parseTitle(it.name).title}</span>
                      <Rate item={it} compact />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
        <details open={extra > 0 || undefined}>
          <summary>Note, durée, époque…{extra > 0 && ` (${extra})`}</summary>
          <h3>Note minimum</h3>
          <Chips options={RATINGS} on={(v) => c.minRating === v} pick={(minRating) => set({ minRating })} />
          <h3>{c.type === "tv" ? "Durée d'un épisode" : "Durée"}</h3>
          <Chips options={LENGTHS[c.type]} on={(v) => c.maxRuntime === v} pick={(maxRuntime) => set({ maxRuntime })} />
          <h3>Époque</h3>
          <Chips options={PERIODS.map(([v, l]) => [v, l] as [string, string])} on={(v) => c.period === v} pick={(period) => set({ period })} />
          <h3>Montrer d'abord</h3>
          <Chips options={SORTS} on={(v) => c.sort === v} pick={(sort) => set({ sort })} />
          <label className="pw-show">
            <input type="checkbox" checked={c.hideSeen} onChange={(e) => set({ hideSeen: e.target.checked })} /> Masquer ce que j'ai déjà vu ou commencé
          </label>
        </details>
        <div className="row-actions">
          <button className="primary" disabled={busy || !ready}>{busy ? "Recherche…" : "Donne-moi des idées"}</button>
          <button type="button" className="ghost" onClick={() => setC({ ...EMPTY, type: c.type, duo: c.duo, mine: c.mine })}>Tout effacer</button>
        </div>
      </form>

      <div ref={top} className="ideas-results" aria-live="polite">
        {error && <p className="error">Impossible de chercher des idées pour le moment. Réessaie dans un instant.</p>}
        {busy && !results && <p className="hint">On cherche dans ton abonnement…</p>}
        {results && (
          <>
            {ideas.length > 1 && (
              <button className="ghost" onClick={surprise}>🎲 Choisis pour moi</button>
            )}
            {best.length > 0 && <h3>Notre sélection</h3>}
            {best.length > 0 && grid(best)}
            {close.length > 0 && <h3>{results.duo ? "Les meilleurs compromis" : fromTastes ? "D'après ce que tu as aimé" : "Dans le même esprit"}</h3>}
            {close.length > 0 && grid(close)}
            {wide.length > 0 && (close.length > 0 || best.length > 0 || results.duo) && <h3>{results.duo ? "Un peu des deux" : best.length ? "Aussi dans tes critères" : fromTastes ? "Plus largement" : "Sur des thèmes proches"}</h3>}
            {wide.length > 0 && grid(wide)}
            {!ideas.length && <p>Rien dans ton abonnement ne correspond. Enlève un critère et réessaie.</p>}
            {(results.more || ideas.length > shown) && (
              <div className="more">
                <button className="ghost" disabled={busy} onClick={more}>{busy ? "Recherche…" : "D'autres idées"}</button>
              </div>
            )}
            {ideas.length > 0 && (
              <details className="feedback">
                <summary>Pas convaincu ?</summary>
                {feedback && <p className="hint" role="status">{feedback}</p>}
                {(!feedback || feedback.startsWith("Envoi")) && (
                  <>
                    <p className="hint">Dis pourquoi : tes critères et les titres affichés seront envoyés à Edouard pour améliorer les idées.</p>
                    <Chips options={REASONS.map((r) => [r, r] as [string, string])} on={() => false} pick={(r) => void complain(r)} />
                  </>
                )}
              </details>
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
      {starting && (
        <TasteStart
          type={c.type}
          catalog={catalog}
          hidden={hidden}
          onClose={() => setStarting(false)}
          onDone={() => {
            setStarting(false);
            void search(null, c);
          }}
        />
      )}
    </section>
  );
}

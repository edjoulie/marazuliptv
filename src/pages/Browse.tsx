import { useEffect, useMemo, useState } from "react";
import type { Catalog, Item, Playlist, Section } from "../lib/types";
import { clearHistory, getHistory, loadCatalog, pushHistory, removeHistory } from "../lib/store";
import { CorsError } from "../lib/xtream";
import Row from "../components/Row";
import Detail from "../components/Detail";
import Player, { type PlayRequest } from "../components/Player";

const TABS: { id: Section; label: string }[] = [
  { id: "movie", label: "Films" },
  { id: "series", label: "Séries" },
  { id: "live", label: "TV en direct" },
];

const PAGE = 10;
const SECTION_LABEL: Record<Section, string> = { movie: "Films", series: "Séries", live: "TV en direct" };

/** Minuscules, sans accents ni ponctuation : « Élysée » trouve « elysee ». */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export default function Browse({ playlist }: { playlist: Playlist }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [tab, setTab] = useState<Section>("movie");
  const [query, setQuery] = useState("");
  const [rowsShown, setRowsShown] = useState(PAGE);
  const [selected, setSelected] = useState<Item | null>(null);
  const [play, setPlay] = useState<PlayRequest | null>(null);
  const [historyTick, setHistoryTick] = useState(0);

  useEffect(() => {
    setCatalog(null);
    setError(null);
    loadCatalog(playlist).then(setCatalog, setError);
  }, [playlist]);

  useEffect(() => setRowsShown(PAGE), [tab, query]);

  const startPlay = (req: PlayRequest) => {
    pushHistory({ key: req.key, playlistId: playlist.id, name: req.title, image: req.image, url: req.url, section: req.section });
    setHistoryTick((t) => t + 1);
    setPlay(req);
  };

  const open = (it: Item) => {
    if (it.section === "live" || (playlist.kind === "m3u" && it.url)) {
      startPlay({ key: it.key, title: it.name, url: it.url!, image: it.image, section: it.section, live: it.section === "live" });
    } else setSelected(it);
  };

  const { rows, hero, total } = useMemo(() => {
    if (!catalog) return { rows: [], hero: null, total: 0 };
    const words = norm(query).split(" ").filter(Boolean);
    if (words.length) {
      // Recherche dans tout le catalogue : films, séries et chaînes, tous les mots doivent figurer.
      const found = catalog.items.filter((i) => {
        const n = norm(i.name);
        return words.every((w) => n.includes(w));
      });
      const order: Section[] = [tab, ...(["movie", "series", "live"] as Section[]).filter((s) => s !== tab)];
      const rows = order
        .map((sec) => {
          const items = found.filter((i) => i.section === sec);
          return { id: `search:${sec}`, name: `${SECTION_LABEL[sec]} (${items.length})`, items: items.slice(0, 300) };
        })
        .filter((r) => r.items.length);
      return { rows, hero: null, total: found.length };
    }
    const items = catalog.items.filter((i) => i.section === tab);
    const byCat = new Map<string, Item[]>();
    for (const it of items) {
      const list = byCat.get(it.categoryId);
      if (list) list.push(it);
      else byCat.set(it.categoryId, [it]);
    }
    const rows = catalog.categories
      .filter((c) => c.section === tab && byCat.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, items: byCat.get(c.id)! }));
    const heroPool = items.filter((i) => i.image).slice(0, 40);
    const hero = heroPool.length ? heroPool[Math.floor(Math.random() * heroPool.length)] : null;
    return { rows, hero, total: items.length };
  }, [catalog, tab, query]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const history = useMemo(() => getHistory(playlist.id), [playlist.id, historyTick]);

  if (error)
    return (
      <main className="page">
        <h2>Impossible de charger « {playlist.name} »</h2>
        <p className="error">{error.message}</p>
        {error instanceof CorsError && (
          <p className="hint">
            Vérifie depuis un terminal :{" "}
            <code>curl -sI -H "Origin: http://test.com" "http://SERVEUR:PORT/player_api.php?username=…&password=…"</code>
            <br />
            Il faut voir une ligne <code>Access-Control-Allow-Origin</code>.
          </p>
        )}
        <button className="primary" onClick={() => loadCatalog(playlist, true).then(setCatalog, setError)}>
          Réessayer
        </button>
      </main>
    );

  if (!catalog) return <div className="center-msg">Chargement du catalogue…</div>;

  return (
    <main className="browse">
      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        <input className="search" placeholder="Rechercher films, séries, chaînes…" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </nav>

      {hero && (
        <section className="hero" style={{ backgroundImage: `url("${hero.image}")` }}>
          <div className="hero-shade">
            <h2>{hero.name}</h2>
            {hero.plot && <p>{hero.plot.slice(0, 220)}</p>}
            <div className="row-actions">
              <button className="primary" onClick={() => open(hero)}>▶ Lecture</button>
              {hero.section !== "live" && (
                <button className="ghost" onClick={() => setSelected(hero)}>ⓘ Plus d'infos</button>
              )}
            </div>
          </div>
        </section>
      )}

      {!query && history.length > 0 && (
        <Row
          title="Reprendre"
          items={history.map((h) => ({ key: h.key, section: h.section as Section, id: h.key, name: h.name, image: h.image, categoryId: "", url: h.url }))}
          onOpen={(it) => startPlay({ key: it.key, title: it.name, url: it.url!, image: it.image, section: it.section, live: it.section === "live" })}
          onRemove={(it) => {
            removeHistory(playlist.id, it.key);
            setHistoryTick((t) => t + 1);
          }}
          action={{
            label: "Tout effacer",
            run: () => {
              if (window.confirm("Effacer tout l'historique « Reprendre » de cette playlist ?")) {
                clearHistory(playlist.id);
                setHistoryTick((t) => t + 1);
              }
            },
          }}
        />
      )}

      {rows.slice(0, rowsShown).map((r) => (
        <Row key={r.id} title={r.name} items={r.items} onOpen={open} />
      ))}
      {rows.length > rowsShown && (
        <div className="more">
          <button className="ghost" onClick={() => setRowsShown((n) => n + PAGE)}>
            Afficher plus de catégories ({rows.length - rowsShown})
          </button>
        </div>
      )}
      {total === 0 && <p className="center-msg">{query.trim() ? `Aucun résultat pour « ${query.trim()} ».` : "Rien dans cette section."}</p>}

      {selected && (
        <Detail playlist={playlist} item={selected} onClose={() => setSelected(null)} onPlay={(req) => startPlay(req)} />
      )}
      {play && <Player request={play} onClose={() => setPlay(null)} />}
    </main>
  );
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Catalog, Item, Playlist, Section } from "../lib/types";
import { loadCatalog } from "../lib/store";
import { CorsError, loadSeriesEpisodes, loadShortEpg } from "../lib/xtream";
import {
  clearHistory,
  findHistory,
  getHistory,
  getLists,
  getPlaylistPrefs,
  getRating,
  isFinished,
  listsContaining,
  loadLibrary,
  recordPlay,
  removeHistory,
  savePlaylistPrefs,
  savePosition,
  setInList,
  subscribe,
  type HistoryEntry,
} from "../lib/library";
import { hiddenCategories } from "../lib/sources";
import { itemLang, norm, parseTitle } from "../lib/titles";
import { imageSrc, RELAY_URL } from "../lib/relay";
import Row from "../components/Row";
import CategoryGrid from "../components/CategoryGrid";
import Rate from "../components/Rate";
import Detail from "../components/Detail";
import Person from "../components/People";
import Categories from "../components/Categories";
import { ListManager, ListPicker } from "../components/Lists";
import Ideas from "./Ideas";
import Player, { type PlayRequest } from "../components/Player";

const TABS: { id: Section; label: string }[] = [
  { id: "movie", label: "Films" },
  { id: "series", label: "Séries" },
  { id: "live", label: "TV en direct" },
];

/** Fiche ouverte : un titre ou un acteur. On les empile pour pouvoir revenir en arrière. */
type Sheet = { item: Item } | { person: number; lang?: string };

const PAGE = 10;
const SECTION_LABEL: Record<Section, string> = { movie: "Films", series: "Séries", live: "TV en direct" };

/** La catégorie ouverte est dans l'adresse : le bouton « précédent » et le rechargement fonctionnent. */
const catHash = (playlistId: string, catId: string) => `#/cat/${playlistId}/${encodeURIComponent(catId)}`;
const IDEAS_HASH = "#/idees";
const onHash = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};

const fmtMin = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${m} min`;
};

/** Construit les demandes de lecture d'une série, chaînées vers l'épisode suivant. */
export async function seriesRequests(playlist: Playlist, series: { id: string; name: string; image?: string }) {
  const { episodes } = await loadSeriesEpisodes(playlist, series.id);
  const reqs: PlayRequest[] = episodes.map((e) => ({
    key: `ep:${e.id}`,
    title: `${series.name} · S${e.season}E${e.num} ${e.title}`,
    url: e.url,
    image: series.image,
    section: "series",
    series,
  }));
  for (let i = 0; i < reqs.length; i++) reqs[i].next = reqs[i + 1] ?? null;
  return reqs;
}

export default function Browse({ playlist, manage = false }: { playlist: Playlist; manage?: boolean }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [tab, setTab] = useState<Section>("movie");
  const [query, setQuery] = useState("");
  const [rowsShown, setRowsShown] = useState(PAGE);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const setSelected = (it: Item | null) => setSheets(it ? [{ item: it }] : []);
  const pushSheet = (s: Sheet) => setSheets((l) => [...l, s]);
  const popSheet = () => setSheets((l) => l.slice(0, -1));
  const [play, setPlay] = useState<PlayRequest | null>(null);
  const [ask, setAsk] = useState<{ req: PlayRequest; entry: HistoryEntry } | null>(null);
  const [managing, setManaging] = useState(manage);
  const [managingLists, setManagingLists] = useState(false);
  const [picking, setPicking] = useState<Item | null>(null);
  const [opinion, setOpinion] = useState<Item | null>(null);
  const lastPlay = useRef<PlayRequest | null>(null);
  const [relayDown, setRelayDown] = useState(false);

  // Re-rendu dès que l'historique, Ma liste ou les catégories changent (ici ou après chargement).
  const version = useSyncExternalStore(subscribe, () => libVersion, () => libVersion);

  useEffect(() => {
    setCatalog(null);
    setError(null);
    loadCatalog(playlist).then(setCatalog, setError);
    loadLibrary(playlist.id).catch((e) => console.warn(e));
  }, [playlist]);

  /* Santé du relais : prévenir si le PC de la maison ne répond pas. */
  const checkRelay = useCallback(() => {
    if (!RELAY_URL) return;
    const ctl = new AbortController();
    const t = window.setTimeout(() => ctl.abort(), 5000);
    fetch(`${RELAY_URL}/health`, { signal: ctl.signal })
      .then((r) => setRelayDown(!r.ok))
      .catch(() => setRelayDown(true))
      .finally(() => window.clearTimeout(t));
  }, []);
  useEffect(() => {
    checkRelay();
    const t = window.setInterval(checkRelay, 60_000);
    return () => window.clearInterval(t);
  }, [checkRelay]);

  useEffect(() => setRowsShown(PAGE), [tab, query]);

  /* Film terminé puis lecteur fermé : on demande s'il a plu. */
  useEffect(() => {
    const done = lastPlay.current;
    lastPlay.current = play;
    if (play || done?.section !== "movie" || done.live) return;
    const h = findHistory(playlist.id, done.key);
    const it = catalog?.items.find((i) => i.key === done.key);
    if (h && it && isFinished(h) && !getRating(it)) setOpinion(it);
  }, [play, playlist.id, catalog]);

  /* Page catégorie. L'accueil reste monté mais caché, pour retrouver sa position au retour. */
  const hash = useSyncExternalStore(onHash, () => window.location.hash);
  const category = useMemo(() => catalog?.categories.find((c) => catHash(playlist.id, c.id) === hash) ?? null, [catalog, hash, playlist.id]);
  const ideas = hash === IDEAS_HASH;
  const categoryItems = useMemo(() => (category ? catalog!.items.filter((i) => i.categoryId === category.id) : []), [catalog, category]);
  const homeScroll = useRef(0);
  const cameFromHome = useRef(false);

  useLayoutEffect(() => {
    if (category) setTab(category.section);
    if (!category && !ideas) cameFromHome.current = false;
    setSelected(null);
    window.scrollTo(0, category || ideas ? 0 : homeScroll.current);
  }, [category, ideas]);

  /** Ouvre une page (catégorie, idées) par-dessus l'accueil. */
  const openPage = (hash: string) => {
    if (!category && !ideas) homeScroll.current = window.scrollY;
    cameFromHome.current = true;
    window.location.hash = hash;
  };
  const openCategory = (id: string) => openPage(catHash(playlist.id, id));
  const leavePage = () => {
    if (cameFromHome.current) window.history.back();
    else window.location.hash = "";
  };
  /** Onglet ou recherche : on quitte la page ouverte, en haut de l'accueil. */
  const goHome = () => {
    if (!category && !ideas) return;
    homeScroll.current = 0;
    window.location.hash = "";
  };

  const launch = (req: PlayRequest) => {
    recordPlay(playlist.id, {
      key: req.key,
      name: req.title,
      image: req.image,
      url: req.url,
      section: req.section as Section,
      extra: req.series ? { seriesId: req.series.id, seriesName: req.series.name, seriesImage: req.series.image } : null,
    });
    setAsk(null);
    setPlay(req);
  };

  /** Propose « Reprendre / Recommencer » si une position est enregistrée. */
  const startPlay = (req: PlayRequest) => {
    const h = req.live ? undefined : findHistory(playlist.id, req.key);
    if (h && h.position > 30 && !isFinished(h)) setAsk({ req, entry: h });
    else launch({ ...req, startAt: 0 });
  };

  /** Reprise depuis « Reprendre » : pour un épisode, on recharge la série pour enchaîner la suite. */
  const resumeEntry = async (h: HistoryEntry) => {
    const base: PlayRequest = { key: h.key, title: h.name, url: h.url, image: h.image, section: h.section, live: h.section === "live" };
    if (h.section === "live") return startPlay({ ...base, streamId: h.key.replace(/^live:/, "") });
    if (h.extra?.seriesId && playlist.kind === "xtream") {
      try {
        const reqs = await seriesRequests(playlist, { id: h.extra.seriesId, name: h.extra.seriesName ?? "", image: h.extra.seriesImage });
        const found = reqs.find((r) => r.key === h.key);
        if (found) return startPlay(found);
      } catch {
        /* on lance quand même l'épisode seul */
      }
    }
    startPlay(base);
  };

  const open = (it: Item) => {
    if (it.section === "live" || (playlist.kind === "m3u" && it.url)) {
      startPlay({
        key: it.key,
        title: it.name,
        url: it.url!,
        image: it.image,
        section: it.section,
        live: it.section === "live",
        streamId: it.section === "live" && playlist.kind === "xtream" ? it.id : undefined,
      });
    } else setSelected(it);
  };

  const prefs = getPlaylistPrefs(playlist.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hiddenCats = useMemo(() => (catalog ? hiddenCategories(catalog, prefs.hidden) : []), [catalog, prefs.hidden]);

  const { rows, hero, total } = useMemo(() => {
    if (!catalog) return { rows: [], hero: null, total: 0 };
    const hidden = new Set(hiddenCats);
    const visible = catalog.items.filter((i) => !hidden.has(i.categoryId));
    const words = norm(query).split(" ").filter(Boolean);
    if (words.length) {
      // Recherche dans tout le catalogue : films, séries et chaînes, tous les mots doivent figurer.
      const found = visible.filter((i) => {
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
    const items = visible.filter((i) => i.section === tab);
    const byCat = new Map<string, Item[]>();
    for (const it of items) {
      const list = byCat.get(it.categoryId);
      if (list) list.push(it);
      else byCat.set(it.categoryId, [it]);
    }
    const pinRank = new Map(prefs.pinned.map((id, i) => [id, i]));
    const rows = catalog.categories
      .filter((c) => c.section === tab && byCat.has(c.id))
      .map((c, i) => ({ id: c.id, name: `${pinRank.has(c.id) ? "📌 " : ""}${c.name}`, items: byCat.get(c.id)!, rank: pinRank.get(c.id) ?? 10_000 + i }))
      .sort((a, b) => a.rank - b.rank);
    const heroPool = items.filter((i) => i.image).slice(0, 40);
    const hero = heroPool.length ? heroPool[Math.floor(Math.random() * heroPool.length)] : null;
    return { rows, hero, total: items.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, tab, query, version]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const history = useMemo(() => getHistory(playlist.id).filter((h) => !(h.section === "movie" && isFinished(h))), [playlist.id, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const userLists = useMemo(() => getLists(playlist.id), [playlist.id, version]);

  const loadEpg = useCallback(
    () => (play?.streamId && playlist.kind === "xtream" ? loadShortEpg(playlist, play.streamId) : Promise.resolve([])),
    [play?.streamId, playlist],
  );

  if (error)
    return (
      <main className="page">
        <h2>Impossible de charger « {playlist.name} »</h2>
        <p className="error">{error.message}</p>
        {error instanceof CorsError && (
          <p className="hint">
            Le plus souvent, c'est passager : le fournisseur TV limite les connexions trop nombreuses. Patiente quelques minutes puis réessaie.
          </p>
        )}
        <button className="primary" onClick={() => loadCatalog(playlist, true).then(setCatalog, setError)}>
          Réessayer
        </button>
      </main>
    );

  if (!catalog) return <div className="center-msg">Chargement du catalogue…</div>;

  const sheet = sheets.at(-1);
  /** Depuis une fiche : on empile, sauf en M3U où un titre se lance directement. */
  const openRelated = (it: Item) => (playlist.kind === "m3u" ? open(it) : pushSheet({ item: it }));

  const histItems: Item[] = history.map((h) => ({
    key: h.key,
    section: h.section,
    id: h.key,
    name: h.extra?.seriesName ? h.name.replace(`${h.extra.seriesName} · `, "") : h.name,
    image: h.image,
    categoryId: "",
    url: h.url,
  }));

  return (
    <main className="browse">
      {relayDown && (
        <div className="banner">
          Le relais (ton PC à la maison) ne répond pas : il est peut-être éteint, en veille ou hors ligne. Les films ne pourront pas se lancer.
          <button className="ghost" onClick={checkRelay}>Revérifier</button>
        </div>
      )}

      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id && !ideas ? "on" : ""} onClick={() => { goHome(); setTab(t.id); }}>
            {t.label}
          </button>
        ))}
        <button className={ideas ? "on" : ""} onClick={() => ideas || openPage(IDEAS_HASH)}>Que regarder ?</button>
        <button className="ghost small" onClick={() => setManaging(true)} title="Choisir les sources et catégories affichées">
          Sources
        </button>
        <button className="ghost small" onClick={() => setManagingLists(true)} title="Créer, renommer, supprimer des listes">
          Listes
        </button>
        <input className="search" type="search" placeholder="Rechercher films, séries, chaînes…" value={query} onChange={(e) => { goHome(); setQuery(e.target.value); }} />
      </nav>

      {category && (
        <CategoryGrid key={category.id} title={category.name} items={categoryItems} onOpen={open} onBack={leavePage} />
      )}

      {ideas && <Ideas playlist={playlist} catalog={catalog} hidden={hiddenCats} onOpen={open} onBack={leavePage} />}

      <div hidden={!!category || ideas}>
        {hero && (
          <section className="hero" style={{ backgroundImage: `url("${imageSrc(hero.image!)}")` }}>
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

        {!query && histItems.length > 0 && (
          <Row
            title="Reprendre"
            items={histItems}
            caption={(it) => history.find((h) => h.key === it.key)?.extra?.seriesName}
            progress={(it) => {
              const h = history.find((x) => x.key === it.key);
              return h?.duration ? h.position / h.duration : undefined;
            }}
            onOpen={(it) => {
              const h = history.find((x) => x.key === it.key);
              if (h) void resumeEntry(h);
            }}
            onRemove={(it) => removeHistory(playlist.id, it.key)}
            removeLabel="Retirer de l'historique"
            action={{
              label: "Tout effacer",
              run: () => {
                if (window.confirm("Effacer tout l'historique « Reprendre » de cet abonnement ?")) clearHistory(playlist.id);
              },
            }}
          />
        )}

        {!query &&
          userLists
            .filter((l) => l.items.length > 0)
            .map((l) => (
              <Row
                key={l.id}
                title={l.name}
                items={l.items}
                onOpen={open}
                onRemove={(it) => setInList(playlist.id, l.id, it, false)}
                removeLabel={`Retirer de « ${l.name} »`}
                action={{ label: "Gérer", run: () => setManagingLists(true) }}
              />
            ))}

        {rows.slice(0, rowsShown).map((r) => (
          <Row key={r.id} title={r.name} items={r.items} onOpen={open} onTitle={query.trim() ? undefined : () => openCategory(r.id)} />
        ))}
        {rows.length > rowsShown && (
          <div className="more">
            <button className="ghost" onClick={() => setRowsShown((n) => n + PAGE)}>
              Afficher plus de catégories ({rows.length - rowsShown})
            </button>
          </div>
        )}
        {total === 0 && <p className="center-msg">{query.trim() ? `Aucun résultat pour « ${query.trim()} ».` : hiddenCats.length ? "Rien ici : tout est masqué dans « Sources »." : "Rien dans cette section."}</p>}
      </div>

      {sheet && "person" in sheet && (
        <Person
          key={`person:${sheets.length}`}
          id={sheet.person}
          catalog={catalog}
          hidden={hiddenCats}
          lang={sheet.lang}
          onItem={openRelated}
          onBack={popSheet}
          onClose={() => setSelected(null)}
        />
      )}
      {sheet && "item" in sheet && (
        <Detail
          key={`item:${sheets.length}:${sheet.item.key}`}
          playlist={playlist}
          item={sheet.item}
          catalog={catalog}
          hidden={hiddenCats}
          onClose={() => setSelected(null)}
          onBack={sheets.length > 1 ? popSheet : undefined}
          onPerson={(id) => pushSheet({ person: id, lang: itemLang(catalog, sheet.item) })}
          onItem={openRelated}
          onPlay={(req) => startPlay(req)}
          lists={{ count: listsContaining(playlist.id, sheet.item.key).length, open: () => setPicking(sheet.item) }}
        />
      )}

      {managing && (
        <Categories
          catalog={catalog}
          prefs={prefs}
          initialSection={tab}
          onSave={(p) => savePlaylistPrefs(playlist.id, p)}
          onClose={() => setManaging(false)}
        />
      )}

      {ask && (
        <div className="modal center" onClick={() => setAsk(null)}>
          <div className="tracks-card goto-card" onClick={(e) => e.stopPropagation()}>
            <h4>{ask.req.title}</h4>
            <p className="hint">
              Arrêté à {fmtMin(ask.entry.position)}
              {ask.entry.duration ? ` sur ${fmtMin(ask.entry.duration)}` : ""}.
            </p>
            {ask.entry.duration ? (
              <span className="card-progress inline">
                <span style={{ width: `${(ask.entry.position / ask.entry.duration) * 100}%` }} />
              </span>
            ) : null}
            <div className="tracks-actions">
              <button className="ghost" onClick={() => launch({ ...ask.req, startAt: 0 })}>Recommencer</button>
              <button className="primary" onClick={() => launch({ ...ask.req, startAt: ask.entry.position })}>Reprendre</button>
            </div>
          </div>
        </div>
      )}

      {opinion && (
        <div className="modal center" onClick={() => setOpinion(null)}>
          <div className="tracks-card goto-card" onClick={(e) => e.stopPropagation()}>
            <h4>Tu as aimé « {parseTitle(opinion.name).title} » ?</h4>
            <p className="hint">Ton avis sert à te proposer de meilleures idées.</p>
            <div className="tracks-actions">
              <Rate item={opinion} onDone={() => setOpinion(null)} />
            </div>
            <div className="tracks-actions">
              <button className="ghost" onClick={() => setOpinion(null)}>Plus tard</button>
            </div>
          </div>
        </div>
      )}

      {play && (
        <Player
          key={play.key}
          request={play}
          onClose={() => setPlay(null)}
          onProgress={(pos, dur) => savePosition(playlist.id, play.key, pos, dur)}
          onNext={(next) => launch({ ...next, startAt: 0 })}
          loadEpg={play.live ? loadEpg : undefined}
          favorite={
            play.live
              ? {
                  on: listsContaining(playlist.id, play.key).length > 0,
                  toggle: () => {
                    const it = catalog.items.find((i) => i.key === play.key);
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
                    if (it) setPicking(it);
                  },
                }
              : undefined
          }
        />
      )}

      {picking && <ListPicker playlistId={playlist.id} item={picking} onClose={() => setPicking(null)} />}
      {managingLists && <ListManager playlistId={playlist.id} onClose={() => setManagingLists(false)} />}
    </main>
  );
}

/* Compteur de version pour useSyncExternalStore (incrémenté à chaque changement de la bibliothèque). */
let libVersion = 0;
subscribe(() => {
  libVersion++;
});

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Catalog, Item, Playlist } from "../lib/types";
import { loadMovieInfo, loadSeriesEpisodes, type RichInfo } from "../lib/xtream";
import { findHistory, isFinished, subscribe } from "../lib/library";
import { itemLang, parseTitle } from "../lib/titles";
import { imageSrc } from "../lib/relay";
import { tmdbTitle, type TmdbDetails } from "../lib/tmdb";
import { CastStrip, matchTitles, TmdbCredit } from "./People";
import Card from "./Card";
import Rate from "./Rate";
import type { PlayRequest } from "./Player";

interface Props {
  playlist: Playlist;
  item: Item;
  catalog: Catalog;
  hidden: string[];
  onClose: () => void;
  /** Présent si on vient d'une autre fiche (acteur, recommandation). */
  onBack?: () => void;
  onPerson: (id: number) => void;
  onItem: (it: Item) => void;
  onPlay: (req: PlayRequest) => void;
  lists: { count: number; open: () => void };
}

let v = 0;
subscribe(() => {
  v++;
});

export default function Detail({ playlist, item, catalog, hidden, onClose, onBack, onPerson, onItem, onPlay, lists }: Props) {
  const [info, setInfo] = useState<RichInfo>({});
  const [episodes, setEpisodes] = useState<PlayRequest[] | null>(null);
  const [epMeta, setEpMeta] = useState<Map<string, { season: number; num: number; plot?: string; duration?: string; title: string }>>(new Map());
  const [season, setSeason] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trailer, setTrailer] = useState(false);
  const [infoReady, setInfoReady] = useState(playlist.kind !== "xtream");
  const [tmdb, setTmdb] = useState<TmdbDetails | null>(null);
  useSyncExternalStore(subscribe, () => v, () => v);

  useEffect(() => {
    if (playlist.kind !== "xtream") return;
    if (item.section === "movie") loadMovieInfo(playlist, item.id).then(setInfo).catch(() => {}).finally(() => setInfoReady(true));
    if (item.section === "series")
      loadSeriesEpisodes(playlist, item.id)
        .then((r) => {
          const series = { id: item.id, name: item.name, image: item.image };
          const reqs: PlayRequest[] = r.episodes.map((e) => ({
            key: `ep:${e.id}`,
            title: `${item.name} · S${e.season}E${e.num} ${e.title}`,
            url: e.url,
            image: item.image,
            section: "series",
            series,
          }));
          for (let i = 0; i < reqs.length; i++) reqs[i].next = reqs[i + 1] ?? null;
          setEpMeta(new Map(r.episodes.map((e) => [`ep:${e.id}`, { season: e.season, num: e.num, plot: e.plot, duration: e.duration, title: e.title }])));
          setEpisodes(reqs);
          // Saison de reprise : celle du dernier épisode commencé, sinon la première.
          const last = reqs.find((q) => findHistory(playlist.id, q.key));
          setSeason((last && r.episodes.find((e) => `ep:${e.id}` === last.key)?.season) ?? r.episodes[0]?.season ?? null);
          setInfo({ ...r.info, plot: r.plot ?? r.info.plot, image: r.backdrop ?? r.info.image });
        })
        .catch((e) => setError((e as Error).message))
        .finally(() => setInfoReady(true));
  }, [playlist, item]);

  // Acteurs et recommandations ; sans réponse, la fiche garde simplement les noms du fournisseur.
  useEffect(() => {
    if (!infoReady) return;
    let live = true;
    const p = parseTitle(item.name);
    const year = p.year ?? (Number(item.year ?? info.released?.match(/(?:19|20)\d{2}/)?.[0]) || undefined);
    tmdbTitle({ type: item.section === "series" ? "tv" : "movie", id: info.tmdbId ?? item.tmdbId, title: p.title, year }).then(
      (d) => live && setTmdb(d),
      (e) => console.warn("[tmdb]", e),
    );
    return () => {
      live = false;
    };
  }, [infoReady, info, item]);

  const related = useMemo(
    () => (tmdb ? matchTitles(catalog, tmdb.related, new Set(hidden), itemLang(catalog, item)).found.filter((i) => i.key !== item.key).slice(0, 20) : []),
    [tmdb, catalog, hidden, item],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (trailer ? setTrailer(false) : onClose());
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, trailer]);

  const seasons = useMemo(() => [...new Set([...epMeta.values()].map((e) => e.season))], [epMeta]);
  const bg = info.image || item.image;

  /** Prochain épisode à regarder : celui en cours, sinon le suivant du dernier terminé. */
  const nextUp = useMemo(() => {
    if (!episodes) return null;
    let lastIdx = -1;
    let lastAt = "";
    episodes.forEach((q, i) => {
      const h = findHistory(playlist.id, q.key);
      if (h && h.updated_at > lastAt) {
        lastAt = h.updated_at;
        lastIdx = i;
      }
    });
    if (lastIdx < 0) return episodes[0] ?? null;
    const h = findHistory(playlist.id, episodes[lastIdx].key)!;
    return isFinished(h) ? episodes[lastIdx + 1] ?? null : episodes[lastIdx];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodes, playlist.id, v]);

  const meta = [item.year ?? info.released?.slice(0, 4), info.genre, info.duration, (info.rating ?? item.rating) && `★ ${info.rating ?? item.rating}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        {onBack && <button className="ghost small modal-back" onClick={onBack}>‹ Retour</button>}
        <div className="modal-hero" style={bg ? { backgroundImage: `url("${imageSrc(bg)}")` } : undefined}>
          <div className="hero-shade">
            <h2>{item.name}</h2>
            {meta && <p className="meta">{meta}</p>}
            <div className="row-actions">
              {item.section === "movie" && item.url && (
                <button className="primary" onClick={() => onPlay({ key: item.key, title: item.name, url: item.url!, image: item.image, section: "movie" })}>
                  ▶ Lecture
                </button>
              )}
              {item.section === "series" && nextUp && (
                <button className="primary" onClick={() => onPlay(nextUp)}>
                  ▶ {epMeta.get(nextUp.key) ? `S${epMeta.get(nextUp.key)!.season} E${epMeta.get(nextUp.key)!.num}` : "Lecture"}
                </button>
              )}
              <button className="ghost" onClick={lists.open}>
                {lists.count ? `✓ Dans ${lists.count} liste${lists.count > 1 ? "s" : ""}` : "+ Listes"}
              </button>
              {info.trailer && (
                <button className="ghost" onClick={() => setTrailer(true)}>
                  ▶ Bande-annonce
                </button>
              )}
              {item.section !== "live" && <Rate item={item} tmdbId={tmdb?.id} />}
            </div>
          </div>
        </div>
        <div className="modal-body">
          {(info.plot || item.plot) && <p>{info.plot || item.plot}</p>}
          {((info.cast && !tmdb?.cast.length) || info.director || info.country) && (
            <dl className="credits">
              {info.director && (
                <>
                  <dt>Réalisation</dt>
                  <dd>{info.director}</dd>
                </>
              )}
              {info.cast && !tmdb?.cast.length && (
                <>
                  <dt>Avec</dt>
                  <dd>{info.cast}</dd>
                </>
              )}
              {info.country && (
                <>
                  <dt>Pays</dt>
                  <dd>{info.country}</dd>
                </>
              )}
            </dl>
          )}
          {error && <p className="error">{error}</p>}
          {item.section === "series" && !episodes && !error && <p>Chargement des épisodes…</p>}
          {episodes && (
            <>
              <div className="seasons">
                {seasons.map((s) => (
                  <button key={s} className={s === season ? "on" : ""} onClick={() => setSeason(s)}>
                    Saison {s}
                  </button>
                ))}
              </div>
              <ol className="episodes">
                {episodes
                  .filter((q) => epMeta.get(q.key)?.season === season)
                  .map((q) => {
                    const m = epMeta.get(q.key)!;
                    const h = findHistory(playlist.id, q.key);
                    const done = h && isFinished(h);
                    const pct = h?.duration ? Math.min(100, (h.position / h.duration) * 100) : 0;
                    return (
                      <li key={q.key} onClick={() => onPlay(q)} className={done ? "seen" : ""}>
                        <span className="ep-num">{done ? "✓" : m.num}</span>
                        <div>
                          <strong>{m.title}</strong>
                          {m.plot && <p>{m.plot}</p>}
                          {pct > 0 && !done && (
                            <span className="card-progress inline">
                              <span style={{ width: `${pct}%` }} />
                            </span>
                          )}
                        </div>
                        {m.duration && <small>{m.duration}</small>}
                      </li>
                    );
                  })}
              </ol>
            </>
          )}
          {!!tmdb?.cast.length && <CastStrip cast={tmdb.cast} onPerson={onPerson} />}
          {related.length > 0 && (
            <section>
              <h3>Vous aimerez aussi</h3>
              <div className="strip">
                {related.map((it) => (
                  <Card key={it.key} item={it} onOpen={onItem} />
                ))}
              </div>
            </section>
          )}
          {tmdb && <TmdbCredit />}
        </div>
      </div>

      {trailer && info.trailer && (
        <div className="modal center trailer" onClick={(e) => (e.stopPropagation(), setTrailer(false))}>
          <div className="trailer-box" onClick={(e) => e.stopPropagation()}>
            <button className="close" onClick={() => setTrailer(false)} aria-label="Fermer">✕</button>
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${info.trailer}?autoplay=1`}
              title="Bande-annonce"
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
            />
          </div>
        </div>
      )}
    </div>
  );
}

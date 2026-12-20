import { useEffect, useMemo, useState } from "react";
import type { Episode, Item, Playlist } from "../lib/types";
import { loadMovieInfo, loadSeriesEpisodes } from "../lib/xtream";
import type { PlayRequest } from "./Player";

interface Props {
  playlist: Playlist;
  item: Item;
  onClose: () => void;
  onPlay: (req: PlayRequest) => void;
}

export default function Detail({ playlist, item, onClose, onPlay }: Props) {
  const [info, setInfo] = useState<{ plot?: string; image?: string; duration?: string; genre?: string }>({});
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (playlist.kind !== "xtream") return;
    if (item.section === "movie") loadMovieInfo(playlist, item.id).then(setInfo).catch(() => {});
    if (item.section === "series")
      loadSeriesEpisodes(playlist, item.id)
        .then((r) => {
          setEpisodes(r.episodes);
          setSeason(r.episodes[0]?.season ?? null);
          setInfo({ plot: r.plot, image: r.backdrop });
        })
        .catch((e) => setError((e as Error).message));
  }, [playlist, item]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const seasons = useMemo(() => [...new Set((episodes ?? []).map((e) => e.season))], [episodes]);
  const bg = info.image || item.image;

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <div className="modal-hero" style={bg ? { backgroundImage: `url("${bg}")` } : undefined}>
          <div className="hero-shade">
            <h2>{item.name}</h2>
            <p className="meta">
              {[item.year, info.genre, info.duration, item.rating && `★ ${item.rating}`].filter(Boolean).join(" · ")}
            </p>
            {item.section === "movie" && item.url && (
              <button
                className="primary"
                onClick={() => onPlay({ key: item.key, title: item.name, url: item.url!, image: item.image, section: "movie" })}
              >
                ▶ Lecture
              </button>
            )}
          </div>
        </div>
        <div className="modal-body">
          {(info.plot || item.plot) && <p>{info.plot || item.plot}</p>}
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
                  .filter((e) => e.season === season)
                  .map((e) => (
                    <li
                      key={e.id}
                      onClick={() =>
                        onPlay({
                          key: `ep:${e.id}`,
                          title: `${item.name} · S${e.season}E${e.num} ${e.title}`,
                          url: e.url,
                          image: item.image,
                          section: "series",
                        })
                      }
                    >
                      <span className="ep-num">{e.num}</span>
                      <div>
                        <strong>{e.title}</strong>
                        {e.plot && <p>{e.plot}</p>}
                      </div>
                      {e.duration && <small>{e.duration}</small>}
                    </li>
                  ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

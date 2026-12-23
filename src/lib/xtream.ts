import { iptvFetch, needsRelay } from "./relay";
import type { Catalog, Category, Episode, Item, Playlist } from "./types";

export class CorsError extends Error {
  constructor(server: string) {
    super(
      `Le serveur ${server} refuse les requêtes venant d'un site web (CORS) ou est injoignable. ` +
        `Sans en-tête Access-Control-Allow-Origin, aucun lecteur web sans serveur ne peut lire ce catalogue.`,
    );
    this.name = "CorsError";
  }
}

export function normalizeServer(server: string): string {
  let s = server.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}

function creds(p: Playlist) {
  if (!p.server || !p.username || !p.password) throw new Error("Playlist Xtream incomplète");
  return { server: normalizeServer(p.server), u: encodeURIComponent(p.username), pw: encodeURIComponent(p.password) };
}

async function api<T>(p: Playlist, action?: string, extra: Record<string, string> = {}): Promise<T> {
  const { server, u, pw } = creds(p);
  const qs = new URLSearchParams({ ...(action ? { action } : {}), ...extra });
  const url = `${server}/player_api.php?username=${u}&password=${pw}${qs.toString() ? `&${qs}` : ""}`;
  let res: Response;
  try {
    res = await iptvFetch(url);
  } catch (e) {
    if (needsRelay(url)) throw e;
    throw new CorsError(server);
  }
  if (!res.ok) throw new Error(`Erreur serveur IPTV (${res.status})`);
  return (await res.json()) as T;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = Record<string, any>;
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v : []);
const tmdbId = (r: Raw) => Number(r.tmdb_id || r.tmdb) || undefined;
const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v));

export async function checkAccount(p: Playlist): Promise<{ status?: string; exp?: string }> {
  const r = await api<Raw>(p);
  const ui = r?.user_info ?? {};
  if (ui.auth === 0) throw new Error("Identifiants refusés par le serveur IPTV");
  return { status: str(ui.status), exp: ui.exp_date ? new Date(Number(ui.exp_date) * 1000).toLocaleDateString("fr-FR") : undefined };
}

export async function loadXtreamCatalog(p: Playlist): Promise<Catalog> {
  const { server, u, pw } = creds(p);
  const [lc, ls, vc, vs, sc, ss] = await Promise.all([
    api<Raw[]>(p, "get_live_categories"),
    api<Raw[]>(p, "get_live_streams"),
    api<Raw[]>(p, "get_vod_categories"),
    api<Raw[]>(p, "get_vod_streams"),
    api<Raw[]>(p, "get_series_categories"),
    api<Raw[]>(p, "get_series"),
  ]);
  const categories: Category[] = [
    ...arr(lc).map((c) => ({ id: `live:${c.category_id}`, name: str(c.category_name) ?? "?", section: "live" as const })),
    ...arr(vc).map((c) => ({ id: `movie:${c.category_id}`, name: str(c.category_name) ?? "?", section: "movie" as const })),
    ...arr(sc).map((c) => ({ id: `series:${c.category_id}`, name: str(c.category_name) ?? "?", section: "series" as const })),
  ];
  const items: Item[] = [
    ...arr(ls).map((s) => ({
      key: `live:${s.stream_id}`,
      section: "live" as const,
      id: String(s.stream_id),
      name: str(s.name) ?? "",
      image: str(s.stream_icon) || undefined,
      categoryId: `live:${s.category_id}`,
      url: `${server}/live/${u}/${pw}/${s.stream_id}.ts`,
    })),
    ...arr(vs).map((s) => ({
      key: `movie:${s.stream_id}`,
      section: "movie" as const,
      id: String(s.stream_id),
      name: str(s.name) ?? "",
      image: str(s.stream_icon) || undefined,
      categoryId: `movie:${s.category_id}`,
      rating: str(s.rating) || undefined,
      year: str(s.year) || undefined,
      tmdbId: tmdbId(s),
      url: `${server}/movie/${u}/${pw}/${s.stream_id}.${s.container_extension || "mp4"}`,
    })),
    ...arr(ss).map((s) => ({
      key: `series:${s.series_id}`,
      section: "series" as const,
      id: String(s.series_id),
      name: str(s.name) ?? "",
      image: str(s.cover) || undefined,
      categoryId: `series:${s.category_id}`,
      plot: str(s.plot) || undefined,
      rating: str(s.rating) || undefined,
      year: str(s.releaseDate)?.slice(0, 4) || str(s.year) || undefined,
      tmdbId: tmdbId(s),
    })),
  ];
  return { categories, items };
}

export interface RichInfo {
  plot?: string;
  image?: string;
  duration?: string;
  genre?: string;
  cast?: string;
  director?: string;
  country?: string;
  released?: string;
  rating?: string;
  trailer?: string; // identifiant YouTube
  tmdbId?: number;
}

/** Extrait un identifiant YouTube d'un champ « youtube_trailer » (id seul ou URL). */
function youtubeId(v: unknown): string | undefined {
  const s = str(v)?.trim();
  if (!s) return undefined;
  const m = s.match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(s) ? s : undefined;
}

function richInfo(i: Raw): RichInfo {
  const rating = Number(i.rating ?? i.rating_5based);
  return {
    plot: str(i.plot ?? i.description),
    image: str(i.backdrop_path?.[0] ?? i.movie_image ?? i.cover),
    duration: str(i.duration),
    genre: str(i.genre),
    cast: str(i.cast ?? i.actors),
    director: str(i.director),
    country: str(i.country),
    released: str(i.releasedate ?? i.releaseDate ?? i.release_date),
    rating: Number.isFinite(rating) && rating > 0 ? rating.toFixed(1).replace(".", ",") : undefined,
    trailer: youtubeId(i.youtube_trailer ?? i.trailer),
    tmdbId: tmdbId(i),
  };
}

export async function loadMovieInfo(p: Playlist, id: string): Promise<RichInfo> {
  const r = await api<Raw>(p, "get_vod_info", { vod_id: id });
  return richInfo(r?.info ?? {});
}

export async function loadSeriesEpisodes(p: Playlist, seriesId: string): Promise<{ episodes: Episode[]; backdrop?: string; plot?: string; info: RichInfo }> {
  const { server, u, pw } = creds(p);
  const r = await api<Raw>(p, "get_series_info", { series_id: seriesId });
  const episodes: Episode[] = [];
  const bySeason = r?.episodes ?? {};
  for (const season of Object.keys(bySeason)) {
    for (const e of arr(bySeason[season])) {
      episodes.push({
        id: String(e.id),
        title: str(e.title) ?? `Épisode ${e.episode_num}`,
        season: Number(e.season ?? season),
        num: Number(e.episode_num ?? 0),
        plot: str(e.info?.plot),
        duration: str(e.info?.duration),
        image: str(e.info?.movie_image),
        url: `${server}/series/${u}/${pw}/${e.id}.${e.container_extension || "mp4"}`,
      });
    }
  }
  episodes.sort((a, b) => a.season - b.season || a.num - b.num);
  return { episodes, backdrop: str(r?.info?.backdrop_path?.[0]), plot: str(r?.info?.plot), info: richInfo(r?.info ?? {}) };
}

/* ------------------------------------------------------------------ guide TV */

export interface EpgEntry {
  title: string;
  start: number; // ms
  end: number; // ms
  description?: string;
}

const b64 = (v: unknown): string => {
  const s = str(v) ?? "";
  try {
    const bin = atob(s);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return s;
  }
};

/** Programme en cours et suivants d'une chaîne (si le fournisseur publie un guide). */
export async function loadShortEpg(p: Playlist, streamId: string, limit = 3): Promise<EpgEntry[]> {
  const r = await api<Raw>(p, "get_short_epg", { stream_id: streamId, limit: String(limit) });
  const now = Date.now();
  return arr(r?.epg_listings)
    .map((e) => ({
      title: b64(e.title).trim(),
      description: b64(e.description).trim() || undefined,
      start: Number(e.start_timestamp) * 1000 || Date.parse(String(e.start).replace(" ", "T")),
      end: Number(e.stop_timestamp) * 1000 || Date.parse(String(e.end ?? e.stop).replace(" ", "T")),
    }))
    .filter((e) => e.title && Number.isFinite(e.end) && e.end > now)
    .sort((a, b) => a.start - b.start);
}

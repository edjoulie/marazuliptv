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
    res = await fetch(url, { referrerPolicy: "no-referrer" });
  } catch {
    throw new CorsError(server);
  }
  if (!res.ok) throw new Error(`Erreur serveur IPTV (${res.status})`);
  return (await res.json()) as T;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = Record<string, any>;
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v : []);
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
      url: `${server}/live/${u}/${pw}/${s.stream_id}.m3u8`,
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
    })),
  ];
  return { categories, items };
}

export async function loadMovieInfo(p: Playlist, id: string): Promise<{ plot?: string; image?: string; duration?: string; genre?: string }> {
  const r = await api<Raw>(p, "get_vod_info", { vod_id: id });
  const i = r?.info ?? {};
  return {
    plot: str(i.plot ?? i.description),
    image: str(i.backdrop_path?.[0] ?? i.movie_image),
    duration: str(i.duration),
    genre: str(i.genre),
  };
}

export async function loadSeriesEpisodes(p: Playlist, seriesId: string): Promise<{ episodes: Episode[]; backdrop?: string; plot?: string }> {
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
  return { episodes, backdrop: str(r?.info?.backdrop_path?.[0]), plot: str(r?.info?.plot) };
}

import { supabase } from "./supabase";
import { parseM3U } from "./m3u";
import { loadXtreamCatalog, CorsError } from "./xtream";
import type { Catalog, Playlist, TrackPrefs } from "./types";

/* ---------- Playlists (Supabase, protected by RLS) ---------- */

export async function listPlaylists(): Promise<Playlist[]> {
  const { data, error } = await supabase.from("playlists").select("*").order("created_at");
  if (error) throw error;
  return data as Playlist[];
}

export async function savePlaylist(p: Partial<Playlist>): Promise<void> {
  const row = {
    name: p.name,
    kind: p.kind,
    server: p.server ?? null,
    username: p.username ?? null,
    password: p.password ?? null,
    m3u_url: p.m3u_url ?? null,
  };
  const q = p.id ? supabase.from("playlists").update(row).eq("id", p.id) : supabase.from("playlists").insert(row);
  const { error } = await q;
  if (error) throw error;
}

export async function deletePlaylist(id: string): Promise<void> {
  const { error } = await supabase.from("playlists").delete().eq("id", id);
  if (error) throw error;
}

/* ---------- Catalog (in-memory cache per playlist) ---------- */

const cache = new Map<string, Promise<Catalog>>();

export function loadCatalog(p: Playlist, force = false): Promise<Catalog> {
  if (!force && cache.has(p.id)) return cache.get(p.id)!;
  const job = (async () => {
    if (p.kind === "xtream") return loadXtreamCatalog(p);
    if (!p.m3u_url) throw new Error("URL M3U manquante");
    let res: Response;
    try {
      res = await fetch(p.m3u_url, { referrerPolicy: "no-referrer" });
    } catch {
      throw new CorsError(new URL(p.m3u_url).host);
    }
    if (!res.ok) throw new Error(`Erreur au téléchargement de la playlist (${res.status})`);
    return parseM3U(await res.text());
  })();
  cache.set(p.id, job);
  job.catch(() => cache.delete(p.id));
  return job;
}

/* ---------- Track preferences (Supabase, synced across devices) ---------- */

const PREFS_KEY = "mz.prefs";

export async function getPrefs(): Promise<TrackPrefs> {
  const local = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as TrackPrefs | null;
  try {
    const { data } = await supabase.from("preferences").select("audio_lang, subtitle_lang").maybeSingle();
    if (data) {
      localStorage.setItem(PREFS_KEY, JSON.stringify(data));
      return data as TrackPrefs;
    }
  } catch {
    /* offline: fall back to local */
  }
  return local ?? { audio_lang: null, subtitle_lang: null };
}

export async function setPrefs(patch: Partial<TrackPrefs>): Promise<void> {
  const current = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") ?? { audio_lang: null, subtitle_lang: null };
  const next = { ...current, ...patch };
  localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  await supabase.from("preferences").upsert({ user_id: u.user.id, ...next });
}

/* ---------- Continue watching (local to the browser) ---------- */

export interface HistoryEntry {
  key: string;
  playlistId: string;
  name: string;
  image?: string;
  url: string;
  section: string;
  at: number;
}

const HIST_KEY = "mz.history";

export function getHistory(playlistId: string): HistoryEntry[] {
  try {
    const all = JSON.parse(localStorage.getItem(HIST_KEY) ?? "[]") as HistoryEntry[];
    return all.filter((h) => h.playlistId === playlistId).sort((a, b) => b.at - a.at).slice(0, 20);
  } catch {
    return [];
  }
}

export function pushHistory(e: Omit<HistoryEntry, "at">): void {
  try {
    const all = (JSON.parse(localStorage.getItem(HIST_KEY) ?? "[]") as HistoryEntry[]).filter(
      (h) => !(h.key === e.key && h.playlistId === e.playlistId),
    );
    all.unshift({ ...e, at: Date.now() });
    localStorage.setItem(HIST_KEY, JSON.stringify(all.slice(0, 100)));
  } catch {
    /* storage full or blocked */
  }
}

export function removeHistory(playlistId: string, key: string): void {
  try {
    const all = (JSON.parse(localStorage.getItem(HIST_KEY) ?? "[]") as HistoryEntry[]).filter(
      (h) => !(h.key === key && h.playlistId === playlistId),
    );
    localStorage.setItem(HIST_KEY, JSON.stringify(all));
    localStorage.removeItem(`mz.resume.${key}`);
  } catch {
    /* ignore */
  }
}

export function clearHistory(playlistId: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(HIST_KEY) ?? "[]") as HistoryEntry[];
    for (const h of all) if (h.playlistId === playlistId) localStorage.removeItem(`mz.resume.${h.key}`);
    localStorage.setItem(HIST_KEY, JSON.stringify(all.filter((h) => h.playlistId !== playlistId)));
  } catch {
    /* ignore */
  }
}

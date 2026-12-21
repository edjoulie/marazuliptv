/**
 * Données personnelles synchronisées entre appareils (Supabase, protégées par RLS) :
 * historique « Reprendre » avec position, « Ma liste », catégories masquées / épinglées.
 * Un cache en mémoire permet un affichage immédiat ; les écritures partent en arrière-plan.
 */
import { supabase } from "./supabase";
import type { Item, Section } from "./types";

export interface HistoryEntry {
  key: string;
  name: string;
  image?: string;
  url: string;
  section: Section;
  position: number;
  duration?: number;
  /** Pour un épisode : la série d'origine, afin de retrouver l'épisode suivant. */
  extra?: { seriesId?: string; seriesName?: string; seriesImage?: string } | null;
  updated_at: string;
}

export interface PlaylistPrefs {
  hidden: string[];
  pinned: string[];
}

const histories = new Map<string, HistoryEntry[]>();
const favorites = new Map<string, Item[]>();
const prefs = new Map<string, PlaylistPrefs>();
const listeners = new Set<() => void>();

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((f) => f());
const warn = (what: string) => (e: unknown) => console.warn(`[library] ${what}`, e);

/* ------------------------------------------------------------------ chargement */

export async function loadLibrary(playlistId: string): Promise<void> {
  const [h, f, p] = await Promise.all([
    supabase
      .from("watch_history")
      .select("key,name,image,url,section,position,duration,extra,updated_at")
      .eq("playlist_id", playlistId)
      .order("updated_at", { ascending: false })
      .limit(60),
    supabase.from("favorites").select("item,created_at").eq("playlist_id", playlistId).order("created_at", { ascending: false }),
    supabase.from("playlist_prefs").select("hidden,pinned").eq("playlist_id", playlistId).maybeSingle(),
  ]);
  if (!h.error) histories.set(playlistId, (h.data ?? []) as HistoryEntry[]);
  if (!f.error) favorites.set(playlistId, (f.data ?? []).map((r) => r.item as Item));
  if (!p.error) prefs.set(playlistId, (p.data as PlaylistPrefs | null) ?? { hidden: [], pinned: [] });
  await migrateLocalHistory(playlistId);
  emit();
}

/** Reprend une seule fois l'ancien historique stocké dans ce navigateur. */
async function migrateLocalHistory(playlistId: string): Promise<void> {
  const flag = `mz.migrated.${playlistId}`;
  if (localStorage.getItem(flag)) return;
  try {
    const old = JSON.parse(localStorage.getItem("mz.history") ?? "[]") as {
      key: string;
      playlistId: string;
      name: string;
      image?: string;
      url: string;
      section: Section;
      at: number;
    }[];
    const known = new Set((histories.get(playlistId) ?? []).map((e) => e.key));
    const rows = old
      .filter((o) => o.playlistId === playlistId && !known.has(o.key))
      .map((o) => ({
        playlist_id: playlistId,
        key: o.key,
        name: o.name,
        image: o.image ?? null,
        url: o.url,
        section: o.section,
        position: Number(localStorage.getItem(`mz.resume.${o.key}`) || 0),
        updated_at: new Date(o.at).toISOString(),
      }));
    if (rows.length) {
      const { error } = await supabase.from("watch_history").upsert(rows);
      if (error) return;
      histories.set(
        playlistId,
        [...(histories.get(playlistId) ?? []), ...(rows as unknown as HistoryEntry[])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
      );
    }
    localStorage.setItem(flag, "1");
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ historique */

export const getHistory = (playlistId: string): HistoryEntry[] => histories.get(playlistId) ?? [];
export const findHistory = (playlistId: string, key: string) => getHistory(playlistId).find((e) => e.key === key);

/** Fin considérée comme atteinte (générique de fin inclus). */
export const isFinished = (e: { position: number; duration?: number | null }) =>
  !!e.duration && e.position >= Math.max(e.duration * 0.95, e.duration - 120);

export function recordPlay(playlistId: string, e: Omit<HistoryEntry, "updated_at" | "position" | "duration"> & { position?: number; duration?: number }): void {
  const list = getHistory(playlistId).filter((x) => x.key !== e.key);
  const prev = findHistory(playlistId, e.key);
  const entry: HistoryEntry = {
    ...e,
    position: e.position ?? prev?.position ?? 0,
    duration: e.duration ?? prev?.duration,
    updated_at: new Date().toISOString(),
  };
  histories.set(playlistId, [entry, ...list]);
  emit();
  void supabase
    .from("watch_history")
    .upsert({ playlist_id: playlistId, ...entry, image: entry.image ?? null, duration: entry.duration ?? null, extra: entry.extra ?? null })
    .then(({ error }) => error && warn("recordPlay")(error));
}

export function savePosition(playlistId: string, key: string, position: number, duration?: number): void {
  const e = findHistory(playlistId, key);
  if (!e) return;
  e.position = position;
  if (duration) e.duration = duration;
  e.updated_at = new Date().toISOString();
  emit();
  void supabase
    .from("watch_history")
    .update({ position, duration: e.duration ?? null, updated_at: e.updated_at })
    .eq("playlist_id", playlistId)
    .eq("key", key)
    .then(({ error }) => error && warn("savePosition")(error));
}

export function removeHistory(playlistId: string, key: string): void {
  histories.set(playlistId, getHistory(playlistId).filter((e) => e.key !== key));
  localStorage.removeItem(`mz.resume.${key}`);
  emit();
  void supabase
    .from("watch_history")
    .delete()
    .eq("playlist_id", playlistId)
    .eq("key", key)
    .then(({ error }) => error && warn("removeHistory")(error));
}

export function clearHistory(playlistId: string): void {
  for (const e of getHistory(playlistId)) localStorage.removeItem(`mz.resume.${e.key}`);
  histories.set(playlistId, []);
  emit();
  void supabase
    .from("watch_history")
    .delete()
    .eq("playlist_id", playlistId)
    .then(({ error }) => error && warn("clearHistory")(error));
}

/* ------------------------------------------------------------------ Ma liste */

export const getFavorites = (playlistId: string): Item[] => favorites.get(playlistId) ?? [];
export const isFavorite = (playlistId: string, key: string) => getFavorites(playlistId).some((i) => i.key === key);

export function toggleFavorite(playlistId: string, item: Item): boolean {
  const list = getFavorites(playlistId);
  const on = !list.some((i) => i.key === item.key);
  // On garde une copie légère de l'élément (sans le résumé, qui peut être long).
  const light: Item = { key: item.key, section: item.section, id: item.id, name: item.name, image: item.image, categoryId: item.categoryId, url: item.url, year: item.year, rating: item.rating };
  favorites.set(playlistId, on ? [light, ...list] : list.filter((i) => i.key !== item.key));
  emit();
  const q = on
    ? supabase.from("favorites").upsert({ playlist_id: playlistId, key: item.key, item: light })
    : supabase.from("favorites").delete().eq("playlist_id", playlistId).eq("key", item.key);
  void q.then(({ error }) => error && warn("toggleFavorite")(error));
  return on;
}

/* ------------------------------------------------------------------ catégories */

export const getPlaylistPrefs = (playlistId: string): PlaylistPrefs => prefs.get(playlistId) ?? { hidden: [], pinned: [] };

export function savePlaylistPrefs(playlistId: string, p: PlaylistPrefs): void {
  prefs.set(playlistId, p);
  emit();
  void supabase
    .from("playlist_prefs")
    .upsert({ playlist_id: playlistId, hidden: p.hidden, pinned: p.pinned, updated_at: new Date().toISOString() })
    .then(({ error }) => error && warn("savePlaylistPrefs")(error));
}

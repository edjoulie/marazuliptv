/**
 * Données personnelles synchronisées entre appareils (Supabase, protégées par RLS) :
 * historique « Reprendre » avec position, « Ma liste », catégories masquées / épinglées.
 * Un cache en mémoire permet un affichage immédiat ; les écritures partent en arrière-plan.
 */
import { supabase } from "./supabase";
import { parseTitle, ratingKey } from "./titles";
import { tmdbTitle } from "./tmdb";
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
const lists = new Map<string, UserList[]>();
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
  const [h, l, p, r] = await Promise.all([
    supabase
      .from("watch_history")
      .select("key,name,image,url,section,position,duration,extra,updated_at")
      .eq("playlist_id", playlistId)
      .order("updated_at", { ascending: false })
      .limit(60),
    supabase
      .from("lists")
      .select("id,name,position,list_items(key,item,created_at)")
      .eq("playlist_id", playlistId)
      .order("position")
      .order("created_at", { referencedTable: "list_items", ascending: false }),
    supabase.from("playlist_prefs").select("hidden,pinned").eq("playlist_id", playlistId).maybeSingle(),
    supabase.from("ratings").select("key,section,name,image,tmdb_id,liked").order("updated_at", { ascending: false }).limit(1000),
  ]);
  if (!h.error) histories.set(playlistId, (h.data ?? []) as HistoryEntry[]);
  if (!l.error)
    lists.set(
      playlistId,
      (l.data ?? []).map((r) => ({
        id: r.id as string,
        name: r.name as string,
        position: r.position as number,
        items: ((r.list_items as { item: Item }[] | null) ?? []).map((x) => x.item),
      })),
    );
  else warn("lists")(l.error);
  if (!p.error) prefs.set(playlistId, (p.data as PlaylistPrefs | null) ?? { hidden: [], pinned: [] });
  if (!r.error) ratings = new Map(((r.data ?? []) as Rating[]).map((x) => [x.key, x]));
  else warn("ratings")(r.error);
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

/* ------------------------------------------------------------------ avis : aimé ou pas aimé */

export interface Rating {
  key: string;
  section: "movie" | "series";
  name: string;
  image: string | null;
  tmdb_id: number | null;
  liked: boolean;
}
/** Du plus récent au plus ancien. Communs à tous les abonnements du compte. */
let ratings = new Map<string, Rating>();

export const getRatings = (): Rating[] => [...ratings.values()];
export const getRating = (item: Item) => ratings.get(ratingKey(item));

function storeRating(r: Rating): void {
  void supabase
    .from("ratings")
    .upsert({ ...r, updated_at: new Date().toISOString() })
    .then(({ error }) => error && warn("rate")(error));
}

/** `null` retire l'avis. L'identifiant TMDB sert au générateur d'idées : on le cherche s'il manque. */
export function rate(item: Item, liked: boolean | null, tmdbId?: number): void {
  if (item.section === "live") return;
  const key = ratingKey(item);
  const known = ratings.get(key);
  ratings.delete(key);
  if (liked === null) {
    emit();
    void supabase.from("ratings").delete().eq("key", key).then(({ error }) => error && warn("rate")(error));
    return;
  }
  const r: Rating = { key, section: item.section, name: item.name, image: item.image ?? null, tmdb_id: tmdbId ?? known?.tmdb_id ?? null, liked };
  ratings = new Map([[key, r], ...ratings]);
  emit();
  storeRating(r);
  if (r.tmdb_id) return;
  const p = parseTitle(item.name);
  tmdbTitle({ type: item.section === "series" ? "tv" : "movie", id: item.tmdbId, title: p.title, year: p.year ?? (Number(item.year) || undefined) }).then(
    (d) => {
      const now = ratings.get(key);
      if (!d || !now) return; // introuvable, ou avis retiré entre-temps
      now.tmdb_id = d.id;
      emit();
      storeRating(now);
    },
    warn("rate"),
  );
}

/* ------------------------------------------------------------------ listes (Ma liste, Enfants…) */

export interface UserList {
  id: string;
  name: string;
  position: number;
  items: Item[];
}

export const getLists = (playlistId: string): UserList[] => lists.get(playlistId) ?? [];
export const listsContaining = (playlistId: string, key: string) => getLists(playlistId).filter((l) => l.items.some((i) => i.key === key));

const light = (item: Item): Item => ({
  key: item.key,
  section: item.section,
  id: item.id,
  name: item.name,
  image: item.image,
  categoryId: item.categoryId,
  url: item.url,
  year: item.year,
  rating: item.rating,
});

export async function createList(playlistId: string, name: string): Promise<UserList | null> {
  const position = getLists(playlistId).reduce((m, l) => Math.max(m, l.position + 1), 0);
  const { data, error } = await supabase.from("lists").insert({ playlist_id: playlistId, name: name.trim().slice(0, 40), position }).select("id,name,position").single();
  if (error || !data) {
    warn("createList")(error);
    return null;
  }
  const l: UserList = { ...(data as Omit<UserList, "items">), items: [] };
  lists.set(playlistId, [...getLists(playlistId), l]);
  emit();
  return l;
}

export function renameList(playlistId: string, listId: string, name: string): void {
  const l = getLists(playlistId).find((x) => x.id === listId);
  if (!l || !name.trim()) return;
  l.name = name.trim().slice(0, 40);
  lists.set(playlistId, [...getLists(playlistId)]);
  emit();
  void supabase.from("lists").update({ name: l.name }).eq("id", listId).then(({ error }) => error && warn("renameList")(error));
}

export function deleteList(playlistId: string, listId: string): void {
  lists.set(playlistId, getLists(playlistId).filter((l) => l.id !== listId));
  emit();
  void supabase.from("lists").delete().eq("id", listId).then(({ error }) => error && warn("deleteList")(error));
}

export function moveList(playlistId: string, listId: string, dir: -1 | 1): void {
  const arr = [...getLists(playlistId)];
  const i = arr.findIndex((l) => l.id === listId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  arr.forEach((l, k) => (l.position = k));
  lists.set(playlistId, arr);
  emit();
  for (const l of [arr[i], arr[j]])
    void supabase.from("lists").update({ position: l.position }).eq("id", l.id).then(({ error }) => error && warn("moveList")(error));
}

export function setInList(playlistId: string, listId: string, item: Item, on: boolean): void {
  const l = getLists(playlistId).find((x) => x.id === listId);
  if (!l) return;
  const has = l.items.some((i) => i.key === item.key);
  if (has === on) return;
  l.items = on ? [light(item), ...l.items] : l.items.filter((i) => i.key !== item.key);
  lists.set(playlistId, [...getLists(playlistId)]);
  emit();
  const q = on
    ? supabase.from("list_items").upsert({ list_id: listId, key: item.key, item: light(item) })
    : supabase.from("list_items").delete().eq("list_id", listId).eq("key", item.key);
  void q.then(({ error }) => error && warn("setInList")(error));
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

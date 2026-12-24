import type { Catalog, Item, Section } from "./types";

/** Minuscules, sans accents ni ponctuation : « Élysée » trouve « elysee ». */
export const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const TAG = /^\s*(?:\[([^\]]*)\]|\|([^|]*)\||\(([A-Z]{2,5})\)|((?=[A-Z0-9+-]*[A-Z])[A-Z0-9]{2,5}(?:[-+][A-Z0-9]{2,5})?)\s*(?:[-–]\s+|\|))\s*/;
const QUALITY = /\b(?:4K|UHD|FHD|HD|SD|HDR(?:10)?|DV|VF[FQI]?|VO|CAM|HEVC|MULTI|VOST(?:FR)?|TRUEFRENCH|FRENCH|BLURAY|WEB-?DL|(?:2160|1080|720)[pP]|[xXhH]\.?26[45])\b/g;

/** « FR - Inception (2010) 4K » → titre « Inception », année 2010, langue « FR ». */
export function parseTitle(name: string): { title: string; year?: number; lang?: string } {
  let s = name;
  let lang: string | undefined;
  for (let m = TAG.exec(s); m && s.slice(m[0].length).trim(); m = TAG.exec(s)) {
    lang ??= (m[1] ?? m[2] ?? m[3] ?? m[4]).toUpperCase().match(/\b[A-Z]{2,3}\b/)?.[0];
    s = s.slice(m[0].length);
  }
  let year: number | undefined;
  const y = s.match(/[([]((?:19|20)\d{2})[)\]]/) ?? s.match(/\s[-–]\s((?:19|20)\d{2})\s*$/);
  if (y && y.index! > 0) {
    year = Number(y[1]);
    s = s.replace(y[0], " ");
  }
  const bare = s.replace(/\[[^\]]*\]|\|[^|]*\|/g, " ").replace(QUALITY, " ").replace(/\(\s*\)/g, " ").replace(/\s+/g, " ").replace(/[\s\-–|]+$/, "").trim();
  return { title: bare || s.trim(), year, lang };
}

/** Même titre, même clé : la version 4K et la version normale partagent le même avis. */
export function ratingKey(item: Item): string {
  const p = parseTitle(item.name);
  return `${item.section}:${norm(p.title) || p.title.toLowerCase()}:${p.year ?? String(item.year ?? "").slice(0, 4)}`.slice(0, 400);
}

interface Entry {
  item: Item;
  year?: number;
  lang?: string;
}
interface Index {
  byTitle: Map<string, Entry[]>;
  byTmdb: Map<string, Entry[]>;
  catLang: Map<string, string | undefined>;
}

const indexes = new WeakMap<Catalog, Index>();
const push = (m: Map<string, Entry[]>, k: string, e: Entry) => {
  const l = m.get(k);
  if (l) l.push(e);
  else m.set(k, [e]);
};

function indexOf(catalog: Catalog): Index {
  let ix = indexes.get(catalog);
  if (ix) return ix;
  ix = { byTitle: new Map(), byTmdb: new Map(), catLang: new Map(catalog.categories.map((c) => [c.id, parseTitle(c.name).lang])) };
  for (const item of catalog.items) {
    if (item.section === "live") continue;
    const p = parseTitle(item.name);
    const e: Entry = { item, year: p.year ?? (Number(item.year) || undefined), lang: p.lang ?? ix.catLang.get(item.categoryId) };
    push(ix.byTitle, `${item.section}:${norm(p.title)}`, e);
    if (item.tmdbId) push(ix.byTmdb, `${item.section}:${item.tmdbId}`, e);
  }
  indexes.set(catalog, ix);
  return ix;
}

export const itemLang = (catalog: Catalog, it: Item) => parseTitle(it.name).lang ?? indexOf(catalog).catLang.get(it.categoryId);

/** Retrouve un titre TMDB dans le catalogue ; à choix égal, la version de la langue demandée. */
export function findInCatalog(
  catalog: Catalog,
  t: { id: number; type: "movie" | "tv"; title: string; original: string; year: number | null },
  hidden: Set<string>,
  lang?: string,
): Item | undefined {
  const ix = indexOf(catalog);
  const section: Section = t.type === "tv" ? "series" : "movie";
  const named = [t.title, t.original]
    .map(norm)
    .filter(Boolean)
    .flatMap((n) => ix.byTitle.get(`${section}:${n}`) ?? [])
    .filter((e) => (!e.item.tmdbId || e.item.tmdbId === t.id) && (!e.year || !t.year || Math.abs(e.year - t.year) <= 1));
  const all = [...(ix.byTmdb.get(`${section}:${t.id}`) ?? []), ...named].filter((e) => !hidden.has(e.item.categoryId));
  return (all.find((e) => lang && e.lang === lang) ?? all[0])?.item;
}

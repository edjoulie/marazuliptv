import type { Catalog, Category, Item, Section } from "./types";

const ATTR_RE = /([a-zA-Z0-9-]+)="([^"]*)"/g;

function sectionFromUrl(url: string): Section {
  if (/\/movie\//i.test(url)) return "movie";
  if (/\/series\//i.test(url)) return "series";
  if (/\.(mkv|mp4|avi|mov|webm)(\?|$)/i.test(url)) return "movie";
  return "live";
}

/**
 * Parse an extended M3U playlist into a catalog.
 * Series entries from M3U are kept as individual playable items (one per episode),
 * because plain M3U carries no series structure.
 */
export function parseM3U(text: string): Catalog {
  const lines = text.split(/\r?\n/);
  const items: Item[] = [];
  const cats = new Map<string, Category>();
  let pending: { attrs: Record<string, string>; title: string } | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const attrs: Record<string, string> = {};
      // The title starts after the first comma that is not inside a quoted attribute.
      let comma = -1;
      let inQuote = false;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') inQuote = !inQuote;
        else if (line[i] === "," && !inQuote) {
          comma = i;
          break;
        }
      }
      const head = comma >= 0 ? line.slice(0, comma) : line;
      for (const m of head.matchAll(ATTR_RE)) attrs[m[1].toLowerCase()] = m[2];
      const title = comma >= 0 ? line.slice(comma + 1).trim() : attrs["tvg-name"] ?? "";
      pending = { attrs, title };
      continue;
    }
    if (line.startsWith("#")) continue;
    if (!pending) continue; // URL without EXTINF: ignore
    const url = line;
    const section = sectionFromUrl(url);
    const group = pending.attrs["group-title"] || "Sans catégorie";
    const catId = `${section}:${group}`;
    if (!cats.has(catId)) cats.set(catId, { id: catId, name: group, section });
    items.push({
      key: `${section}:${items.length}`,
      section,
      id: String(items.length),
      name: pending.title || pending.attrs["tvg-name"] || "Sans titre",
      image: pending.attrs["tvg-logo"] || undefined,
      categoryId: catId,
      url,
    });
    pending = null;
  }
  return { categories: [...cats.values()], items };
}

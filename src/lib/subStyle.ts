/** Apparence des sous-titres (mémorisée sur cet appareil) et décalage (mémorisé par vidéo). */
export interface SubStyle {
  size: "s" | "m" | "l" | "xl";
  color: "white" | "yellow";
  bg: "none" | "soft" | "solid";
  pos: "low" | "high";
}

export const DEFAULT_STYLE: SubStyle = { size: "m", color: "white", bg: "none", pos: "low" };
const STYLE_KEY = "mz.subStyle";
const delayKey = (k: string) => `mz.subDelay.${k}`;

export function getSubStyle(): SubStyle {
  try {
    return { ...DEFAULT_STYLE, ...(JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}") as Partial<SubStyle>) };
  } catch {
    return DEFAULT_STYLE;
  }
}
export function saveSubStyle(s: SubStyle): void {
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
export function getSubDelay(key: string): number {
  const n = Number(localStorage.getItem(delayKey(key)) || 0);
  return Number.isFinite(n) ? n : 0;
}
export function saveSubDelay(key: string, d: number): void {
  try {
    if (d === 0) localStorage.removeItem(delayKey(key));
    else localStorage.setItem(delayKey(key), String(d));
  } catch {
    /* ignore */
  }
}

/** "1:05:30", "1h05", "65:30", "65" (minutes) -> secondes ; null si illisible. */
export function parseTime(input: string): number | null {
  const raw = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!raw) return null;
  const h = raw.match(/^(\d+)h(\d{1,2})?(?:m(?:in)?)?(?::?(\d{1,2})s?)?$/);
  if (h) return Number(h[1]) * 3600 + Number(h[2] || 0) * 60 + Number(h[3] || 0);
  const t = raw.replace(/(min|m)$/, "");
  if (!/^\d+(:\d{1,2}){0,2}$/.test(t)) return null;
  const parts = t.split(":").map(Number);
  if (parts.length === 1) return parts[0] * 60;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

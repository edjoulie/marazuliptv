import { withRetry } from "./retry";
import { supabase } from "./supabase";

/** Page en https:// : le navigateur bloque tout ce qui est en http://. Catalogue et affiches passent alors par le relais. */
const SECURE = typeof location !== "undefined" && location.protocol === "https:";

const configured = (import.meta.env.VITE_RELAY_URL as string | undefined)?.replace(/\/+$/, "") || "";
export const RELAY_URL = SECURE ? configured.replace(/^http:/, "https:") : configured;

export interface RelayTrack {
  index: number;
  lang: string | null;
  title: string | null;
  codec: string;
  channels?: number;
  default?: boolean;
  text?: boolean;
  forced?: boolean;
}

export interface ProbeResult {
  duration: number | null;
  video: { codec: string; width: number; height: number; fieldOrder?: string | null; pixFmt?: string | null } | null;
  audio: RelayTrack[];
  subs: RelayTrack[];
}

export interface Cue {
  start: number;
  end: number;
  text: string;
}

async function post(path: string, body: unknown): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  try {
    return await fetch(`${RELAY_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Relais injoignable : la machine à la maison est peut-être éteinte ou hors ligne.");
  }
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const res = await post(path, body);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Relais : erreur ${res.status}`);
  return json as T;
}

export const relayProbe = (url: string) => call<ProbeResult>("/probe", { url });

export const relaySession = (p: { url: string; audio: number; sub: number | null; start: number; videoCodec?: string; transcode?: boolean }) =>
  call<{ id: string; offset: number }>("/session", p);

export const relayStop = () => call<{ ok: boolean }>("/stop", {}).catch(() => undefined);

export const relayVideoUrl = (id: string) => `${RELAY_URL}/s/${id}/video`;

export async function relaySubs(id: string, since: number): Promise<{ cues: Cue[]; next: number; done: boolean }> {
  const r = await fetch(`${RELAY_URL}/s/${id}/subs?since=${since}`);
  if (!r.ok) return { cues: [], next: since, done: true };
  return r.json();
}

/* ------------------------------------------------------------------ page en https:// */

/** Requête vers le serveur IPTV : directe si possible, sinon par le relais. */
export const iptvFetch = (url: string): Promise<Response> =>
  SECURE && url.startsWith("http:") ? withRetry(() => post("/fetch", { url })) : fetch(url, { referrerPolicy: "no-referrer" });

export const needsRelay = (url: string) => SECURE && url.startsWith("http:");

let imageKey = "";
/** À appeler avant d'afficher des affiches ; sans effet sur une page http://. */
export async function prepareImages(): Promise<void> {
  if (!SECURE || imageKey) return;
  imageKey = (await call<{ key: string }>("/imgkey", {}).catch(() => ({ key: "" }))).key;
}

/** Adresse affichable d'une image. Ne jamais enregistrer le résultat : la clé expire. */
export function imageSrc(url: string): string {
  if (!needsRelay(url)) return url;
  if (url.startsWith("http://image.tmdb.org/")) return url.replace("http:", "https:");
  return imageKey ? `${RELAY_URL}/img?k=${imageKey}&u=${encodeURIComponent(url)}` : "data:,"; // sans clé : pas d'affiche, plutôt qu'un contenu http:// sur une page sécurisée
}

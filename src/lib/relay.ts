import { supabase } from "./supabase";

export const RELAY_URL = (import.meta.env.VITE_RELAY_URL as string | undefined)?.replace(/\/+$/, "") || "";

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

async function call<T>(path: string, body: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  let res: Response;
  try {
    res = await fetch(`${RELAY_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Relais injoignable");
  }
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

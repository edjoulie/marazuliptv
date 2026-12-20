import { supabase } from "./supabase";

/**
 * Lightweight diagnostic journal.
 * Every event is redacted (no IPTV credentials) before being kept or sent.
 */

export interface DiagEvent {
  t: string; // ISO time
  type: string;
  data?: unknown;
}

const MAX = 200;
const buffer: DiagEvent[] = [];

/** Remove IPTV credentials from any string (Xtream path segments and query params). */
export function redact(input: string): string {
  return input
    .replace(/\/(live|movie|series|timeshift)\/[^/\s"']+\/[^/\s"']+\//gi, "/$1/***/***/")
    .replace(/([?&](username|password|user|pass)=)[^&\s"']*/gi, "$1***");
}

function safe(data: unknown): unknown {
  if (data === undefined) return undefined;
  try {
    const json = JSON.stringify(data, (_k, v) => {
      if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack?.split("\n").slice(0, 5).join("\n") };
      if (typeof v === "string" && v.length > 2000) return v.slice(0, 2000) + "…";
      return v;
    });
    return json === undefined ? undefined : JSON.parse(redact(json));
  } catch {
    return redact(String(data));
  }
}

export function diag(type: string, data?: unknown): void {
  buffer.push({ t: new Date().toISOString(), type, data: safe(data) });
  if (buffer.length > MAX) buffer.splice(0, buffer.length - MAX);
}

export function diagEvents(): DiagEvent[] {
  return [...buffer];
}

export function diagText(): string {
  return [`UA: ${navigator.userAgent}`, `Page: ${location.href}`, ...buffer.map((e) => `${e.t} ${e.type} ${e.data === undefined ? "" : JSON.stringify(e.data)}`)].join("\n");
}

let lastSent = 0;

/** Send the journal to Supabase (table "diagnostics"). Throttled to one report every 5 s. */
export async function sendDiag(context: string): Promise<boolean> {
  if (Date.now() - lastSent < 5000) return false;
  lastSent = Date.now();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return false;
  const { error } = await supabase.from("diagnostics").insert({
    user_agent: navigator.userAgent,
    context: redact(context),
    events: diagEvents(),
  });
  return !error;
}

/** Global hooks: uncaught errors, promise rejections and console.error/warn. */
export function installGlobalDiag(): void {
  window.addEventListener("error", (e) => diag("window.error", { message: e.message, source: e.filename, line: e.lineno, error: e.error }));
  window.addEventListener("unhandledrejection", (e) => diag("unhandledrejection", { reason: e.reason }));
  for (const level of ["error", "warn"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      diag(`console.${level}`, args.map((a) => (a instanceof Error ? a : typeof a === "object" ? a : String(a))));
      orig(...args);
    };
  }
  diag("env", {
    secureContext: window.isSecureContext,
    webCodecs: typeof (window as unknown as { VideoDecoder?: unknown }).VideoDecoder !== "undefined",
    protocol: location.protocol,
    screen: `${screen.width}x${screen.height}`,
  });
}

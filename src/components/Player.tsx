import { useCallback, useEffect, useRef, useState } from "react";
import { getPrefs, setPrefs } from "../lib/store";
import { langLabel, normLang } from "../lib/lang";
import type { TrackPrefs } from "../lib/types";
import { diag, diagText, redact, sendDiag } from "../lib/diag";
import { RELAY_URL } from "../lib/relay";
import RelayPlayer from "./RelayPlayer";

export interface PlayRequest {
  key: string;
  title: string;
  url: string;
  image?: string;
  section: string;
  live?: boolean;
  /** Position de départ en secondes (reprise). */
  startAt?: number;
  /** Chaîne TV : identifiant pour le guide des programmes. */
  streamId?: string;
  /** Épisode : série d'origine et épisode suivant. */
  series?: { id: string; name: string; image?: string };
  next?: PlayRequest | null;
}

export interface PlayerProps {
  request: PlayRequest;
  onClose: () => void;
  /** Position / durée, appelée régulièrement et à la fermeture. */
  onProgress?: (position: number, duration?: number) => void;
  /** Lancer l'épisode suivant. */
  onNext?: (req: PlayRequest) => void;
  /** Guide TV (chaînes en direct). */
  loadEpg?: () => Promise<import("../lib/xtream").EpgEntry[]>;
  favorite?: { on: boolean; toggle: () => void };
}

interface UiTrack {
  id: number;
  lang: string | null;
  label: string;
  detail?: string;
}

/* Minimal typing of the parts of <movi-player> we use. */
interface MoviTrack {
  id: number;
  language?: string;
  label?: string;
  codec?: string;
  channels?: number;
  subtitleType?: "text" | "image";
}
interface MoviCore {
  getAudioTracks(): MoviTrack[];
  getSubtitleTracks(): MoviTrack[];
  selectAudioTrack(id: number): boolean;
  selectSubtitleTrack(id: number | null): Promise<boolean>;
}
type MoviEl = HTMLElement & { player: MoviCore | null; pause(): void };

let moviLoaded: Promise<unknown> | null = null;
const loadMovi = () => (moviLoaded ??= import("movi-player/element/slim"));

const channelsLabel = (n?: number) => (n ? (n >= 6 ? "5.1" : n === 2 ? "Stéréo" : n === 1 ? "Mono" : `${n} canaux`) : undefined);
const isForced = (t: MoviTrack) => /forc/i.test(t.label ?? "");

function pickSubtitle(subs: MoviTrack[], prefs: TrackPrefs): number | null {
  if (!prefs.subtitle_lang || prefs.subtitle_lang === "off") return null;
  const same = subs.filter((s) => normLang(s.language) === prefs.subtitle_lang);
  return (same.find((s) => !isForced(s)) ?? same[0])?.id ?? null;
}

function DirectPlayer({ request, onClose }: { request: PlayRequest; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const elRef = useRef<MoviEl | null>(null);
  const prefsRef = useRef<TrackPrefs>({ audio_lang: null, subtitle_lang: null });
  const [audio, setAudio] = useState<UiTrack[]>([]);
  const [subs, setSubs] = useState<UiTrack[]>([]);
  const [activeAudio, setActiveAudio] = useState<number | null>(null);
  const [activeSub, setActiveSub] = useState<number | null>(null);
  const [panel, setPanel] = useState(false);
  const [native, setNative] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<"idle" | "sending" | "sent" | "copied">("idle");

  const sendReport = async () => {
    setReport("sending");
    const ok = await sendDiag(`manual: ${request.title}`);
    setReport(ok ? "sent" : "idle");
  };
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(diagText());
      setReport("copied");
    } catch {
      setReport("idle");
    }
  };

  const readTracks = useCallback(async () => {
    const core = elRef.current?.player;
    if (!core) return;
    const a = core.getAudioTracks();
    const s = core.getSubtitleTracks();
    setAudio(
      a.map((t) => ({
        id: t.id,
        lang: normLang(t.language),
        label: langLabel(t.language, t.label),
        detail: [t.codec?.toUpperCase(), channelsLabel(t.channels)].filter(Boolean).join(" · "),
      })),
    );
    setSubs(
      s.map((t) => ({
        id: t.id,
        lang: normLang(t.language),
        label: langLabel(t.language, t.label),
        detail: [isForced(t) ? "Forcés" : null, t.subtitleType === "image" ? "Image" : null].filter(Boolean).join(" · "),
      })),
    );

    // Apply saved preferences automatically.
    const prefs = prefsRef.current;
    const wantAudio = prefs.audio_lang ? a.find((t) => normLang(t.language) === prefs.audio_lang) : undefined;
    if (wantAudio && core.selectAudioTrack(wantAudio.id)) setActiveAudio(wantAudio.id);
    else setActiveAudio((cur) => cur ?? a[0]?.id ?? null);
    const wantSub = pickSubtitle(s, prefs);
    await core.selectSubtitleTrack(wantSub).catch(() => false);
    setActiveSub(wantSub);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getPrefs().then((p) => (prefsRef.current = p));
    diag("play.start", { url: request.url, live: !!request.live, section: request.section });
    // Probe: does the server answer a small range request from the browser (CORS, status, type)?
    fetch(request.url, { headers: { Range: "bytes=0-1023" }, referrerPolicy: "no-referrer" })
      .then((r) =>
        diag("probe", {
          status: r.status,
          type: r.headers.get("content-type"),
          range: r.headers.get("content-range"),
          acceptRanges: r.headers.get("accept-ranges"),
          redirected: r.redirected,
          finalUrl: r.url,
          sameHost: new URL(r.url).host === new URL(request.url).host,
        }),
      )
      .catch((e) => diag("probe.failed", { error: String(e), hint: "CORS refusé, serveur injoignable ou redirection bloquée" }));
    loadMovi()
      .then(() => {
        if (cancelled || !host.current) return;
        const el = document.createElement("movi-player") as MoviEl;
        el.setAttribute("src", request.url);
        el.setAttribute("controls", "");
        el.setAttribute("autoplay", "");
        el.setAttribute("playsinline", "");
        el.setAttribute("theme", "dark");
        el.setAttribute("themecolor", "#e50914");
        el.setAttribute("title", request.title);
        el.setAttribute("fallback", "native");
        el.setAttribute("wasmurl", "/movi.wasm");
        el.setAttribute("subtitlesize", "28");
        el.setAttribute("objectfit", "contain");
        if (!request.live) {
          el.setAttribute("resume", "");
          el.setAttribute("resumekey", request.key);
        }
        el.style.width = "100%";
        el.style.height = "100%";
        el.style.display = "block";
        el.style.maxWidth = "100%";
        el.style.maxHeight = "100%";
        el.addEventListener("trackschange", () => {
          diag("trackschange", {
            audio: el.player?.getAudioTracks().map((t) => [t.id, t.language, t.label, t.codec, t.channels]),
            subs: el.player?.getSubtitleTracks().map((t) => [t.id, t.language, t.label, t.subtitleType]),
          });
          void readTracks();
        });
        el.addEventListener("nativefallback", (e) => {
          diag("nativefallback", (e as CustomEvent).detail);
          setNative(true);
          // Swap the library's fallback for our own <video>: same playback, but a layout we control.
          if (host.current && !host.current.querySelector("video.native-video")) {
            const v = document.createElement("video");
            v.className = "native-video";
            v.src = request.url;
            v.controls = true;
            v.autoplay = false;
            v.playsInline = true;
            v.addEventListener("error", () => {
              const code = v.error?.code;
              diag("native.error", { code, message: v.error?.message });
              setError(
                code === 4
                  ? "Format non pris en charge par le lecteur natif de ce navigateur."
                  : code === 2
                    ? "Erreur réseau pendant la lecture."
                    : "Lecture impossible.",
              );
              void sendDiag(`native.error: ${request.title}`).then((ok) => ok && setReport("sent"));
            });
            v.addEventListener("loadedmetadata", () =>
              diag("native.loadedmetadata", {
                w: v.videoWidth,
                h: v.videoHeight,
                audioTracks: (v as unknown as { audioTracks?: { length: number } }).audioTracks?.length ?? "n/a",
                textTracks: v.textTracks.length,
              }),
            );
            try {
              (el as unknown as { pause?: () => void }).pause?.();
            } catch {
              /* ignore */
            }
            el.remove();
            elRef.current = null;
            host.current.appendChild(v);
            v.play().catch(() => {
              // Autoplay with sound refused: start muted and let the user unmute with the native controls.
              diag("native.autoplay-muted");
              v.muted = true;
              void v.play();
            });
          }
          // Wait a bit so the probe result is in the journal, then report automatically.
          setTimeout(() => void sendDiag(`nativefallback: ${request.title}`).then((ok) => ok && setReport("sent")), 4000);
        });
        // The player starts muted so autoplay is allowed; the user already tapped "Lecture", so turn sound on.
        el.addEventListener("playing", () => {
          try {
            (el as unknown as { muted: boolean }).muted = false;
          } catch {
            /* ignore */
          }
        });
        for (const ev of ["loadedmetadata", "canplay", "playing", "waiting", "stalled", "linearmode", "smoothwarning", "statechange", "errordisplay", "ended"]) {
          el.addEventListener(ev, (e) => diag(`movi.${ev}`, (e as CustomEvent).detail));
        }
        el.addEventListener("error", (e) => {
          const d = (e as unknown as CustomEvent).detail;
          diag("movi.error", d);
          setError(redact(typeof d === "string" ? d : d?.message ?? "Lecture impossible"));
          void sendDiag(`error: ${request.title}`).then((ok) => setReport(ok ? "sent" : "idle"));
        });
        host.current.appendChild(el);
        elRef.current = el;
      })
      .catch((e) => setError(`Lecteur indisponible : ${(e as Error).message}`));
    return () => {
      cancelled = true;
      try {
        elRef.current?.pause();
      } catch {
        /* ignore */
      }
      elRef.current?.remove();
      elRef.current = null;
      host.current?.querySelector("video.native-video")?.remove();
    };
  }, [request, readTracks]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") (panel ? setPanel(false) : onClose());
    };
    // Capture phase: the player element handles its own hotkeys and may stop propagation.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, panel]);

  const chooseAudio = (t: UiTrack) => {
    if (elRef.current?.player?.selectAudioTrack(t.id)) {
      setActiveAudio(t.id);
      if (t.lang) {
        prefsRef.current = { ...prefsRef.current, audio_lang: t.lang };
        void setPrefs({ audio_lang: t.lang });
      }
    }
  };

  const chooseSub = async (t: UiTrack | null) => {
    await elRef.current?.player?.selectSubtitleTrack(t ? t.id : null);
    setActiveSub(t ? t.id : null);
    const lang = t ? t.lang ?? prefsRef.current.subtitle_lang : "off";
    prefsRef.current = { ...prefsRef.current, subtitle_lang: lang };
    void setPrefs({ subtitle_lang: lang });
  };

  const hasTracks = audio.length > 1 || subs.length > 0;

  return (
    <div className="player">
      <div className="player-top">
        <button className="ghost" onClick={onClose}>← Retour</button>
        <span className="player-title">{request.title}</span>
        <button className="ghost" onClick={sendReport} title="Envoyer le journal technique">
          {report === "sent" ? "✓ Envoyé" : "🩺 Diagnostic"}
        </button>
        {hasTracks && (
          <button className="primary" onClick={() => setPanel((p) => !p)}>
            🗣 Audio & sous-titres
          </button>
        )}
      </div>
      <div className="player-host" ref={host} />
      {native && (
        <div className="toast">
          Mode compatibilité : le serveur n'autorise pas la lecture avancée (CORS). Le choix des pistes peut être limité.
        </div>
      )}
      {error && (
        <div className="toast error">
          <div>{error}</div>
          <div className="row-actions diag-actions">
            <button className="ghost" onClick={sendReport} disabled={report === "sending"}>
              {report === "sent" ? "✓ Diagnostic envoyé" : report === "sending" ? "Envoi…" : "Envoyer le diagnostic"}
            </button>
            <button className="ghost" onClick={copyReport}>{report === "copied" ? "✓ Copié" : "Copier"}</button>
          </div>
        </div>
      )}
      {panel && (
        <div className="tracks-panel" onClick={() => setPanel(false)}>
          <div className="tracks-card" onClick={(e) => e.stopPropagation()}>
            <div>
              <h4>Audio</h4>
              {audio.map((t) => (
                <button key={t.id} className={t.id === activeAudio ? "on" : ""} onClick={() => chooseAudio(t)}>
                  <span>{t.label}</span>
                  {t.detail && <small>{t.detail}</small>}
                </button>
              ))}
            </div>
            <div>
              <h4>Sous-titres</h4>
              <button className={activeSub === null ? "on" : ""} onClick={() => chooseSub(null)}>
                <span>Désactivés</span>
              </button>
              {subs.map((t) => (
                <button key={t.id} className={t.id === activeSub ? "on" : ""} onClick={() => chooseSub(t)}>
                  <span>{t.label}</span>
                  {t.detail && <small>{t.detail}</small>}
                </button>
              ))}
            </div>
            <p className="hint">Ton choix est mémorisé et appliqué automatiquement aux prochaines vidéos.</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Player(props: PlayerProps) {
  return RELAY_URL ? <RelayPlayer {...props} /> : <DirectPlayer request={props.request} onClose={props.onClose} />;
}

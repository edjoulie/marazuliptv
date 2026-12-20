import { useCallback, useEffect, useRef, useState } from "react";
import { getPrefs, setPrefs } from "../lib/store";
import { langLabel, normLang } from "../lib/lang";
import type { TrackPrefs } from "../lib/types";

export interface PlayRequest {
  key: string;
  title: string;
  url: string;
  image?: string;
  section: string;
  live?: boolean;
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

export default function Player({ request, onClose }: { request: PlayRequest; onClose: () => void }) {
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
        if (!request.live) {
          el.setAttribute("resume", "");
          el.setAttribute("resumekey", request.key);
        }
        el.style.width = "100%";
        el.style.height = "100%";
        el.addEventListener("trackschange", () => void readTracks());
        el.addEventListener("nativefallback", () => setNative(true));
        el.addEventListener("error", (e) => {
          const d = (e as unknown as CustomEvent).detail;
          setError(typeof d === "string" ? d : d?.message ?? "Lecture impossible");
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
      {error && <div className="toast error">{error}</div>}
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

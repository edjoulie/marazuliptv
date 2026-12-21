import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PlayRequest } from "./Player";
import { relayProbe, relaySession, relayStop, relaySubs, relayVideoUrl, type Cue, type ProbeResult } from "../lib/relay";
import { getPrefs, setPrefs } from "../lib/store";
import { langLabel, normLang } from "../lib/lang";
import { diag, redact, sendDiag } from "../lib/diag";
import type { TrackPrefs } from "../lib/types";
import { getSubDelay, getSubStyle, parseTime, saveSubDelay, saveSubStyle, type SubStyle } from "../lib/subStyle";

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};
const channelsLabel = (n?: number) => (n ? (n >= 6 ? "5.1" : n === 2 ? "Stéréo" : n === 1 ? "Mono" : `${n} canaux`) : "");
const resumeKey = (k: string) => `mz.resume.${k}`;

export default function RelayPlayer({ request, onClose }: { request: PlayRequest; onClose: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const prefs = useRef<TrackPrefs>({ audio_lang: null, subtitle_lang: null });
  const sessionRef = useRef<{ id: string; offset: number } | null>(null);
  const seekTimer = useRef<number | undefined>(undefined);
  const pendingSeek = useRef<number | null>(null);
  const cuesRef = useRef<Cue[]>([]);
  const hideTimer = useRef<number | undefined>(undefined);

  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [audio, setAudio] = useState(0);
  const [sub, setSub] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState(false);
  const [draftAudio, setDraftAudio] = useState(0);
  const [draftSub, setDraftSub] = useState<number | null>(null);
  const [controls, setControls] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cueText, setCueText] = useState("");
  const [scrub, setScrub] = useState<number | null>(null);
  const [subStyle, setSubStyle] = useState<SubStyle>(getSubStyle);
  const [subDelay, setSubDelay] = useState(() => getSubDelay(request.key));
  const subDelayRef = useRef(subDelay);
  const [stylePanel, setStylePanel] = useState(false);
  const [goto, setGoto] = useState<string | null>(null);

  const duration = probe?.duration ?? null;

  /* ------------------------------------------------------------ start / seek */
  const startSeq = useRef(0);
  const startAt = useCallback(
    async (t: number, a: number, s: number | null, p: ProbeResult) => {
      const seq = ++startSeq.current;
      window.clearTimeout(seekTimer.current);
      pendingSeek.current = null;
      setLoading(true);
      setError(null);
      cuesRef.current = [];
      setCueText("");
      try {
        const sess = await relaySession({ url: request.url, audio: a, sub: s, start: Math.max(0, Math.floor(t)), videoCodec: p.video?.codec });
        if (seq !== startSeq.current) return; // a newer request replaced this one
        diag("relay.session", { start: t, offset: sess.offset, audio: a, sub: s });
        sessionRef.current = sess;
        setNow(sess.offset);
        const v = video.current!;
        v.src = relayVideoUrl(sess.id);
        await v.play().catch(() => {
          v.muted = true;
          diag("relay.autoplay-muted");
          return v.play();
        });
      } catch (e) {
        if (seq !== startSeq.current) return;
        const name = (e as Error).name;
        if (name === "AbortError") return; // play() interrupted by a newer load: not an error
        const raw = redact((e as Error).message);
        diag("relay.error", raw);
        setError(friendly(raw));
        setLoading(false);
        void sendDiag(`relay: ${request.title}`);
      }
    },
    [request],
  );

  /* ------------------------------------------------------------ init */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      diag("play.start", { url: request.url, via: "relay", live: !!request.live });
      prefs.current = await getPrefs();
      try {
        const p = await relayProbe(request.url);
        if (cancelled) return;
        diag("relay.probe", p);
        setProbe(p);
        const pa = prefs.current.audio_lang;
        const a = (pa && p.audio.find((t) => normLang(t.lang) === pa)) || p.audio.find((t) => t.default) || p.audio[0];
        const ps = prefs.current.subtitle_lang;
        const textSubs = p.subs.filter((t) => t.text);
        const sameLang = ps && ps !== "off" ? textSubs.filter((t) => normLang(t.lang) === ps) : [];
        const sChoice = sameLang.find((t) => !t.forced) ?? sameLang[0] ?? null;
        const ai = a?.index ?? 0;
        const si = sChoice?.index ?? null;
        setAudio(ai);
        setSub(si);
        const saved = request.live ? 0 : Number(localStorage.getItem(resumeKey(request.key)) || 0);
        const resumeAt = p.duration && saved > 30 && saved < p.duration - 60 ? saved - 5 : 0;
        await startAt(resumeAt, ai, si, p);
      } catch (e) {
        const raw = redact((e as Error).message);
        diag("relay.probe.error", raw);
        setError(friendly(raw));
        setLoading(false);
        void sendDiag(`relay.probe: ${request.title}`);
      }
    })();
    return () => {
      cancelled = true;
      const v = video.current;
      if (v) {
        v.pause();
        v.removeAttribute("src");
        v.load();
      }
      void relayStop();
    };
  }, [request, startAt]);

  /* ------------------------------------------------------------ subtitles polling */
  useEffect(() => {
    if (sub === null) return;
    let since = 0;
    let stop = false;
    const id = sessionRef.current?.id;
    const tick = async () => {
      const sid = sessionRef.current?.id;
      if (!sid || stop) return;
      if (sid !== id) since = 0;
      const r = await relaySubs(sid, since).catch(() => null);
      if (r && sessionRef.current?.id === sid) {
        cuesRef.current.push(...r.cues);
        since = r.next;
      }
    };
    const timer = window.setInterval(tick, 2000);
    void tick();
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [sub, loading]);

  /* ------------------------------------------------------------ video events */
  const onTime = () => {
    const v = video.current;
    const sess = sessionRef.current;
    if (!v || !sess) return;
    const abs = v.currentTime + sess.offset;
    setNow(abs);
    const t = abs - subDelayRef.current;
    const cue = cuesRef.current.find((c) => c.start <= t && t < c.end);
    setCueText(cue ? cue.text.replace(/<[^>]+>/g, "") : "");
    if (!request.live && Math.floor(abs) % 10 === 0) localStorage.setItem(resumeKey(request.key), String(Math.floor(abs)));
  };

  const onVideoError = () => {
    const v = video.current;
    diag("relay.video.error", { code: v?.error?.code, message: v?.error?.message });
    setError(v?.error?.code === 4 ? "Format vidéo non lisible par ce navigateur." : "Erreur de lecture (réseau ou relais).");
    setLoading(false);
    void sendDiag(`relay.video: ${request.title}`);
  };

  /* ------------------------------------------------------------ controls */
  const showControls = () => {
    setControls(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => !panel && setControls(false), 3500);
  };

  const togglePlay = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
    showControls();
  };

  /** Seeks are grouped: several taps on ±10/30 s, or a drag, open a single new stream
   *  ~0.8 s after the last one (each new stream is a new connection to the IPTV server). */
  const seekBy = (delta: number) => seekTo((pendingSeek.current ?? now) + delta);
  const seekTo = (t: number) => {
    if (!probe || !duration) return;
    const target = Math.min(Math.max(0, t), duration - 1);
    const sess = sessionRef.current;
    const v = video.current;
    // Small jump forward inside what is already buffered: no need to restart the stream.
    if (pendingSeek.current === null && sess && v && target > now) {
      const rel = target - sess.offset;
      for (let i = 0; i < v.buffered.length; i++) {
        if (rel >= v.buffered.start(i) && rel < v.buffered.end(i) - 1) {
          v.currentTime = rel;
          return;
        }
      }
    }
    pendingSeek.current = target;
    setNow(target);
    window.clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => {
      pendingSeek.current = null;
      void startAt(target, audio, sub, probe);
    }, 800);
  };

  /** Ouvre le panneau avec une copie des pistes en cours : rien ne change tant qu'on ne valide pas. */
  const openPanel = () => {
    setDraftAudio(audio);
    setDraftSub(sub);
    setPanel(true);
  };
  const cancelPanel = () => setPanel(false);

  /** Décalage des sous-titres : + = ils apparaissent plus tard. Appliqué tout de suite, sans relancer le flux. */
  const shiftSubs = (d: number) => {
    const v = Math.round((subDelayRef.current + d) * 10) / 10;
    subDelayRef.current = v;
    setSubDelay(v);
    saveSubDelay(request.key, v);
  };
  const resetSubs = () => shiftSubs(-subDelayRef.current);
  const updateStyle = (patch: Partial<SubStyle>) =>
    setSubStyle((cur) => {
      const next = { ...cur, ...patch };
      saveSubStyle(next);
      return next;
    });

  const submitGoto = () => {
    if (goto === null) return;
    const t = parseTime(goto);
    if (t === null) return;
    setGoto(null);
    if (probe && duration) void startAt(Math.min(t, duration - 5), audio, sub, probe);
  };

  /** Applique audio + sous-titres en une seule relance du flux, puis ferme le panneau. */
  const confirmPanel = () => {
    setPanel(false);
    if (!probe) return;
    const a = draftAudio;
    const s = draftSub;
    if (a === audio && s === sub) return;
    if (a !== audio) {
      setAudio(a);
      const lang = normLang(probe.audio[a]?.lang);
      if (lang) {
        prefs.current = { ...prefs.current, audio_lang: lang };
        void setPrefs({ audio_lang: lang });
      }
    }
    if (s !== sub) {
      setSub(s);
      const lang = s === null ? "off" : normLang(probe.subs[s]?.lang) ?? prefs.current.subtitle_lang;
      prefs.current = { ...prefs.current, subtitle_lang: lang };
      void setPrefs({ subtitle_lang: lang });
    }
    diag("relay.tracks", { audio: a, sub: s });
    void startAt(now, a, s, probe);
  };

  const fullscreen = () => {
    const el = wrap.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => undefined);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (goto !== null || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "Escape") {
        if (stylePanel) setStylePanel(false);
        else if (panel) cancelPanel();
        else if (!document.fullscreenElement) onClose();
      } else if (panel && e.key === "Enter") {
        e.preventDefault();
        confirmPanel();
      } else if (panel || stylePanel) {
        return;
      } else if (e.key === "g" || e.key === "G") {
        shiftSubs(-0.1);
      } else if (e.key === "h" || e.key === "H") {
        shiftSubs(0.1);
      } else if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowRight") seekBy(10);
      else if (e.key === "ArrowLeft") seekBy(-10);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const audioList = useMemo(
    () =>
      (probe?.audio ?? []).map((t) => ({
        ...t,
        label: langLabel(t.lang, t.title),
        detail: [t.codec?.toUpperCase(), channelsLabel(t.channels)].filter(Boolean).join(" · "),
      })),
    [probe],
  );
  const subList = useMemo(
    () =>
      (probe?.subs ?? []).map((t) => ({
        ...t,
        label: langLabel(t.lang, t.title),
        detail: [t.forced ? "Forcés" : null, t.text ? null : "Image, non pris en charge"].filter(Boolean).join(" · "),
      })),
    [probe],
  );

  const shown = scrub ?? now;

  return (
    <div className="player relay" ref={wrap} onMouseMove={showControls} onTouchStart={showControls}>
      <video
        ref={video}
        className="relay-video"
        playsInline
        onClick={togglePlay}
        onTimeUpdate={onTime}
        onPlaying={() => {
          setPlaying(true);
          setLoading(false);
          showControls();
        }}
        onPause={() => setPlaying(false)}
        onWaiting={() => setLoading(true)}
        onCanPlay={() => setLoading(false)}
        onError={onVideoError}
      />
      {cueText && (
        <div className={`relay-cue size-${subStyle.size} color-${subStyle.color} bg-${subStyle.bg} pos-${subStyle.pos}`}>
          <span>{cueText}</span>
        </div>
      )}
      {loading && !error && <div className="relay-spinner" aria-label="Chargement" />}

      <div className={`relay-top ${controls ? "" : "hidden"}`}>
        <button className="ghost" onClick={onClose}>← Retour</button>
        <span className="player-title">{request.title}</span>
        <button className="ghost" onClick={() => void sendDiag(`manual: ${request.title}`)}>🩺</button>
      </div>

      <div className={`relay-bar ${controls ? "" : "hidden"}`}>
        {duration ? (
          <input
            type="range"
            className="relay-seek"
            min={0}
            max={duration}
            step={1}
            value={shown}
            onChange={(e) => setScrub(Number(e.target.value))}
            onMouseUp={() => scrub !== null && (seekTo(scrub), setScrub(null))}
            onTouchEnd={() => scrub !== null && (seekTo(scrub), setScrub(null))}
            onKeyUp={() => scrub !== null && (seekTo(scrub), setScrub(null))}
          />
        ) : (
          <div className="relay-live">● EN DIRECT</div>
        )}
        <div className="relay-buttons">
          <button onClick={togglePlay} aria-label={playing ? "Pause" : "Lecture"}>{playing ? "❚❚" : "▶"}</button>
          {duration ? (
            <>
              <button onClick={() => seekBy(-10)} aria-label="Reculer de 10 secondes">↺10</button>
              <button onClick={() => seekBy(30)} aria-label="Avancer de 30 secondes">30↻</button>
            </>
          ) : null}
          {duration ? (
            <button className="relay-time" onClick={() => setGoto("")} title="Aller à un moment précis">
              {fmt(shown)} / {fmt(duration)}
            </button>
          ) : (
            <span className="relay-time">{fmt(shown)}</span>
          )}
          <span className="spacer" />
          {(audioList.length > 1 || subList.length > 0) && (
            <button className="relay-tracks-btn" onClick={openPanel}>Audio & sous-titres</button>
          )}
          {sub !== null && (
            <button className="relay-tracks-btn" onClick={() => setStylePanel(true)} aria-label="Réglages des sous-titres">
              Aa{subDelay ? ` ${subDelay > 0 ? "+" : ""}${subDelay.toFixed(1)}s` : ""}
            </button>
          )}
          <button onClick={fullscreen} aria-label="Plein écran">⛶</button>
        </div>
      </div>

      {error && (
        <div className="toast error">
          <div>{error}</div>
          <div className="row-actions diag-actions">
            <button className="ghost" onClick={() => probe && void startAt(now, audio, sub, probe)}>Réessayer</button>
          </div>
        </div>
      )}

      {panel && (
        <div className="tracks-panel" onClick={cancelPanel}>
          <div className="tracks-card" onClick={(e) => e.stopPropagation()}>
            <div>
              <h4>Audio</h4>
              {audioList.map((t) => (
                <button key={t.index} className={t.index === draftAudio ? "on" : ""} onClick={() => setDraftAudio(t.index)}>
                  <span>{t.label}</span>
                  {t.detail && <small>{t.detail}</small>}
                </button>
              ))}
            </div>
            <div>
              <h4>Sous-titres</h4>
              <button className={draftSub === null ? "on" : ""} onClick={() => setDraftSub(null)}>
                <span>Désactivés</span>
              </button>
              {subList.map((t) => (
                <button key={t.index} className={t.index === draftSub ? "on" : ""} disabled={!t.text} onClick={() => setDraftSub(t.index)}>
                  <span>{t.label}</span>
                  {t.detail && <small>{t.detail}</small>}
                </button>
              ))}
            </div>
            <p className="hint">Ton choix est mémorisé et appliqué automatiquement aux prochaines vidéos.</p>
            <div className="tracks-actions">
              <button className="ghost" onClick={cancelPanel}>Annuler</button>
              <button className="primary" onClick={confirmPanel}>Valider</button>
            </div>
          </div>
        </div>
      )}
      {stylePanel && (
        <div className="tracks-panel" onClick={() => setStylePanel(false)}>
          <div className="tracks-card sub-settings" onClick={(e) => e.stopPropagation()}>
            <div className="full">
              <h4>Décalage des sous-titres</h4>
              <div className="seg">
                <button onClick={() => shiftSubs(-1)}>−1 s</button>
                <button onClick={() => shiftSubs(-0.1)}>−0,1 s</button>
                <strong className="delay">{subDelay > 0 ? "+" : ""}{subDelay.toFixed(1).replace(".", ",")} s</strong>
                <button onClick={() => shiftSubs(0.1)}>+0,1 s</button>
                <button onClick={() => shiftSubs(1)}>+1 s</button>
                {subDelay !== 0 && <button onClick={resetSubs}>Remettre à 0</button>}
              </div>
              <p className="hint">« + » si les sous-titres arrivent trop tôt, « − » s'ils arrivent trop tard. Raccourcis clavier : G / H. Mémorisé pour cette vidéo.</p>
            </div>
            <div>
              <h4>Taille</h4>
              <div className="seg">
                {(["s", "m", "l", "xl"] as const).map((v) => (
                  <button key={v} className={subStyle.size === v ? "on" : ""} onClick={() => updateStyle({ size: v })}>
                    {{ s: "Petite", m: "Normale", l: "Grande", xl: "Très grande" }[v]}
                  </button>
                ))}
              </div>
              <h4>Couleur</h4>
              <div className="seg">
                {(["white", "yellow"] as const).map((v) => (
                  <button key={v} className={subStyle.color === v ? "on" : ""} onClick={() => updateStyle({ color: v })}>
                    {{ white: "Blanc", yellow: "Jaune" }[v]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <h4>Fond</h4>
              <div className="seg">
                {(["none", "soft", "solid"] as const).map((v) => (
                  <button key={v} className={subStyle.bg === v ? "on" : ""} onClick={() => updateStyle({ bg: v })}>
                    {{ none: "Aucun", soft: "Léger", solid: "Opaque" }[v]}
                  </button>
                ))}
              </div>
              <h4>Position</h4>
              <div className="seg">
                {(["low", "high"] as const).map((v) => (
                  <button key={v} className={subStyle.pos === v ? "on" : ""} onClick={() => updateStyle({ pos: v })}>
                    {{ low: "En bas", high: "Plus haut" }[v]}
                  </button>
                ))}
              </div>
            </div>
            <div className={`sub-preview relay-cue size-${subStyle.size} color-${subStyle.color} bg-${subStyle.bg}`}>
              <span>Aperçu des sous-titres</span>
            </div>
            <div className="tracks-actions">
              <button className="primary" onClick={() => setStylePanel(false)}>Fermer</button>
            </div>
          </div>
        </div>
      )}

      {goto !== null && (
        <div className="tracks-panel" onClick={() => setGoto(null)}>
          <form
            className="tracks-card goto-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              submitGoto();
            }}
          >
            <h4>Aller à…</h4>
            <input
              autoFocus
              inputMode="text"
              placeholder="ex. 1:05:30, 1h05 ou 65"
              value={goto}
              onChange={(e) => setGoto(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setGoto(null)}
            />
            <p className="hint">
              {goto && parseTime(goto) === null
                ? "Format non reconnu."
                : goto
                  ? `→ ${fmt(Math.min(parseTime(goto) ?? 0, (duration ?? 0) - 5))} sur ${fmt(duration ?? 0)}`
                  : "Un nombre seul = des minutes."}
            </p>
            <div className="tracks-actions">
              <button type="button" className="ghost" onClick={() => setGoto(null)}>Annuler</button>
              <button type="submit" className="primary" disabled={!goto || parseTime(goto) === null}>Aller</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/** Message lisible, sans URL (les URL IPTV contiennent les identifiants). */
function friendly(raw: string): string {
  const noUrl = raw.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  if (/timed out|timeout/i.test(raw))
    return "Le relais n'arrive pas à joindre le serveur IPTV (délai dépassé). " + noUrl;
  return noUrl || "Erreur du relais.";
}

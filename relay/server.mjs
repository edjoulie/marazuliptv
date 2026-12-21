// marazuliptv relay
// - Fetches IPTV streams server-side (no CORS problem in the browser)
// - Copies the video, converts the selected audio track to AAC stereo (Dolby/DTS become playable)
// - Extracts the selected text subtitle track as WebVTT cues
// - Only for signed-in marazuliptv users, and only towards the hosts of their own playlists
import http from "node:http";
import { spawn } from "node:child_process";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT || 8080);
const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_ANON_KEY;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "http://tv.lhib.io").split(",").map((s) => s.trim());
const UA = process.env.STREAM_USER_AGENT || "VLC/3.0.20 LibVLC/3.0.20";
const TEST_MODE = process.env.RELAY_TEST === "1"; // local tests only: skips Supabase auth

const COPY_VIDEO = new Set(["h264", "hevc", "av1", "vp9"]);
const TEXT_SUBS = new Set(["subrip", "srt", "ass", "ssa", "webvtt", "mov_text", "text"]);

/* ------------------------------------------------------------------ helpers */

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && (ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes("*"))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 100_000) throw new Error("body too large");
  }
  return data ? JSON.parse(data) : {};
}

/* --------------------------------------------------------------------- auth */

const authCache = new Map(); // token -> { userId, hosts:Set, exp }

async function authenticate(req) {
  if (TEST_MODE) return { userId: "test", hosts: null };
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const hit = authCache.get(token);
  if (hit && hit.exp > Date.now()) return hit;
  const headers = { apikey: SB_KEY, Authorization: `Bearer ${token}` };
  const u = await fetch(`${SB_URL}/auth/v1/user`, { headers });
  if (!u.ok) return null;
  const user = await u.json();
  const p = await fetch(`${SB_URL}/rest/v1/playlists?select=server,m3u_url`, { headers });
  const rows = p.ok ? await p.json() : [];
  const hosts = new Set();
  for (const r of rows) {
    for (const v of [r.server, r.m3u_url]) {
      try {
        if (v) hosts.add(new URL(/^https?:\/\//.test(v) ? v : `http://${v}`).host);
      } catch {
        /* ignore */
      }
    }
  }
  const entry = { userId: user.id, hosts, exp: Date.now() + 5 * 60_000 };
  authCache.set(token, entry);
  return entry;
}

function allowedUrl(auth, url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol)) return false;
  return auth.hosts === null || auth.hosts.has(u.host);
}

/* -------------------------------------------------------------------- probe */

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let out = "";
    let err = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(timer);
      const last = err.trim().split("\n").pop() || `exit ${code}`;
      // Ne jamais renvoyer l'URL : elle contient les identifiants IPTV.
      code === 0 ? resolve(out) : reject(new Error(last.replace(/https?:\/\/\S+/g, "<flux>")));
    });
  });
}

async function probe(url) {
  const out = await run(
    "ffprobe",
    ["-v", "error", "-user_agent", UA, "-print_format", "json", "-show_format", "-show_streams", url],
    25_000,
  );
  const info = JSON.parse(out);
  const streams = info.streams || [];
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const audio = streams
    .filter((s) => s.codec_type === "audio")
    .map((s, i) => ({
      index: i,
      lang: s.tags?.language || null,
      title: s.tags?.title || null,
      codec: s.codec_name,
      channels: s.channels,
      default: !!s.disposition?.default,
    }));
  const subs = streams
    .filter((s) => s.codec_type === "subtitle")
    .map((s, i) => ({
      index: i,
      lang: s.tags?.language || null,
      title: s.tags?.title || null,
      codec: s.codec_name,
      text: TEXT_SUBS.has(s.codec_name),
      forced: !!s.disposition?.forced,
    }));
  const duration = Number(info.format?.duration);
  // Interlaced source (TV channels in 1080i): remembered so that, if re-encoding is requested,
  // the picture is also deinterlaced.
  const interlaced = !!v && !!v.field_order && !["progressive", "unknown"].includes(v.field_order);
  interlacedByUrl.set(url, interlaced);
  console.log(
    `[diag] probe ${(url.split("?")[0].split("/").pop().match(/\.(\w{1,5})$/) || [, "?"])[1]} -> video=${v ? `${v.codec_name} ${v.profile || ""} ${v.width}x${v.height} ${v.field_order || "?"} ${v.pix_fmt || ""} level=${v.level}` : "aucune"} audio=${audio.map((a) => a.codec).join(",")}`,
  );
  if (interlaced) console.log(`[diag] source entrelacée (${v.field_order}, ${v.codec_name} ${v.width}x${v.height}) : copiée telle quelle, désentrelacée seulement en mode compatibilité`);
  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, fieldOrder: v.field_order || null, pixFmt: v.pix_fmt || null } : null,
    audio,
    subs,
  };
}

/* ----------------------------------------------------------------- sessions */

const sessions = new Map(); // id -> session
const interlacedByUrl = new Map(); // url -> true when the probed video is interlaced
const byUser = new Map(); // userId -> session id (one stream per user: IPTV accounts often allow a single connection)

function parseVtt(session) {
  // Consume complete cue blocks from the buffer.
  const parts = session.vttBuf.split(/\r?\n\r?\n/);
  session.vttBuf = parts.pop() ?? "";
  for (const block of parts) {
    const lines = block.split(/\r?\n/);
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const m = lines[i].match(/([\d:.]+)\s*-->\s*([\d:.]+)/);
    if (!m) continue;
    const toSec = (t) => t.split(":").reduce((acc, x) => acc * 60 + Number(x), 0);
    const text = lines.slice(i + 1).join("\n").trim();
    if (text) session.cues.push({ start: toSec(m[1]) + session.cueShift, end: toSec(m[2]) + session.cueShift, text });
  }
}

function stopSession(id) {
  const s = sessions.get(id);
  if (!s) return Promise.resolve();
  sessions.delete(id);
  if (byUser.get(s.userId) === id) byUser.delete(s.userId);
  try {
    s.reader?.destroy();
  } catch {
    /* ignore */
  }
  return killAndWait(s.proc);
}

/** Kills ffmpeg and waits until it has really exited, so its IPTV connection is closed
 *  before a new one opens (IPTV accounts allow few simultaneous connections). */
function killAndWait(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 3000);
    proc.once("close", () => {
      clearTimeout(t);
      resolve();
    });
    try {
      proc.kill("SIGKILL");
    } catch {
      clearTimeout(t);
      resolve();
    }
  });
}

/**
 * Where a copied-video stream really starts after a seek: ffmpeg does not always land on the
 * keyframe just before `start`, so the session itself writes its first timestamps (framecrc, fd 4).
 * Returns the time (s) that maps to 0 in the produced MP4, or null.
 */
function firstTimestamp(out) {
  const tb = new Map();
  let min = Infinity;
  for (const line of out.split("\n")) {
    const t = line.match(/^#tb (\d+): (\d+)\/(\d+)/);
    if (t) tb.set(t[1], Number(t[2]) / Number(t[3]));
    const f = line.match(/^(\d+),\s*(-?\d+),\s*(-?\d+)/);
    if (f && tb.has(f[1])) min = Math.min(min, Number(f[2]) * tb.get(f[1]));
  }
  return Number.isFinite(min) ? min : null;
}

/** Waits (max `ms`) for the first timestamps of a session's stream. */
function waitFirstTs(session, ms = 20_000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => done(null), ms);
    const done = (z) => {
      clearTimeout(timer);
      session.onFirstTs = null;
      resolve(z);
    };
    session.onFirstTs = done;
  });
}

function startSession(auth, { url, audio = 0, sub = null, start = 0, videoCodec = "h264", transcode = false }, offset = start, absolute = false) {
  const id = crypto.randomBytes(16).toString("hex");
  // Interlaced H.264 is copied as is (Chrome decodes it): re-encoding costs far too much CPU on a
  // small server (an Atom cannot re-encode 1080i in real time). Re-encoding only on request.
  const deint = interlacedByUrl.get(url) === true;
  const copy = COPY_VIDEO.has(videoCodec) && !transcode;
  const args = ["-hide_banner", "-loglevel", "error", "-user_agent", UA];
  if (/^https?:/.test(url)) args.push("-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5");
  if (absolute) {
    // Copied video: start where the demuxer lands (a keyframe) for audio AND subtitles too,
    // keep source timestamps; the MP4 starts at `offset`, subtitles stay in absolute time.
    args.push("-ss", String(start), "-noaccurate_seek", "-copyts", "-i", url);
  } else {
    if (start > 0) args.push("-ss", String(start));
    args.push("-i", url);
  }
  // Output 1: fragmented MP4 (video copied when possible, audio -> AAC stereo)
  args.push("-map", "0:v:0", "-map", `0:a:${Number(audio)}?`);
  if (copy) {
    args.push("-c:v", "copy");
    if (videoCodec === "hevc") args.push("-tag:v", "hvc1");
  } else {
    // Compatibility mode: deinterlace (TV channels are often 1080i, which Chrome cannot decode),
    // cap at 720p so a modest PC keeps up in real time, keyframe every ~2 s for quick starts.
    // Light settings so a modest CPU keeps up: 540p max, ultrafast, multithreaded.
    args.push(
      "-vf", `${deint ? "yadif=mode=send_frame," : ""}scale=-2:'min(540,ih)':flags=fast_bilinear`,
      "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-crf", "24", "-pix_fmt", "yuv420p",
      "-g", "50", "-sc_threshold", "0", "-threads", "0",
    );
  }
  args.push("-c:a", "aac", "-b:a", "192k", "-ac", "2");
  args.push("-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1");
  // Output 2: subtitles as WebVTT on fd 3
  if (sub !== null && sub !== undefined) {
    args.push("-map", `0:s:${Number(sub)}`, "-c:s", "webvtt", "-f", "webvtt", "pipe:3");
  }
  // Output 3 (copied video after a seek): first timestamps of the stream, on fd 4.
  // Same process, same IPTV connection: tells where the MP4 really starts (no second connection).
  if (absolute) {
    args.push("-map", "0:v:0", "-map", `0:a:${Number(audio)}?`, "-c", "copy", "-frames:v", "1", "-flush_packets", "1", "-f", "framecrc", "pipe:4");
  }

  const session = { id, userId: auth.userId, args, offset, cueShift: absolute ? 0 : offset, proc: null, cues: [], vttBuf: "", stderr: "", ended: false, reader: null, created: Date.now() };
  spawnFfmpeg(session);
  sessions.set(id, session);
  byUser.set(auth.userId, id);
  // Drop sessions nobody connected to.
  setTimeout(() => {
    if (sessions.get(id) && !session.reader) stopSession(id);
  }, 60_000);
  return session;
}

/** (Re)starts ffmpeg for a session. Used again when the browser reopens the video URL. */
function spawnFfmpeg(session) {
  const proc = spawn("ffmpeg", session.args, { stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] });
  // stdout is kept in memory until the browser connects (max 32 MB), so ffmpeg never blocks
  // on a full pipe before it has written its first timestamps (fd 4).
  session.buf = [];
  session.bufLen = 0;
  session.streaming = false;
  proc.stdout.on("data", (d) => {
    if (session.proc !== proc) return;
    const r = session.reader;
    if (r && session.streaming) {
      if (!r.write(d)) {
        proc.stdout.pause();
        r.once("drain", () => proc.stdout.resume());
      }
      return;
    }
    session.buf.push(d);
    session.bufLen += d.length;
    if (session.bufLen > 32 * 1024 * 1024) proc.stdout.pause();
    session.onBuf?.();
  });
  proc.on("close", () => {
    if (session.proc !== proc) return;
    session.onBuf?.();
    if (session.streaming) session.reader?.end();
  });
  // fd 4 stays open as long as the film plays (audio keeps flowing): answer as soon as the
  // first video packet is there, then just drain it.
  let crc = "";
  let found = false;
  proc.stdio[4]?.on("data", (d) => {
    if (found) return;
    crc += d.toString("utf8");
    if (/^0,\s*-?\d+/m.test(crc)) {
      found = true;
      session.onFirstTs?.(firstTimestamp(crc));
    }
  });
  proc.stdio[4]?.on("end", () => session.onFirstTs?.(firstTimestamp(crc)));
  proc.on("close", () => session.onFirstTs?.(firstTimestamp(crc)));
  session.proc = proc;
  session.cues = [];
  session.vttBuf = "";
  session.ended = false;
  proc.stderr.on("data", (d) => (session.stderr = (session.stderr + d).slice(-4000)));
  proc.stdio[3]?.on("data", (d) => {
    if (session.proc !== proc) return;
    session.vttBuf += d.toString("utf8");
    parseVtt(session);
  });
  proc.on("close", (code, sig) => {
    // Never log URLs: they contain the IPTV credentials.
    const tail = session.stderr.replace(/https?:\/\/\S+/g, "<flux>").trim().split("\n").slice(-3).join(" | ");
    console.log(`[diag] ffmpeg ${session.id.slice(0, 6)} fin code=${code} sig=${sig} duree=${((Date.now() - session.created) / 1000).toFixed(1)}s ${tail}`);
    if (session.proc !== proc) return;
    session.ended = true;
    session.vttBuf += "\n\n";
    parseVtt(session);
  });
  return proc;
}

/* ------------------------------------------------------------------- server */

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.url !== "/health" && req.method !== "OPTIONS" && !req.url.includes("/subs")) {
    const t0 = Date.now();
    res.on("close", () =>
      console.log(`[diag] ${req.method} ${req.url.replace(/\/s\/([a-f0-9]{6})[a-f0-9]+/, "/s/$1")} -> ${res.statusCode} ${Date.now() - t0}ms ua=${(req.headers["user-agent"] || "").slice(0, 70)}`),
    );
  }
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const url = new URL(req.url, "http://relay");

  try {
    if (url.pathname === "/health") return json(res, 200, { ok: true, sessions: sessions.size });

    // Video and subtitles are addressed by an unguessable session id (a <video> tag cannot send headers).
    const m = url.pathname.match(/^\/s\/([a-f0-9]{32})\/(video|subs)$/);
    if (m && req.method === "GET") {
      const s = sessions.get(m[1]);
      if (!s) return json(res, 404, { error: "session inconnue ou expirée" });
      if (m[2] === "subs") {
        const since = Number(url.searchParams.get("since") || 0);
        return json(res, 200, { cues: s.cues.slice(since), next: s.cues.length, done: s.ended });
      }
      // Some browsers (Chrome on Android in particular) open the video URL a second time:
      // restart ffmpeg for the new connection instead of refusing it.
      let proc = s.proc;
      const delivered = s.streaming && (proc.exitCode !== null || proc.signalCode !== null);
      if (s.reader || delivered) {
        const old = s.reader;
        s.reader = null;
        try {
          old.destroy();
        } catch {
          /* ignore */
        }
        await killAndWait(proc);
        if (sessions.get(s.id) !== s) return json(res, 404, { error: "session inconnue ou expirée" });
        proc = spawnFfmpeg(s);
      }
      s.reader = res;
      // N'envoie le 200 qu'une fois les premiers octets reçus : si ffmpeg échoue tout de suite
      // (ex. 429 Too Many Requests du fournisseur), le navigateur reçoit une vraie erreur.
      const ok = await new Promise((resolve) => {
        const check = () => {
          if (s.proc !== proc) return resolve(false);
          if (s.bufLen > 0) return resolve(true);
          if (proc.exitCode !== null || proc.signalCode !== null) return resolve(false);
          s.onBuf = () => {
            s.onBuf = null;
            check();
          };
        };
        check();
      });
      if (s.reader !== res) return res.end(); // replaced by a newer connection meanwhile
      if (!ok) {
        s.reader = null;
        const busy = /429|Too Many Requests/i.test(s.stderr || "");
        return json(res, busy ? 429 : 502, { error: busy ? "fournisseur IPTV : trop de connexions, réessaie dans une minute" : "flux IPTV indisponible" });
      }
      res.writeHead(200, { "Content-Type": "video/mp4", "Cache-Control": "no-store" });
      for (const chunk of s.buf) res.write(chunk);
      s.buf = [];
      s.bufLen = 0;
      s.streaming = true;
      proc.stdout.resume();
      if (proc.exitCode !== null || proc.signalCode !== null) res.end();
      res.on("close", () => {
        if (s.reader !== res) return; // replaced by a newer connection
        s.reader = null;
        try {
          proc.kill("SIGKILL");
        } catch {
          /* ignore */
        }
        setTimeout(() => sessions.get(s.id) === s && !s.reader && stopSession(s.id), 30 * 60_000);
      });
      return;
    }

    if (req.method !== "POST") return json(res, 404, { error: "not found" });
    const auth = await authenticate(req);
    if (!auth) return json(res, 401, { error: "non connecté" });
    const body = await readBody(req);
    if (!allowedUrl(auth, body.url)) return json(res, 403, { error: "hôte non autorisé (pas dans tes playlists)" });

    if (url.pathname === "/probe") {
      // Une seule connexion IPTV à la fois : on ferme un flux encore ouvert avant d'analyser le suivant.
      const previous = byUser.get(auth.userId);
      if (previous) await stopSession(previous);
      try {
        return json(res, 200, await probe(body.url));
      } catch (e) {
        console.log(`[diag] probe KO: ${e.message}`);
        return json(res, 502, { error: `analyse impossible : ${e.message}` });
      }
    }
    if (url.pathname === "/session") {
      const start = Math.max(0, Number(body.start) || 0);
      const copy = COPY_VIDEO.has(body.videoCodec || "h264") && !body.transcode;
      // Re-encoded video starts exactly at `start`; copied video starts on the previous keyframe.
      // One IPTV connection at a time: close the previous stream before probing/opening the next one.
      const previous = byUser.get(auth.userId);
      if (previous) await stopSession(previous);
      const absolute = copy && start > 0;
      const s = startSession(auth, { ...body, start }, start, absolute);
      if (absolute) {
        const z = await waitFirstTs(s);
        // z = where this very stream starts (ffmpeg can land on the keyframe before OR after `start`).
        // Fallback if ffmpeg said nothing: `start` (the keyframe is usually close).
        s.offset = z !== null ? Math.max(0, z) : start;
        console.log(`[diag] session ${s.id.slice(0, 6)} seek ${start}s -> ${z === null ? "?" : z.toFixed(2)}s`);
      }
      return json(res, 200, { id: s.id, offset: s.offset });
    }
    if (url.pathname === "/stop") {
      const id = byUser.get(auth.userId);
      if (id) await stopSession(id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "not found" });
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => console.log(`relay listening on :${PORT}${TEST_MODE ? " (TEST MODE, no auth)" : ""}`));

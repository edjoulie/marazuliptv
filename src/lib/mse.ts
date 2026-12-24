/**
 * Lecture sous Safari (Mac, iPhone, iPad) : il refuse une vidéo envoyée d'un seul trait par le relais
 * (il veut la demander par plages d'octets). On lit donc le flux nous-mêmes et on le donne au lecteur
 * par morceaux (Media Source Extensions). Les autres navigateurs gardent la lecture directe.
 */
type Source = MediaSource & { streaming?: boolean };
type SourceClass = { new (): Source; isTypeSupported(type: string): boolean };

const AHEAD = 60; // secondes d'avance chargées au plus
const BEHIND = 30; // secondes gardées derrière la lecture
const PIECE = 1_000_000; // octets donnés au lecteur à la fois

/** Vrai pour Safari et pour tous les navigateurs d'iPhone / iPad, qui utilisent son moteur. */
export const isWebKit = (ua: string) => /AppleWebKit/.test(ua) && !/Chrom(e|ium)\/|Android/.test(ua);

function sourceClass(): SourceClass | null {
  const w = window as unknown as { MediaSource?: SourceClass; ManagedMediaSource?: SourceClass };
  return w.MediaSource ?? w.ManagedMediaSource ?? null; // iPhone : seulement le second
}
export const needsMse = () => (isWebKit(navigator.userAgent) || localStorage.getItem("mz.mse") === "1") && !!sourceClass();

const hex = (n: number) => n.toString(16).padStart(2, "0");
const text = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/** Taille de l'en-tête du MP4 (jusqu'à la fin de « moov »), ou 0 s'il n'est pas encore entier. */
export function headerSize(b: Uint8Array): number {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 0; at + 8 <= b.length; ) {
    const size = view.getUint32(at);
    if (size < 8) return 0;
    if (text(b, at + 4) === "moov") return at + size <= b.length ? at + size : 0;
    at += size;
  }
  return 0;
}

/** Type exact du flux, exigé par le navigateur : « video/mp4; codecs="avc1.640028,mp4a.40.2" ». */
export function mimeType(header: Uint8Array): string | null {
  const find = (name: string) => {
    for (let i = 0; i + 4 <= header.length; i++) if (header[i] === name.charCodeAt(0) && text(header, i) === name) return i + 4;
    return -1;
  };
  let video = "";
  const avc = find("avcC");
  const hevc = find("hvcC");
  if (avc > 0) video = `avc1.${hex(header[avc + 1])}${hex(header[avc + 2])}${hex(header[avc + 3])}`;
  else if (hevc > 0) {
    const b = header.subarray(hevc);
    let compat = 0;
    for (let i = 0; i < 32; i++) if (b[2 + (i >> 3)] & (0x80 >> (i & 7))) compat += 2 ** i;
    const limits = [...b.subarray(6, 12)];
    while (limits.length && !limits.at(-1)) limits.pop();
    video = ["hvc1", `${["", "A", "B", "C"][b[1] >> 6]}${b[1] & 31}`, compat.toString(16), `${b[1] & 32 ? "H" : "L"}${b[12]}`, ...limits.map((x) => x.toString(16))].join(".");
  }
  if (!video) return null;
  return `video/mp4; codecs="${video}${find("mp4a") > 0 ? ",mp4a.40.2" : ""}"`;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Branche le flux sur le lecteur et renvoie de quoi l'arrêter. Une panne devient une erreur ordinaire
 * de la balise vidéo : le lecteur la traite comme avec les autres navigateurs.
 */
export function feedVideo(video: HTMLVideoElement, url: string, log: (what: string) => void): () => void {
  const Class = sourceClass()!;
  const ms = new Class();
  const ctl = new AbortController();
  const address = URL.createObjectURL(ms);
  if (!("MediaSource" in window)) video.disableRemotePlayback = true; // exigé sur iPhone
  video.src = address;

  const stopped = () => ctl.signal.aborted || ms.readyState === "closed";
  const once = (target: EventTarget, name: string) => new Promise<void>((r) => target.addEventListener(name, () => r(), { once: true, signal: ctl.signal }));

  const run = async () => {
    if (ms.readyState !== "open") await once(ms, "sourceopen");
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok || !res.body) throw new Error(`relais ${res.status}`);
    const reader = res.body.getReader();

    let head = new Uint8Array(0);
    while (!headerSize(head)) {
      const { value, done } = await reader.read();
      if (done || head.length > 5_000_000) throw new Error("flux vide");
      const next = new Uint8Array(head.length + value.length);
      next.set(head);
      next.set(value, head.length);
      head = next;
    }
    const type = mimeType(head.subarray(0, headerSize(head)));
    log(type ?? "type inconnu");
    if (!type || !Class.isTypeSupported(type)) throw new Error("format refusé");
    if (stopped()) return;
    ms.duration = Infinity;
    const sb = ms.addSourceBuffer(type);

    const settle = async () => {
      while (sb.updating && !stopped()) await Promise.race([once(sb, "updateend"), pause(1000)]);
    };
    const ahead = () => (sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) - video.currentTime : 0);
    /** Safari attend sans fin devant un petit trou (la première image n'est pas toujours à 0) : on le saute. */
    const nudge = () => {
      const t = video.currentTime;
      for (let i = 0; i < sb.buffered.length; i++) {
        const start = sb.buffered.start(i);
        if (t >= start && t < sb.buffered.end(i) - 0.05) return;
        if (start > t && start - t < 2) return void (video.currentTime = start + 0.01);
      }
    };
    const trim = async (keep: number) => {
      const until = video.currentTime - keep;
      if (!sb.buffered.length || until - sb.buffered.start(0) < 10) return;
      sb.remove(0, until);
      await settle();
    };
    const append = async (chunk: Uint8Array<ArrayBuffer>) => {
      while (!stopped()) {
        try {
          sb.appendBuffer(chunk);
          await settle();
          return;
        } catch (e) {
          if ((e as Error).name !== "QuotaExceededError") throw e;
          await trim(5); // mémoire pleine : on libère le passé, puis on attend que la lecture avance
          await pause(1000);
        }
      }
    };

    /* Petits morceaux : Safari en livre parfois de très gros d'un coup, qui satureraient sa mémoire. */
    let rest: Uint8Array<ArrayBuffer> | undefined = head;
    while (rest && !stopped()) {
      await append(rest.subarray(0, PIECE));
      if (stopped()) return;
      nudge();
      await trim(BEHIND);
      while (!stopped() && (ahead() > AHEAD || (ms.streaming === false && ahead() > 10))) {
        await pause(500);
        if (!stopped()) await trim(BEHIND);
      }
      if (stopped()) return;
      rest = rest.subarray(PIECE);
      if (rest.length) continue;
      const r = await reader.read();
      rest = r.done ? undefined : (r.value as Uint8Array<ArrayBuffer>);
    }
    if (!stopped()) {
      nudge();
      ms.endOfStream();
    }
  };

  run().catch((e: Error) => {
    if (ctl.signal.aborted) return;
    log(`arrêt : ${e.message}`);
    if (ms.readyState === "open") ms.endOfStream("network");
  });

  return () => {
    ctl.abort();
    URL.revokeObjectURL(address);
  };
}

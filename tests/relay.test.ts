import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { gunzipSync } from "node:zlib";
import { spawn, type ChildProcess } from "node:child_process";
import type { AddressInfo } from "node:net";

const png = Buffer.from("89504e470d0a1a0a", "hex");
const iptv = http.createServer((req, res) => {
  if (req.url === "/a.png") return res.writeHead(200, { "Content-Type": "image/png" }).end(png);
  if (req.url === "/a.svg") return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end("<svg/>");
  if (req.url === "/moved.png") return res.writeHead(302, { Location: "/a.png" }).end();
  res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":1}');
});
const procs: ChildProcess[] = [];
let src = "";

async function relay(port: number, env: Record<string, string>) {
  procs.push(spawn("node", ["relay/server.mjs"], { env: { ...process.env, RELAY_TEST: "1", SECRET_FILE: "/nonexistent/x", PORT: String(port), ...env }, stdio: "ignore" }));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) return base;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("relais non démarré");
}
const post = (base: string, path: string, body: unknown, headers = {}) => fetch(base + path, { method: "POST", body: JSON.stringify(body), headers });

let open = "";
let strict = "";
before(async () => {
  await new Promise<void>((r) => iptv.listen(0, "127.0.0.1", r));
  src = `http://127.0.0.1:${(iptv.address() as AddressInfo).port}`;
  [open, strict] = await Promise.all([relay(18791, { RELAY_ALLOW_PRIVATE: "1" }), relay(18792, {})]);
});
after(() => {
  procs.forEach((p) => p.kill());
  iptv.close();
});

test("catalogue : relayé et compressé", async () => {
  const r = await post(open, "/fetch", { url: `${src}/player_api.php?a=1` });
  assert.equal(r.headers.get("content-encoding"), "gzip");
  assert.deepEqual(await r.json(), { ok: 1 });
  const raw = await new Promise<Buffer>((resolve) => {
    const q = http.request(`${open}/fetch`, { method: "POST" }, async (res) => {
      const c: Buffer[] = [];
      for await (const x of res) c.push(x as Buffer);
      resolve(Buffer.concat(c));
    });
    q.end(JSON.stringify({ url: `${src}/x` }));
  });
  assert.equal(raw.toString(), '{"ok":1}');
  assert.throws(() => gunzipSync(raw));
});

test("affiches : clé obligatoire, images seulement, redirections suivies", async () => {
  const { key } = (await (await post(open, "/imgkey", {})).json()) as { key: string };
  const img = (k: string, p: string) => fetch(`${open}/img?k=${k}&u=${encodeURIComponent(src + p)}`);
  const ok = await img(key, "/moved.png");
  assert.equal(ok.status, 200);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), png);
  assert.equal((await img("", "/a.png")).status, 403);
  assert.equal((await img(key.slice(0, -1) + "z", "/a.png")).status, 403);
  assert.equal((await img(key, "/a.svg")).status, 404);
  assert.equal((await img(key, "/json")).status, 404);
});

test("le réseau de la maison est inaccessible", async () => {
  const { key } = (await (await post(strict, "/imgkey", {})).json()) as { key: string };
  for (const u of [src, src.replace("127.0.0.1", "localhost"), src.replace("127.0.0.1", "2130706433"), src.replace("127.0.0.1", "[::ffff:127.0.0.1]"), "http://192.168.0.87:8006"]) {
    assert.equal((await post(strict, "/fetch", { url: `${u}/player_api.php` })).status, 502, u);
    assert.equal((await fetch(`${strict}/img?k=${key}&u=${encodeURIComponent(`${u}/a.png`)}`)).status, 404, u);
  }
});

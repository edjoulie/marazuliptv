import { test } from "node:test";
import assert from "node:assert/strict";
import { headerSize, isWebKit, mimeType } from "../src/lib/mse.ts";

const box = (name: string, ...body: Uint8Array[]) => {
  const n = 8 + body.reduce((s, b) => s + b.length, 0);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(n);
  head.write(name, 4);
  return Buffer.concat([head, ...body]);
};
const b = (...x: number[]) => Buffer.from(x);

test("Safari et tout navigateur d'iPhone, mais ni Chrome, ni Edge, ni Android, ni Firefox", () => {
  const kit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.ok(isWebKit(`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${kit} Version/26.6.1 Safari/605.1.15`)); // Mac de Brigitte
  assert.ok(isWebKit(`Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ${kit} CriOS/130.0 Mobile/15E148 Safari/604.1`));
  assert.ok(!isWebKit("Mozilla/5.0 (X11) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0"));
  assert.ok(!isWebKit("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0 Mobile Safari/537.36"));
  assert.ok(!isWebKit("Mozilla/5.0 (Macintosh; rv:130.0) Gecko/20100101 Firefox/130.0"));
});

test("en-tête MP4 : taille et type du flux", () => {
  const avc = Buffer.concat([box("ftyp", b(1, 2, 3, 4)), box("moov", box("avcC", b(1, 0x64, 0, 0x28)), box("mp4a", b(0)))]);
  assert.equal(headerSize(avc), avc.length);
  assert.equal(headerSize(Buffer.concat([avc, box("moof", b(0))])), avc.length);
  assert.equal(headerSize(avc.subarray(0, avc.length - 1)), 0);
  assert.equal(mimeType(avc), 'video/mp4; codecs="avc1.640028,mp4a.40.2"');
  const hevc = box("moov", box("hvcC", b(1, 1, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93)));
  assert.equal(mimeType(hevc), 'video/mp4; codecs="hvc1.1.6.L93.90"');
  assert.equal(mimeType(box("moov", b(0, 0, 0, 0))), null);
});

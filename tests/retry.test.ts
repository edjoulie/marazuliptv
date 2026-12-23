import { test } from "node:test";
import assert from "node:assert/strict";
import { withRetry } from "../src/lib/retry.ts";

const seq = (...steps: (number | Error)[]) => {
  let n = 0;
  const run = async () => {
    const s = steps[Math.min(n++, steps.length - 1)];
    if (s instanceof Error) throw s;
    return new Response(null, { status: s });
  };
  return { run, calls: () => n };
};

test("coupure passagère : réessaie puis réussit", async () => {
  const s = seq(502, new Error("Relais injoignable"), 200);
  assert.equal((await withRetry(s.run, [1, 1, 1])).status, 200);
  assert.equal(s.calls(), 3);
});

test("autres réponses rendues telles quelles, sans nouvelle tentative", async () => {
  const s = seq(403);
  assert.equal((await withRetry(s.run, [1, 1])).status, 403);
  assert.equal(s.calls(), 1);
});

test("panne durable : message clair", async () => {
  const s = seq(502);
  await assert.rejects(withRetry(s.run, [1, 1, 1]), /fournisseur TV ne répond pas \(502\)/);
  assert.equal(s.calls(), 4);
  await assert.rejects(withRetry(seq(new Error("Relais injoignable")).run, [1]), /Relais injoignable/);
});

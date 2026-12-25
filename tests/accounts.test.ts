import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

/* La fonction Supabase « accounts » face à une fausse base. */
type Row = { id: string; email: string; name: string | null; status: string; created_at: string };
const ADMIN = "11111111-1111-1111-1111-111111111111";
const USER = "22222222-2222-2222-2222-222222222222";
let rows: Row[] = [];
let invites: string[] = [];
let inviteError: { status: number; code: string } | null = null;
let handler: (r: Request) => Promise<Response>;

const env: Record<string, string> = { SUPABASE_URL: "http://sb", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" };
Object.assign(globalThis, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => (handler = h) } });
globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  const u = new URL(input);
  const headers = init.headers as Record<string, string>;
  const body = init.body ? JSON.parse(String(init.body)) : null;
  const eq = (k: string) => u.searchParams.get(k)?.replace(/^eq\./, "");
  if (u.pathname === "/auth/v1/user") {
    const id = { "Bearer admin": ADMIN, "Bearer user": USER }[headers.Authorization];
    return id ? Response.json({ id, email: id === USER ? "user@exemple.fr" : "admin@exemple.fr" }) : Response.json({}, { status: 401 });
  }
  assert.equal(headers.Authorization, "Bearer service");
  if (u.pathname === "/auth/v1/invite") {
    if (inviteError) return Response.json({ error_code: inviteError.code }, { status: inviteError.status });
    invites.push(body.email);
    return Response.json({});
  }
  if (u.pathname.endsWith("/app_admins")) return Response.json(eq("user_id") === ADMIN ? [{ user_id: ADMIN }] : []);
  const match = rows.filter((r) => (!eq("id") || r.id === eq("id")) && (!eq("email") || r.email === eq("email")) && (!eq("status") || r.status === eq("status")));
  if (init.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${match.length}` } });
  if (init.method === "PATCH") match.forEach((r) => Object.assign(r, body));
  if (init.method === "POST") rows.push({ id: `33333333-3333-3333-3333-${String(rows.length).padStart(12, "0")}`, status: "pending", created_at: "", ...body });
  return init.method ? new Response(null, { status: 201 }) : Response.json(match);
}) as typeof fetch;
await import("../supabase/functions/accounts/index.ts");

const call = async (body: unknown, token = "") => {
  const r = await handler(new Request("http://f", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};
beforeEach(() => {
  rows = [];
  invites = [];
  inviteError = null;
});

test("demande : enregistrée une fois, réponse identique, adresse vérifiée", async () => {
  const a = await call({ action: "request", email: " Lea@Exemple.FR ", name: "Léa" });
  const b = await call({ action: "request", email: "lea@exemple.fr" });
  assert.deepEqual(a, { status: 200, body: { ok: true } });
  assert.deepEqual(b, a);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "lea@exemple.fr");
  assert.equal((await call({ action: "request", email: "pas-un-email" })).status, 400);
  assert.deepEqual(await call({ action: "request", email: "bot@exemple.fr", website: "x" }), a);
  assert.equal(rows.length, 1);
  assert.equal(invites.length, 0);
});

test("demande : plafond anti-abus", async () => {
  for (let i = 0; i < 15; i++) await call({ action: "request", email: `p${i}@exemple.fr` });
  assert.equal((await call({ action: "request", email: "trop@exemple.fr" })).status, 429);
});

test("décision : réservée à l'administrateur", async () => {
  await call({ action: "request", email: "lea@exemple.fr" });
  const id = rows[0].id;
  for (const [token, status] of [["", 401], ["fermee", 401], ["user", 403]] as const) assert.equal((await call({ action: "approve", id }, token)).status, status);
  assert.equal(invites.length, 0);
  assert.equal((await call({ action: "approve", id }, "admin")).status, 200);
  assert.deepEqual(invites, ["lea@exemple.fr"]);
  assert.equal(rows[0].status, "approved");
  assert.equal((await call({ action: "approve", id }, "admin")).status, 409);
  assert.equal(invites.length, 1);
});

test("refus définitif, nouvelle demande possible après une invitation perdue", async () => {
  await call({ action: "request", email: "non@exemple.fr" });
  await call({ action: "refuse", id: rows[0].id }, "admin");
  await call({ action: "request", email: "non@exemple.fr" });
  assert.equal(rows[0].status, "refused");
  rows[0].status = "approved";
  await call({ action: "request", email: "non@exemple.fr" });
  assert.equal(rows[0].status, "pending");
});

test("échec d'envoi : la demande reste en attente", async () => {
  await call({ action: "request", email: "lea@exemple.fr" });
  inviteError = { status: 500, code: "unexpected_failure" };
  assert.equal((await call({ action: "approve", id: rows[0].id }, "admin")).status, 502);
  assert.equal(rows[0].status, "pending");
  inviteError = { status: 422, code: "email_exists" };
  assert.match((await call({ action: "approve", id: rows[0].id }, "admin")).body.note, /déjà un compte/);
});

test("support et idées : adresse du compte si connecté, sinon adresse valable exigée ; plafond ; rien n'est annoncé envoyé à tort", async () => {
  const send = (b: object, token = "") => call({ action: "message", kind: "idea", text: "Une idée", ...b }, token);
  assert.equal((await send({ text: "  " }, "user")).status, 400);
  assert.equal((await send({ email: "pas-un-email" })).status, 400);
  assert.equal((await send({ text: "x".repeat(3001) }, "user")).status, 400);
  assert.deepEqual(await send({ email: "bot@exemple.fr", website: "x" }), { status: 200, body: { ok: true } });
  assert.equal(rows.length, 0);
  // Pas de mot de passe SMTP dans ce test : le message est gardé, mais on ne dit pas qu'il est parti.
  assert.equal((await send({ email: "autre@exemple.fr" }, "user")).status, 502);
  assert.equal(rows[0].email, "user@exemple.fr", "l'adresse saisie ne remplace pas celle du compte");
  assert.equal((await send({ email: " Lea@Exemple.fr " })).status, 502);
  assert.equal(rows[1].email, "lea@exemple.fr");
  for (let i = 0; i < 9; i++) await send({ email: "lea@exemple.fr" });
  assert.equal((await send({ email: "lea@exemple.fr" })).status, 429);
});

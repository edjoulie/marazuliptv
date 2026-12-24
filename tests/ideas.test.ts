import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

/* La fonction Supabase « tmdb », action « ideas », face à un faux TMDB. */
let asked: URL[] = [];
let handler: (r: Request) => Promise<Response>;
const env: Record<string, string> = { SUPABASE_URL: "http://sb", SUPABASE_ANON_KEY: "anon", TMDB_KEY: "k" };
Object.assign(globalThis, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => (handler = h) } });

const m = (id: number, o: object = {}) => ({ id, title: `Film ${id}`, original_title: `Film ${id}`, release_date: "2015-01-01", genre_ids: [35], vote_average: 7, vote_count: 500, popularity: id, ...o });
const recs: Record<string, object[]> = {
  "1": [m(10), m(11, { genre_ids: [27] }), m(12), m(13, { vote_average: 5 })],
  "2": [m(12), m(14, { release_date: "1990-01-01" })],
};
globalThis.fetch = (async (input: string) => {
  const u = new URL(input);
  if (u.host === "sb") return Response.json({ id: "u" });
  asked.push(u);
  const p = u.pathname.replace("/3", "");
  const id = p.split("/")[2];
  if (p.startsWith("/discover/")) return Response.json({ results: [m(10), m(50), m(51)], total_pages: 9 });
  if (p.endsWith("/recommendations")) return Response.json({ results: [] });
  if (p.endsWith("_credits")) return Response.json({ cast: [m(10)], crew: [{ ...m(12), job: "Director" }, { ...m(14), job: "Producer" }] });
  if (p === "/search/movie") return Response.json({ results: [m(1, { poster_path: "/a" })] });
  return Response.json({ ...m(Number(id)), genres: [{ id: 53 }, { id: 18 }, { id: 80 }], runtime: id === "12" ? 150 : 90, origin_country: id === "10" ? ["FR", "BE"] : ["US"], recommendations: { results: recs[id] ?? [] }, similar: { results: [] } });
}) as typeof fetch;
await import("../supabase/functions/tmdb/index.ts");

const ideas = async (q: object) => {
  const r = await handler(new Request("http://f", { method: "POST", body: JSON.stringify({ action: "ideas", ...q }) }));
  assert.equal(r.status, 200);
  const b = await r.json();
  return { close: b.close.map((x: { id: number }) => x.id), wide: b.wide.map((x: { id: number }) => x.id), more: b.more, first: b.wide[0] };
};
const discover = () => asked.filter((u) => u.pathname.includes("/discover/"));
beforeEach(() => void (asked = []));

test("sans critère : cinq pages, triées par popularité, sans documentaire", async () => {
  const r = await ideas({});
  assert.deepEqual(r.wide, [51, 50, 10]);
  assert.equal(r.first.rating, 7);
  assert.equal(r.more, true);
  assert.deepEqual(discover().map((u) => u.searchParams.get("page")), ["1", "2", "3", "4", "5"]);
  assert.equal(discover()[0].searchParams.get("without_genres"), "99");
  assert.equal(discover()[0].searchParams.has("with_origin_country"), false);
});

test("critères : pays un par un, genres au choix, note, époque, durée", async () => {
  await ideas({ origins: ["fr", "eu"], genres: [35, 53], minRating: 7, from: 2000, to: 2009, maxRuntime: 95, page: 2 });
  const q = discover().map((u) => u.searchParams);
  assert.equal(new Set(q.map((x) => x.get("with_origin_country"))).size, q.length);
  assert.ok(q.some((x) => x.get("with_origin_country") === "FR") && !q.some((x) => x.get("with_origin_country")!.includes("|")));
  assert.equal(q[0].get("with_genres"), "35|53");
  assert.equal(q[0].get("vote_average.gte"), "7");
  assert.equal(q[0].get("primary_release_date.gte"), "2000-01-01");
  assert.equal(q[0].get("primary_release_date.lte"), "2009-12-31");
  assert.equal(q[0].get("with_runtime.lte"), "95");
  assert.equal(q[0].get("page"), "2");
});

test("dans le style de : les recommandations communes d'abord, critères respectés", async () => {
  const r = await ideas({ like: [1, 2] });
  assert.equal(r.close[0], 12);
  assert.ok(!r.wide.includes(10), "pas de doublon");
  assert.equal(discover()[0].searchParams.get("with_genres"), "53,18");
  assert.deepEqual((await ideas({ like: [1, 2], genres: [35], minRating: 6, from: 2000 })).close, [12, 10]);
  assert.deepEqual((await ideas({ like: [1, 2], origins: ["fr"] })).close, [10]);
  assert.deepEqual((await ideas({ like: [1, 2], maxRuntime: 120, minRating: 6 })).close.sort(), [10, 11, 14]);
  assert.deepEqual((await ideas({ like: [1, 2], people: [5] })).close, [12, 10]);
});

test("valeurs fantaisistes ignorées", async () => {
  await ideas({ origins: ["xx"], genres: ["1&x=2", -3, 35], minRating: 99, page: "zz", sort: "?" });
  const q = discover()[0].searchParams;
  assert.equal(q.get("with_genres"), "35");
  assert.equal(q.has("vote_average.gte"), false);
  assert.equal(q.get("page"), "1");
});

test("séries : dates, pays et genres propres aux séries", async () => {
  await ideas({ type: "tv", origins: ["fr"], from: 2010, maxRuntime: 30 });
  const q = discover();
  assert.ok(q[0].pathname.endsWith("/discover/tv"));
  assert.equal(q[0].searchParams.get("first_air_date.gte"), "2010-01-01");
  assert.equal(q[0].searchParams.get("with_runtime.lte"), "30");
  assert.match(q[0].searchParams.get("without_genres")!, /10767/);
  asked = [];
  assert.deepEqual((await ideas({ type: "tv", people: [5] })).wide, [12, 10]);
  assert.equal(discover().length, 0, "pas de filtre par personne pour les séries chez TMDB");
});

test("à deux : seulement ce qui plaît aux deux, le meilleur compromis d'abord", async () => {
  const r = await ideas({ like: [1], partner: { like: [2], genres: [] } });
  assert.deepEqual(r.close, [12], "recommandé par les deux ; les autres n'ont aucun genre voulu");
  assert.deepEqual([...new Set(discover().map((u) => u.searchParams.get("with_genres")))], ["53", "18", "18,53"]);
  asked = [];
  // 11 est un film d'horreur (27) recommandé par le titre aimé du premier ; l'autre aime l'horreur.
  assert.deepEqual((await ideas({ like: [1], partner: { genres: [27], like: [] } })).close, [11]);
  asked = [];
  await ideas({ genres: [35], partner: { genres: [53], like: [] } });
  assert.deepEqual([...new Set(discover().map((u) => u.searchParams.get("with_genres")))], ["35,53"]);
  asked = [];
  await ideas({ genres: [35], partner: { genres: [], like: [] } });
  assert.equal(discover()[0].searchParams.get("with_genres"), "35", "l'autre n'a rien choisi : recherche normale");
});

test("jamais plus de trente recherches à la fois", async () => {
  await ideas({ origins: ["fr", "eu", "world"], genres: [35, 53, 28], partner: { genres: [18, 80, 27], like: [] } });
  assert.ok(discover().length <= 30, String(discover().length));
});

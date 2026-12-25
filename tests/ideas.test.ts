import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

/* La fonction Supabase « tmdb », action « ideas », face à un faux TMDB. */
let asked: URL[] = [];
let handler: (r: Request) => Promise<Response>;
const env: Record<string, string> = { SUPABASE_URL: "http://sb", SUPABASE_ANON_KEY: "anon", TMDB_KEY: "k" };
Object.assign(globalThis, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => (handler = h) } });

/* Extrait réel de TMDB (24/12/2026) : thèmes et genres autour de « Fauda ». */
const F = { israel: 536, war: 1242, agent: 4654, conflict: 5907, terror: 13015 };
const TOTAL: Record<number, number> = { 536: 87, 1242: 60, 4654: 67, 5907: 19, 13015: 112 };
const SHOWS: [number, string, number[], number[], number][] = [
  [1407, "Homeland", [18, 10768, 80], [F.war, F.terror], 90],
  [103913, "Téhéran", [18, 10768, 10759], [F.israel, F.agent], 60],
  [62476, "Le Bureau des légendes", [18, 10768], [F.agent], 40],
  [61123, "The Honourable Woman", [18, 10768], [F.conflict], 10],
  [56017, "Shtisel", [18, 35], [F.israel], 30],
  [31243, "Ramzor", [35], [F.israel], 20],
  [196400, "Gundam", [16, 10759, 10765], [F.terror], 80],
  [1486, "21 Jump Street", [80, 18], [F.agent], 70],
  [9001, "Drame populaire sans rapport", [18, 10759], [], 999],
];
const show = ([id, name, genre_ids, , popularity]: (typeof SHOWS)[number]) => ({ id, name, original_name: name, first_air_date: "2015-01-01", genre_ids, vote_average: 7.5, vote_count: 400, popularity, origin_country: ["US"] });
function fauda(p: string, u: URL): object | null {
  if (p === "/tv/69557") return { id: 69557, genres: [{ id: 18 }, { id: 10759 }, { id: 10768 }], keywords: { results: [...Object.entries(F).map(([name, id]) => ({ id, name })), { id: 1, name: "aftercreditsstinger" }] }, recommendations: { results: [] } };
  const known = SHOWS.find((x) => p === `/tv/${x[0]}/keywords`);
  if (known) return { results: known[3].map((id) => ({ id })) };
  const k = u.searchParams.get("with_keywords")?.split("|").map(Number);
  if (p !== "/discover/tv" || !k) return null;
  const without = (u.searchParams.get("without_genres") ?? "").split(",").map(Number);
  const results = SHOWS.filter((x) => x[3].some((y) => k.includes(y)) && !x[2].some((g) => without.includes(g))).map(show);
  return { results, total_results: TOTAL[k[0]], total_pages: 1 };
}

const m = (id: number, o: object = {}) => ({ id, title: `Film ${id}`, original_title: `Film ${id}`, release_date: "2015-01-01", genre_ids: [53, 80], vote_average: 7, vote_count: 500, popularity: id, ...o });
const recs: Record<string, object[]> = {
  "1": [m(10), m(11, { genre_ids: [27] }), m(12), m(13, { vote_average: 5 })],
  "2": [m(12), m(14, { release_date: "1990-01-01" })],
};
let pool: object[] | null = null;
globalThis.fetch = (async (input: string) => {
  const u = new URL(input);
  if (u.host === "sb") return Response.json({ id: "u" });
  asked.push(u);
  const p = u.pathname.replace("/3", "");
  const id = p.split("/")[2];
  if (fauda(p, u)) return Response.json(fauda(p, u));
  if (pool && p.startsWith("/discover/")) return Response.json({ results: pool, total_pages: 1 });
  if (p.startsWith("/discover/")) return Response.json({ results: [m(10), m(50), m(51)], total_pages: 9 });
  if (p.endsWith("/recommendations")) return Response.json({ results: [] });
  if (p.endsWith("_credits")) return Response.json({ cast: [m(10)], crew: [{ ...m(12), job: "Director" }, { ...m(14), job: "Producer" }] });
  if (p.endsWith("/keywords")) return Response.json({ keywords: [] });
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

test("sans critère : les plus votés et ceux du moment, assez votés, sans documentaire", async () => {
  const r = await ideas({});
  assert.deepEqual([...r.wide].sort(), [10, 50, 51]);
  assert.equal(r.first.rating, 7);
  assert.equal(r.more, true);
  const q = discover().map((u) => ["sort_by", "vote_count.gte", "page"].map((k) => u.searchParams.get(k)).join(" "));
  assert.deepEqual(q.slice(0, 5), ["vote_count.desc 200 1", "vote_count.desc 200 2", "vote_count.desc 200 3", "popularity.desc 200 1", "popularity.desc 200 2"]);
  assert.deepEqual(q.slice(5), ["vote_count.desc 50 1"], "trop peu de résultats : on accepte des titres moins votés");
  assert.equal(discover()[0].searchParams.get("without_genres"), "99");
  assert.equal(discover()[0].searchParams.has("with_origin_country"), false);
});

test("critères : pays un par un, genres au choix, note, époque, durée", async () => {
  await ideas({ origins: ["fr", "eu"], genres: [35, 53], minRating: 7, from: 2000, to: 2009, maxRuntime: 95, page: 2 });
  const q = discover().map((u) => u.searchParams);
  assert.equal(new Set(q.map((x) => `${x.get("with_origin_country")} ${x.get("sort_by")}`)).size, q.length);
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
  assert.equal(discover()[0].searchParams.get("with_genres"), "53,80", "Drame ne dit rien quand il y a mieux");
  assert.deepEqual((await ideas({ like: [1, 2], genres: [53], minRating: 6, from: 2000 })).close, [12, 10]);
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
  assert.deepEqual((await ideas({ type: "tv", people: [5] })).wide.sort(), [10, 12]);
  assert.equal(discover().length, 0, "pas de filtre par personne pour les séries chez TMDB");
});

test("à deux : seulement ce qui plaît aux deux, le meilleur compromis d'abord", async () => {
  const r = await ideas({ like: [1], partner: { like: [2], genres: [] } });
  assert.equal(r.close[0], 12, "recommandé par les deux");
  assert.ok(!r.close.includes(11), "rien pour plaire au second");
  assert.deepEqual([...new Set(discover().map((u) => u.searchParams.get("with_genres")))], ["53", "80", "53,80"]);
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

test("« Fauda » : des séries d'espionnage et de terrorisme, ni dessins animés ni comédies ni simple drame populaire", async () => {
  const r = await handler(new Request("http://f", { method: "POST", body: JSON.stringify({ action: "ideas", type: "tv", like: [69557] }) }));
  const b = await r.json();
  const names = (l: { title: string }[]) => l.map((x) => x.title);
  assert.deepEqual(names(b.close).slice(0, 2).sort(), ["Homeland", "Téhéran"]);
  assert.deepEqual(names(b.close).slice(2).sort(), ["Le Bureau des légendes", "The Honourable Woman"]);
  assert.deepEqual(names(b.wide), ["21 Jump Street"]);
  assert.ok(!asked.some((u) => u.searchParams.get("with_keywords") === "1"), "mot-clé sans intérêt ignoré");
});

test("un genre demandé n'est pas écarté, même absent du titre cité", async () => {
  await ideas({ type: "tv", like: [69557], genres: [35] });
  assert.ok(discover().every((u) => !u.searchParams.get("without_genres")!.split(",").includes("35")));
});

test("avis : les titres aimés donnent des idées, les pas aimés sont écartés", async () => {
  const r = await ideas({ liked: [1, 2], disliked: [10] });
  assert.equal(r.close[0], 12); // recommandé par les deux
  assert.ok(!r.close.includes(10) && !r.wide.includes(10));
  assert.ok(![1, 2].some((x) => r.close.includes(x)));
});

test("avis : l'envie du soir passe avant", async () => {
  assert.deepEqual((await ideas({ liked: [1, 2], genres: [35] })).close, []);
  assert.deepEqual((await ideas({ liked: [2], from: 1980, to: 1999 })).close, [14]);
});

test("avis : un titre cité l'emporte sur les goûts habituels", async () => {
  const [a, b] = [await ideas({ like: [1], liked: [2] }), await ideas({ like: [1] })];
  assert.deepEqual(a.close, b.close);
});

test("avis sur Fauda : ses thèmes suffisent, même sans recommandation TMDB", async () => {
  const r = await ideas({ type: "tv", liked: [69557] });
  assert.deepEqual([...r.close].sort((x, y) => x - y), [1407, 103913]);
});

test("valeurs sûres : bien notés et connus d'abord, pas ceux dont on parle aujourd'hui", async () => {
  pool = [
    m(1, { popularity: 900, vote_average: 5.8, vote_count: 400 }), // buzz du moment, moyen
    m(2, { popularity: 5, vote_average: 8.3, vote_count: 20000 }), // classique
    m(3, { popularity: 50, vote_average: 9, vote_count: 60 }), // 9/10, mais 60 votes
    m(4, { popularity: 20, vote_average: 7.2, vote_count: 5000, genre_ids: [35] }),
    m(5, { popularity: 20, vote_average: 7.2, vote_count: 5000, genre_ids: [28, 12, 35, 14] }),
  ];
  try {
    const { wide } = await ideas({});
    assert.equal(wide[0], 2);
    assert.equal(wide.at(-1), 1);
    const comedy = (await ideas({ genres: [35] })).wide;
    assert.ok(comedy.indexOf(4) < comedy.indexOf(5), "une vraie comédie avant un film d'action un peu drôle");
    assert.equal((await ideas({ sort: "best" })).wide[0], 3);
  } finally {
    pool = null;
  }
});

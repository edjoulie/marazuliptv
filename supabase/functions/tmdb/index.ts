/**
 * Relais TMDB : acteurs avec photo, filmographies, recommandations, idées de films et de séries.
 * La clé reste côté serveur : Supabase > Edge Functions > Secrets > TMDB_KEY
 * (clé d'API v3 ou jeton de lecture v4). Réservé aux utilisateurs connectés.
 * À déployer sans vérification JWT de la passerelle : la session est contrôlée ici.
 */
// deno-lint-ignore-file no-explicit-any
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class TmdbError extends Error {
  status: number;
  constructor(status: number) {
    super(`TMDB ${status}`);
    this.status = status;
  }
}

async function tmdb(path: string, params: Record<string, string> = {}): Promise<any> {
  const key = Deno.env.get("TMDB_KEY")!.trim();
  const v4 = key.startsWith("ey");
  const qs = new URLSearchParams({ language: "fr-FR", ...params, ...(v4 ? {} : { api_key: key }) });
  const ask = () => fetch(`https://api.themoviedb.org/3${path}?${qs}`, { headers: v4 ? { Authorization: `Bearer ${key}` } : {} });
  let r = await ask();
  if (r.status === 429) {
    await new Promise((ok) => setTimeout(ok, 1200)); // trop de demandes à la fois : une seconde chance
    r = await ask();
  }
  if (!r.ok) throw new TmdbError(r.status);
  return r.json();
}

const title = (m: any, type: string) => ({
  id: m.id,
  type,
  title: m.title ?? m.name ?? "",
  original: m.original_title ?? m.original_name ?? "",
  year: Number((m.release_date ?? m.first_air_date ?? "").slice(0, 4)) || null,
  poster: m.poster_path ?? null,
  votes: m.vote_count ?? 0,
  rating: m.vote_count ? Math.round((m.vote_average ?? 0) * 10) / 10 : null,
});

async function details(type: "movie" | "tv", id: number) {
  const credits = type === "tv" ? "aggregate_credits" : "credits";
  const [d, page2] = await Promise.all([
    tmdb(`/${type}/${id}`, { append_to_response: `${credits},recommendations,similar` }),
    tmdb(`/${type}/${id}/recommendations`, { page: "2" }).catch(() => ({ results: [] })),
  ]);
  const seen = new Set([d.id]);
  const related = [...(d.recommendations?.results ?? []), ...(page2.results ?? []), ...(d.similar?.results ?? [])]
    .filter((m: any) => !seen.has(m.id) && seen.add(m.id))
    .map((m: any) => title(m, type));
  return {
    id: d.id,
    cast: (d[credits]?.cast ?? []).slice(0, 20).map((c: any) => ({
      id: c.id,
      name: c.name,
      role: c.character ?? c.roles?.[0]?.character ?? "",
      photo: c.profile_path ?? null,
    })),
    related,
  };
}

async function findTitle(b: any) {
  const type = b.type === "tv" ? "tv" : "movie";
  const id = Number(b.id);
  if (Number.isInteger(id) && id > 0) {
    try {
      return await details(type, id);
    } catch (e) {
      if (!(e instanceof TmdbError) || e.status !== 404) throw e; // identifiant erroné : on cherche par titre
    }
  }
  const query = String(b.title ?? "").slice(0, 200).trim();
  if (!query) return null;
  const year = Number(b.year) || 0;
  const { results = [] } = await tmdb(`/search/${type}`, { query });
  const withYear = results.map((m: any) => title(m, type));
  const hit = year ? withYear.find((m: any) => m.year && Math.abs(m.year - year) <= 1) : withYear[0];
  return hit ? details(type, hit.id) : null;
}

async function person(b: any) {
  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const p = await tmdb(`/person/${id}`, { append_to_response: "combined_credits" });
  const seen = new Set<string>();
  const credits = (p.combined_credits?.cast ?? [])
    // Ni talk-shows, ni journaux, ni apparitions « dans son propre rôle ».
    .filter((m: any) => !(m.genre_ids ?? []).some((g: number) => g === 10767 || g === 10763))
    .filter((m: any) => !/^(self|himself|herself|lui-même|elle-même)\b/i.test(m.character ?? ""))
    .filter((m: any) => !seen.has(`${m.media_type}${m.id}`) && seen.add(`${m.media_type}${m.id}`))
    .map((m: any) => title(m, m.media_type))
    .sort((a: any, z: any) => z.votes - a.votes);
  return { id: p.id, name: p.name, photo: p.profile_path ?? null, bio: p.biography ?? "", born: p.birthday ?? null, died: p.deathday ?? null, place: p.place_of_birth ?? null, credits };
}

/* ---------------------------------------------------------------- idées de films et de séries (tous les critères sont facultatifs) */

type Media = "movie" | "tv";
/** Un pays par requête : TMDB ne documente pas le filtre sur plusieurs pays à la fois. */
const COUNTRIES: Record<string, string[]> = {
  fr: ["FR"],
  us: ["US"],
  eu: ["GB", "IT", "ES", "DE", "BE", "IE", "DK", "SE", "NO", "PL"],
  world: ["JP", "KR", "CN", "HK", "IN", "BR", "AR", "MX", "TR", "IR", "CA", "AU"],
};
const EUROPE = new Set([...COUNTRIES.eu, "NL", "CH", "AT", "PT", "FI", "IS", "GR", "CZ", "HU", "RO", "LU", "RS", "HR", "BG", "SK", "SI", "EE", "LV", "LT", "UA"]);
const originOf = (c: string) => (c === "FR" ? "fr" : c === "US" ? "us" : EUROPE.has(c) ? "eu" : "world");
/** Écartés sauf si on les demande : documentaires ; pour les séries, aussi journaux, téléréalité, feuilletons et talk-shows. */
const SKIP: Record<Media, number[]> = { movie: [99], tv: [99, 10763, 10764, 10766, 10767] };
/** Votes exigés. `sure` : assez pour que la note soit fiable ; `popular` : le minimum, si on trouve trop peu. */
const VOTES: Record<Media, { sure: number; popular: number; best: number; gems: [number, number] }> = {
  movie: { sure: 200, popular: 50, best: 300, gems: [80, 1500] },
  tv: { sure: 80, popular: 20, best: 100, gems: [30, 400] },
};
const GEM_RATING: Record<Media, number> = { movie: 6.8, tv: 7.2 };
const MAX_SEARCHES = 30;
const ENOUGH = 20; // en dessous, on accepte aussi des titres moins votés

const ids = (v: unknown, max: number): number[] => (Array.isArray(v) ? [...new Set(v.map(Number))].filter((n) => Number.isInteger(n) && n > 0).slice(0, max) : []);
const within = (v: unknown, min: number, max: number) => (Number(v) >= min && Number(v) <= max ? Number(v) : 0);
const merge = (lists: any[][]) => {
  const seen = new Set<number>();
  const out: any[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i] && !seen.has(l[i].id) && seen.add(l[i].id)) out.push(l[i]);
  return out;
};
const yearOf = (m: any) => Number((m.release_date ?? m.first_air_date ?? "").slice(0, 4));

interface Taste {
  genres: number[];
  like: number[];
}
interface Criteria {
  type: Media;
  origins: string[]; // vide : partout
  minRating: number;
  maxRuntime: number;
  from: number;
  to: number;
  sort: "popular" | "best" | "gems";
}

const DRAMA = 18;
/** Genres qui changent la nature d'un titre : on ne propose pas un dessin animé ou une comédie à qui cite un thriller. */
const SHAPE = [16, 35, 10751, 10762, ...SKIP.tv];
/** Mots-clés qui ne disent rien du sujet. */
const VAGUE = /credits?stinger|^woman director$|^based on |^(sequel|prequel|remake|reboot|spin off|miniseries|independent film|short film)$/i;

/** Note rapprochée de la moyenne quand il y a peu de votes : 9/10 sur 60 votes ne bat pas 8,3 sur 20 000. */
function fairRating(type: Media, m: any): number {
  const [votes, mean] = type === "tv" ? [100, 7] : [300, 6.3];
  const v = m.vote_count ?? 0;
  return (v * (m.vote_average ?? 0) + votes * mean) / (v + votes);
}
/** Valeur sûre : bien noté d'abord, connu ensuite, et vraiment du genre demandé (une comédie, pas un film d'action un peu drôle). */
function worth(type: Media, m: any, asked: Set<number>): number {
  const genres: number[] = m.genre_ids ?? [];
  const share = asked.size && genres.length ? genres.filter((g) => asked.has(g)).length / genres.length : 0;
  return fairRating(type, m) + 0.35 * Math.min(4, Math.log10((m.vote_count ?? 0) + 1)) + 0.7 * share;
}

interface Reference {
  /** Genres parlants, deux au plus : « Drame » ne compte que s'il est seul. */
  genres: number[];
  themes: number[];
  shape: number[]; // genres à écarter
  /** Titres proches, du plus ressemblant au moins ressemblant. */
  related: any[];
}

/**
 * Titre aimé : ce qui lui ressemble, d'après ses thèmes TMDB (« terrorism », « undercover agent »…).
 * `count` : nombre de titres cités, pour partager les appels ; `welcome` : genres demandés, à ne pas écarter.
 * Un thème rare pèse plus qu'un thème courant ; genres communs et recommandations de TMDB départagent.
 */
async function reference(type: Media, id: number, count: number, welcome: number[]): Promise<Reference> {
  const none = () => ({ results: [] });
  const [d, p2] = await Promise.all([
    tmdb(`/${type}/${id}`, { append_to_response: "recommendations,keywords" }),
    tmdb(`/${type}/${id}/recommendations`, { page: "2" }).catch(none),
  ]);
  const all: number[] = (d.genres ?? []).map((g: any) => g.id);
  const telling = all.filter((g) => g !== DRAMA);
  const shape = SHAPE.filter((g) => !all.includes(g) && !welcome.includes(g));
  const themes: number[] = themesOf(d).slice(0, Math.floor(18 / count));

  const lists = await Promise.all(
    themes.map((k) => tmdb(`/discover/${type}`, { include_adult: "false", sort_by: "popularity.desc", with_keywords: String(k), "vote_count.gte": "10", ...(shape.length ? { without_genres: shape.join(",") } : {}) }).catch(none)),
  );
  const weight = new Map(themes.map((k, i) => [k, rarity(lists[i].total_results ?? 0)]));
  const recommended = [...(d.recommendations?.results ?? []), ...(p2.results ?? [])];
  const advised = new Set(recommended.map((m: any) => m.id));

  const pool = merge([...lists.map((l) => l.results ?? []), recommended]).filter((m) => m.id !== id && !hasGenre(m, shape) && (!all.includes(16) || hasGenre(m, [16])));
  const common = (m: any) => (all.length ? all.filter((g) => (m.genre_ids ?? []).includes(g)).length / all.length : 0);
  const score = (m: any, shared: number[]) => shared.reduce((n, k) => n + weight.get(k)!, 0) + 3 * common(m) + (advised.has(m.id) ? 1.5 : 0) + Math.min(1, Math.log10((m.vote_count ?? 0) + 1) / 4) + Math.max(-1, Math.min(1, 0.6 * (fairRating(type, m) - 6.5)));
  const first = pool
    .map((m) => ({ m, n: score(m, themes.filter((_, i) => (lists[i].results ?? []).some((x: any) => x.id === m.id))) }))
    .sort((x, y) => y.n - x.n)
    .slice(0, Math.floor(36 / count));
  // Les listes ne montrent que les titres les plus populaires de chaque thème : on relit les thèmes exacts des meilleurs.
  const exact = await Promise.all(
    first.map(async ({ m }) => {
      const k = await tmdb(`/${type}/${m.id}/keywords`).catch(() => ({}));
      const theirs = new Set((k.keywords ?? k.results ?? []).map((x: any) => x.id));
      const shared = themes.filter((x) => theirs.has(x));
      return { m, n: score(m, shared), ok: !themes.length || shared.length >= 2 || (common(m) >= 0.5 && (shared.length > 0 || advised.has(m.id))) };
    }),
  );
  return { genres: (telling.length ? telling : all).slice(0, 2), themes, shape, related: exact.filter((x) => x.ok).sort((x, y) => y.n - x.n).map((x) => x.m) };
}

/** Note, époque, pays et succès, d'après les informations présentes dans les listes. */
function fits(c: Criteria, m: any): boolean {
  if (m.adult) return false;
  if (c.minRating && !((m.vote_average ?? 0) >= c.minRating && m.vote_count >= VOTES[c.type].popular)) return false;
  const y = yearOf(m);
  if ((c.from && !(y >= c.from)) || (c.to && !(y && y <= c.to))) return false;
  if (c.sort === "gems") {
    const [lo, hi] = VOTES[c.type].gems;
    if (!(m.vote_count >= lo && m.vote_count <= hi && m.vote_average >= GEM_RATING[c.type])) return false;
  }
  return !(c.origins.length && m.origin_country?.length) || m.origin_country.some((x: string) => c.origins.includes(originOf(x)));
}

/** Pays (films) et durée ne figurent pas dans les listes : on lit la fiche des premiers. */
async function checkDetails(c: Criteria, list: any[]): Promise<any[]> {
  if (!c.maxRuntime && !(c.origins.length && c.type === "movie")) return list;
  const full = await Promise.all(list.slice(0, 40).map((m) => tmdb(`/${c.type}/${m.id}`).catch(() => null)));
  return list.slice(0, 40).filter((_, i) => {
    const d = full[i];
    if (!d) return false;
    const runtime = c.type === "movie" ? d.runtime : (d.episode_run_time?.[0] ?? d.last_episode_to_air?.runtime);
    if (c.maxRuntime && !(runtime > 0 && runtime <= c.maxRuntime)) return false;
    const from = d.origin_country?.length ? d.origin_country : (d.production_countries ?? []).map((x: any) => x.iso_3166_1);
    return !c.origins.length || from.some((x: string) => c.origins.includes(originOf(x)));
  });
}

/** Recherche par critères. Chaque style est un filtre de genres TMDB (« 35|53 » : l'un ou l'autre ; « 35,53 » : les deux). */
async function discover(c: Criteria, styles: string[], people: number[], page: number, themes: number[] = [], avoid: number[] = []) {
  const tv = c.type === "tv";
  const today = new Date().toISOString().slice(0, 10);
  const date = tv ? "first_air_date" : "primary_release_date";
  const v = VOTES[c.type];
  const params: Record<string, string> = {
    include_adult: "false",
    [`${date}.lte`]: c.to ? [`${c.to}-12-31`, today].sort()[0] : today,
    "vote_count.gte": String(people.length ? 10 : c.sort === "gems" ? v.gems[0] : c.sort === "best" ? v.best : v.sure),
  };
  if (!tv) params["with_runtime.gte"] = "60";
  if (c.sort === "gems") params["vote_count.lte"] = String(v.gems[1]);
  if (c.from) params[`${date}.gte`] = `${c.from}-01-01`;
  const floor = Math.max(c.minRating, c.sort === "gems" ? GEM_RATING[c.type] : 0);
  if (floor) params["vote_average.gte"] = String(floor);
  if (c.maxRuntime) params["with_runtime.lte"] = String(c.maxRuntime);
  if (people.length) params.with_people = people.join("|");
  const asked = new Set(styles.flatMap((s) => s.split(/[|,]/)).map(Number));
  const skip = [...new Set([...SKIP[c.type], ...avoid])].filter((g) => !asked.has(g));
  if (themes.length) params.with_keywords = themes.join("|");
  if (skip.length) params.without_genres = skip.join(",");

  const countries = c.origins.length ? c.origins.flatMap((o) => COUNTRIES[o]) : [""];
  const kept = (styles.length ? styles : [""]).slice(0, Math.max(1, Math.floor(MAX_SEARCHES / countries.length)));
  const searches = kept.flatMap((style) => countries.map((country) => ({ ...params, ...(style ? { with_genres: style } : {}), ...(country ? { with_origin_country: country } : {}) })));
  const deep = Math.max(1, Math.floor(5 / searches.length)); // pages lues par recherche
  /* « Valeurs sûres » : les plus votés de tous les temps, complétés par ceux dont on parle en ce moment.
     La popularité TMDB seule suit les visites du jour : elle fait remonter des nouveautés moyennes. */
  const both = searches.length * 2 <= MAX_SEARCHES;
  const orders: [string, number][] =
    c.sort !== "popular" ? [["vote_average.desc", deep]] : both ? [["vote_count.desc", Math.ceil(deep * 0.6)], ["popularity.desc", Math.max(1, Math.floor(deep * 0.4))]] : [["vote_count.desc", 1]];
  const ask = async (orders: [string, number][], more: Record<string, string> = {}) => {
    const l = await Promise.all(
      searches.flatMap((q) =>
        orders.flatMap(([sort_by, pages]) =>
          Array.from({ length: pages }, async (_, i) => {
            const p = (page - 1) * pages + i + 1;
            const a = await tmdb(`/discover/${c.type}`, { ...q, ...more, sort_by, page: String(p) }).catch((e) => (e.status === 401 ? Promise.reject(e) : { results: [] }));
            return { results: a.results ?? [], more: (a.total_pages ?? 0) > page * pages };
          }),
        ),
      ),
    );
    return { found: merge(l.map((a) => a.results)), more: l.some((a) => a.more) };
  };
  let got = await ask(orders);
  const used = searches.length * orders.reduce((n, o) => n + o[1], 0);
  if (c.sort === "popular" && !people.length && got.found.length < ENOUGH && used + searches.length <= MAX_SEARCHES) {
    const wider = await ask([["vote_count.desc", 1]], { "vote_count.gte": String(v.popular) });
    got = { found: merge([got.found, wider.found]), more: got.more || wider.more };
  }
  return { found: ranked(c, got.found, asked), more: page < 20 && got.more };
}
const ranked = (c: Criteria, l: any[], asked = new Set<number>()) =>
  [...l].sort((a, z) => (c.sort === "popular" ? worth(c.type, z, asked) - worth(c.type, a, asked) : (z.vote_average ?? 0) - (a.vote_average ?? 0)));
const hasGenre = (m: any, genres: number[]) => (m.genre_ids ?? []).some((g: number) => genres.includes(g));

/** Rôles et réalisations de chaque personne. */
async function creditsOf(type: Media, people: number[]): Promise<any[]> {
  const all = await Promise.all(people.map((id) => tmdb(`/person/${id}/${type}_credits`)));
  return merge(
    all.map((p) => [
      ...(p.cast ?? []).filter((m: any) => !/^(self|himself|herself|lui-même|elle-même)\b/i.test(m.character ?? "")),
      ...(p.crew ?? []).filter((m: any) => m.job === "Director" || m.job === "Creator"),
    ]),
  );
}

const themesOf = (d: any): number[] => (d.keywords?.keywords ?? d.keywords?.results ?? []).filter((k: any) => !VAGUE.test(k.name)).map((k: any) => k.id);
/** Un thème rare en dit plus qu'un thème courant. */
const rarity = (total: number) => Math.min(2.5, Math.max(0.5, 4 - Math.log10(total + 1)));
const count = <T>(l: T[]) => l.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>());

interface Profile {
  /** Genres le plus souvent aimés (positif) ou pas aimés (négatif), et recommandations tirées des avis. */
  affinity: (m: any) => number;
  /** Titres tirés des titres aimés, du plus au moins prometteur. */
  picks: any[];
}

/** Goûts d'après les avis donnés sur le site : titres aimés et pas aimés. */
async function profile(type: Media, liked: number[], disliked: number[], welcome: number[]): Promise<Profile> {
  const read = (l: number[]) => Promise.all(l.map((id) => tmdb(`/${type}/${id}`, { append_to_response: "recommendations,keywords" }).catch(() => null))).then((a) => a.filter(Boolean));
  const [yes, no] = await Promise.all([read(liked), read(disliked)]);
  const genres = (l: any[]) => count(l.flatMap((d) => (d.genres ?? []).map((g: any) => g.id as number)));
  const advised = (l: any[]) => count(l.flatMap((d) => (d.recommendations?.results ?? []).map((m: any) => m.id as number)));
  const [gYes, gNo, aYes, aNo] = [genres(yes), genres(no), advised(yes), advised(no)];
  // Le « + 2 » évite qu'un seul avis condamne ou impose tout un genre.
  const pref = (g: number) => ((gYes.get(g) ?? 0) / (yes.length + 2) - (gNo.get(g) ?? 0) / (no.length + 2)) * (g === DRAMA ? 0.5 : 1);
  const taste = (m: any) => {
    const l: number[] = m.genre_ids ?? [];
    return l.length ? l.reduce((n, g) => n + pref(g), 0) / l.length : 0;
  };
  const affinity = (m: any) => taste(m) + 0.4 * Math.min(3, aYes.get(m.id) ?? 0) - 0.4 * Math.min(3, aNo.get(m.id) ?? 0);

  // Thèmes qui reviennent dans les titres aimés, sauf ceux qui reviennent autant dans les pas aimés.
  const [tYes, tNo] = [count(yes.flatMap(themesOf)), count(no.flatMap(themesOf))];
  const themes = [...tYes].map(([k, n]) => [k, n - (tNo.get(k) ?? 0)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const shape = SHAPE.filter((g) => !gYes.has(g) && !welcome.includes(g));
  const lists = await Promise.all(
    themes.map(([k]) => tmdb(`/discover/${type}`, { include_adult: "false", sort_by: "popularity.desc", with_keywords: String(k), "vote_count.gte": "50" }).catch(() => ({ results: [] }))),
  );
  const rated = new Set([...liked, ...disliked]);
  const picks = merge([...yes.map((d) => d.recommendations?.results ?? []), ...lists.map((l) => l.results ?? [])])
    .filter((m) => !rated.has(m.id) && !hasGenre(m, shape))
    .map((m) => {
      const shared = themes.filter((_, i) => (lists[i].results ?? []).some((x: any) => x.id === m.id));
      const about = shared.reduce((n, [k]) => n + rarity(lists[themes.findIndex((t) => t[0] === k)].total_results ?? 0), 0);
      return { m, n: about + 4 * affinity(m), ok: aYes.has(m.id) || shared.length >= 2 };
    })
    .filter((x) => x.ok && x.n > 0)
    .sort((x, y) => y.n - x.n)
    .map((x) => x.m);
  return { affinity, picks };
}

async function solo(c: Criteria, t: Taste, people: number[], page: number, liked: number[], disliked: number[]) {
  const me = liked.length || disliked.length ? await profile(c.type, liked, disliked, t.genres) : null;
  /** Les goûts font remonter ou descendre un titre, sans bousculer un classement par note. */
  const personal = (l: any[]) =>
    !me || c.sort === "best" ? l : l.map((m, i) => ({ m, n: i / l.length - 1.5 * me.affinity(m) })).sort((x, y) => x.n - y.n).map((x) => x.m);
  const refs = await Promise.all(t.like.map((id) => reference(c.type, id, t.like.length, t.genres)));
  const credits = people.length && (t.like.length || me || c.type === "tv") ? await creditsOf(c.type, people) : [];
  const theirs = new Set(credits.map((m) => m.id));

  /* « Dans le style de » : les recommandations communes à plusieurs titres d'abord. */
  let close: any[] = [];
  if (page === 1 && refs.length) {
    const hits = (m: any) => refs.filter((r) => r.related.some((x) => x.id === m.id)).length;
    close = merge(refs.map((r) => r.related))
      .filter((m) => !t.like.includes(m.id) && (!t.genres.length || hasGenre(m, t.genres)) && (!people.length || theirs.has(m.id)) && fits(c, m))
      .map((m) => ({ m, n: hits(m) }))
      .sort((a, z) => z.n - a.n || (c.sort === "best" ? z.m.vote_average - a.m.vote_average : 0))
      .map((x) => x.m);
    close = await checkDetails(c, close);
  }
  /* Aucun titre cité : on part des titres aimés, dans la limite des critères du soir. */
  if (page === 1 && !refs.length && me) {
    close = me.picks.filter((m) => (!t.genres.length || hasGenre(m, t.genres)) && (!people.length || theirs.has(m.id)) && fits(c, m));
    close = (await checkDetails(c, c.sort === "best" ? ranked(c, close.slice(0, 40)) : close)).slice(0, 24);
  }
  /* TMDB ne sait pas chercher les séries par personne : on part de sa filmographie. */
  if (people.length && c.type === "tv") {
    const list = credits.filter((m) => (!t.genres.length || hasGenre(m, t.genres)) && (t.genres.length || !hasGenre(m, SKIP.tv)) && fits(c, m));
    return { close, wide: page === 1 ? personal(await checkDetails(c, ranked(c, list, new Set(t.genres)))) : [], more: false };
  }
  /* Ensuite, plus largement : les mêmes thèmes. Sans thème connu, les genres du titre cité. */
  const themes = refs.flatMap((r) => r.themes);
  const styles = t.genres.length ? [t.genres.join("|")] : [...new Set(refs.map((r) => r.genres.join(themes.length ? "|" : ",")).filter(Boolean))];
  const avoid = refs.length ? refs[0].shape.filter((g) => refs.every((r) => r.shape.includes(g))) : [];
  const { found, more } = await discover(c, styles, people, page, themes, avoid);
  return { close, wide: personal(found), more };
}

/** À deux : seulement des titres qui ont de quoi plaire à chacun. */
async function duo(c: Criteria, tastes: Taste[], page: number) {
  const titles = tastes.reduce((n, t) => n + t.like.length, 0);
  // Un compromis peut mêler les genres : comédies et films familiaux restent permis.
  const welcome = [35, 10751, ...tastes.flatMap((t) => t.genres)];
  const sides = await Promise.all(
    tastes.map(async (t) => {
      const refs = await Promise.all(t.like.map((id) => reference(c.type, id, titles, welcome)));
      return { genres: t.genres.length ? t.genres : [...new Set(refs.flatMap((r) => r.genres))], refs: refs.map((r) => new Set(r.related.map((m) => m.id))), related: merge(refs.map((r) => r.related)) };
    }),
  );
  const [a, b] = sides;
  /** 0 : rien pour lui plaire ; 1 : un genre voulu ; +2 par titre aimé qui le recommande. */
  const score = (s: (typeof sides)[number], m: any) => (hasGenre(m, s.genres) ? 1 : 0) + 2 * s.refs.filter((r) => r.has(m.id)).length;
  const both = (m: any) => {
    const [x, y] = [score(a, m), score(b, m)];
    return Math.min(x, y) * 10 + x + y;
  };
  const liked = tastes.flatMap((t) => t.like);
  let close: any[] = [];
  if (page === 1) {
    close = merge(sides.map((s) => s.related))
      .filter((m) => !liked.includes(m.id) && score(a, m) && score(b, m) && fits(c, m))
      .sort((x, y) => both(y) - both(x) || (y.vote_average ?? 0) - (x.vote_average ?? 0));
    close = await checkDetails(c, close);
  }
  /* Un genre de chacun, réunis dans le même titre ; un genre commun compte tel quel. */
  const pairs = a.genres.flatMap((x) => b.genres.map((y) => (x === y ? String(x) : [x, y].sort((p, q) => p - q).join(","))));
  const styles = [...new Set(pairs)].sort((x, y) => x.split(",").length - y.split(",").length).slice(0, 6);
  if (!styles.length) return { close, wide: [], more: false };
  const { found, more } = await discover(c, styles, [], page);
  return { close, wide: found, more };
}

async function ideas(b: any) {
  const origins = ["fr", "us", "eu", "world"].filter((o) => Array.isArray(b.origins) && b.origins.includes(o));
  const c: Criteria = {
    type: b.type === "tv" ? "tv" : "movie",
    origins: origins.length === 4 ? [] : origins,
    minRating: within(b.minRating, 1, 9),
    maxRuntime: within(b.maxRuntime, 15, 300),
    from: within(b.from, 1900, 2100),
    to: within(b.to, 1900, 2100),
    sort: ["best", "gems"].includes(b.sort) ? b.sort : "popular",
  };
  const page = within(b.page, 1, 20) || 1;
  const taste = (t: any): Taste => ({ genres: ids(t?.genres, 10), like: ids(t?.like, 3) });
  const two = [taste(b), taste(b.partner)];
  const [liked, disliked] = [ids(b.liked, 12), ids(b.disliked, 12)];
  const r = b.partner && two.every((t) => t.genres.length || t.like.length) ? await duo(c, two, page) : await solo(c, two[0], ids(b.people, 3), page, liked, disliked);
  const known = new Set([...two.flatMap((t) => t.like), ...disliked, ...r.close.map((m: any) => m.id)]);
  return { close: r.close.map((m: any) => title(m, c.type)), wide: r.wide.filter((m: any) => !known.has(m.id)).map((m: any) => title(m, c.type)), more: r.more };
}

/** Suggestions pendant la frappe : films, séries ou personnes. */
async function suggest(b: any) {
  const query = String(b.q ?? "").slice(0, 100).trim();
  if (query.length < 2) return [];
  const kind = b.kind === "person" || b.kind === "tv" ? b.kind : "movie";
  const { results = [] } = await tmdb(`/search/${kind}`, { query, include_adult: "false" });
  return results.slice(0, 6).map((r: any) =>
    kind === "person"
      ? { id: r.id, name: r.name ?? "", detail: (r.known_for ?? []).map((k: any) => k.title ?? k.name).filter(Boolean).slice(0, 2).join(", "), image: r.profile_path ?? null }
      : { id: r.id, name: r.title ?? r.name ?? "", detail: (r.release_date ?? r.first_air_date ?? "").slice(0, 4), image: r.poster_path ?? null },
  );
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const user = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
      headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, Authorization: req.headers.get("Authorization") ?? "" },
    });
    if (!user.ok) return json(401, { error: "Non connecté" });
    if (!Deno.env.get("TMDB_KEY")) return json(503, { error: "TMDB_KEY manquante" });
    const b = await req.json();
    if (b.action === "title") return json(200, await findTitle(b));
    if (b.action === "person") return json(200, await person(b));
    if (b.action === "ideas") return json(200, await ideas(b));
    if (b.action === "suggest") return json(200, await suggest(b));
    return json(400, { error: "Action inconnue" });
  } catch (e) {
    return json(502, { error: e instanceof TmdbError ? e.message : "Erreur" });
  }
});

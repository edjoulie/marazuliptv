/**
 * Relais TMDB : acteurs avec photo, filmographies, recommandations et idées de films.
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
  const r = await fetch(`https://api.themoviedb.org/3${path}?${qs}`, { headers: v4 ? { Authorization: `Bearer ${key}` } : {} });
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

/* ---------------------------------------------------------------- idées de films (tous les critères sont facultatifs) */

/** Un pays par requête : TMDB ne documente pas le filtre sur plusieurs pays à la fois. */
const COUNTRIES: Record<string, string[]> = {
  fr: ["FR"],
  us: ["US"],
  eu: ["GB", "IT", "ES", "DE", "BE", "IE", "DK", "SE", "NO", "PL"],
  world: ["JP", "KR", "CN", "HK", "IN", "BR", "AR", "MX", "TR", "IR", "CA", "AU"],
};
const EUROPE = new Set([...COUNTRIES.eu, "NL", "CH", "AT", "PT", "FI", "IS", "GR", "CZ", "HU", "RO", "LU", "RS", "HR", "BG", "SK", "SI", "EE", "LV", "LT", "UA"]);
const originOf = (c: string) => (c === "FR" ? "fr" : c === "US" ? "us" : EUROPE.has(c) ? "eu" : "world");
const DOCUMENTARY = 99;

const ids = (v: unknown, max: number): number[] => (Array.isArray(v) ? [...new Set(v.map(Number))].filter((n) => Number.isInteger(n) && n > 0).slice(0, max) : []);
const within = (v: unknown, min: number, max: number) => (Number(v) >= min && Number(v) <= max ? Number(v) : 0);
const merge = (lists: any[][]) => {
  const seen = new Set<number>();
  const out: any[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i] && !seen.has(l[i].id) && seen.add(l[i].id)) out.push(l[i]);
  return out;
};

async function ideas(b: any) {
  const origins = ["fr", "us", "eu", "world"].filter((o) => Array.isArray(b.origins) && b.origins.includes(o));
  const anywhere = !origins.length || origins.length === 4;
  const genres = ids(b.genres, 10);
  const like = ids(b.like, 3);
  const people = ids(b.people, 3);
  const minRating = within(b.minRating, 1, 9);
  const maxRuntime = within(b.maxRuntime, 60, 300);
  const from = within(b.from, 1900, 2100);
  const to = within(b.to, 1900, 2100);
  const sort = ["best", "gems"].includes(b.sort) ? b.sort : "popular";
  const page = within(b.page, 1, 20) || 1;
  const today = new Date().toISOString().slice(0, 10);

  /* 1. « Dans le style de » : recommandations de chaque film, celles qui reviennent le plus d'abord. */
  let close: any[] = [];
  let styles: string[] = genres.length ? [genres.join("|")] : [];
  if (like.length && page === 1) {
    const [refs, theirs] = await Promise.all([
      Promise.all(
        like.map(async (id) => {
          const [d, p2] = await Promise.all([
            tmdb(`/movie/${id}`, { append_to_response: "recommendations,similar" }),
            tmdb(`/movie/${id}/recommendations`, { page: "2" }).catch(() => ({ results: [] })),
          ]);
          return [...(d.recommendations?.results ?? []), ...(p2.results ?? []), ...(d.similar?.results ?? [])];
        }),
      ),
      Promise.all(people.map((id) => tmdb(`/person/${id}/movie_credits`))),
    ]);
    const hits = new Map<number, number>();
    for (const l of refs) for (const id of new Set<number>(l.map((m: any) => m.id))) hits.set(id, (hits.get(id) ?? 0) + 1);
    const withPeople = new Set(theirs.flatMap((p: any) => [...(p.cast ?? []), ...(p.crew ?? []).filter((c: any) => c.job === "Director")].map((m: any) => m.id)));
    const year = (m: any) => Number((m.release_date ?? "").slice(0, 4));
    close = merge(refs)
      .filter((m) => !like.includes(m.id) && !m.adult)
      .filter((m) => !genres.length || (m.genre_ids ?? []).some((g: number) => genres.includes(g)))
      .filter((m) => !people.length || withPeople.has(m.id))
      .filter((m) => !minRating || ((m.vote_average ?? 0) >= minRating && m.vote_count >= 50))
      .filter((m) => (!from || year(m) >= from) && (!to || (year(m) && year(m) <= to)))
      .filter((m) => sort !== "gems" || (m.vote_count >= 80 && m.vote_count <= 1500 && m.vote_average >= 6.8))
      .sort((a, z) => hits.get(z.id)! - hits.get(a.id)! || (sort === "best" ? z.vote_average - a.vote_average : 0));
    // Pays et durée ne figurent pas dans les listes : on lit la fiche des premiers.
    if (!anywhere || maxRuntime) {
      const full = await Promise.all(close.slice(0, 40).map((m) => tmdb(`/movie/${m.id}`).catch(() => null)));
      const ok = new Set(
        full
          .filter((d) => d && (!maxRuntime || (d.runtime > 0 && d.runtime <= maxRuntime)))
          .filter((d) => anywhere || (d.origin_country?.length ? d.origin_country : (d.production_countries ?? []).map((c: any) => c.iso_3166_1)).some((c: string) => origins.includes(originOf(c))))
          .map((d) => d.id),
      );
      close = close.filter((m) => ok.has(m.id));
    }
  }
  /* Sans genre choisi, on complète avec les deux genres principaux de chaque film cité. */
  if (like.length && !genres.length) {
    const refs = await Promise.all(like.map((id) => tmdb(`/movie/${id}`)));
    styles = [...new Set(refs.map((d) => (d.genres ?? []).slice(0, 2).map((g: any) => g.id).join(",")).filter(Boolean))];
  }

  /* 2. Recherche par critères. */
  const params: Record<string, string> = {
    include_adult: "false",
    sort_by: sort === "popular" ? "popularity.desc" : "vote_average.desc",
    "primary_release_date.lte": to ? [`${to}-12-31`, today].sort()[0] : today,
    "with_runtime.gte": "60",
    "vote_count.gte": people.length ? "10" : sort === "best" ? "300" : sort === "gems" ? "80" : "50",
  };
  if (sort === "gems") params["vote_count.lte"] = "1500";
  if (from) params["primary_release_date.gte"] = `${from}-01-01`;
  const floor = Math.max(minRating, sort === "gems" ? 6.8 : 0);
  if (floor) params["vote_average.gte"] = String(floor);
  if (maxRuntime) params["with_runtime.lte"] = String(maxRuntime);
  if (people.length) params.with_people = people.join("|");
  if (!genres.includes(DOCUMENTARY)) params.without_genres = String(DOCUMENTARY);

  const searches: Record<string, string>[] = [];
  for (const style of styles.length ? styles : [""])
    for (const country of anywhere ? [""] : origins.flatMap((o) => COUNTRIES[o]))
      searches.push({ ...params, ...(style ? { with_genres: style } : {}), ...(country ? { with_origin_country: country } : {}) });
  const deep = Math.max(1, Math.floor(5 / searches.length)); // pages lues par recherche
  const answers = await Promise.all(
    searches.flatMap((q) => Array.from({ length: deep }, (_, i) => tmdb("/discover/movie", { ...q, page: String((page - 1) * deep + i + 1) }).catch((e) => (e.status === 401 ? Promise.reject(e) : { results: [] })))),
  );
  const rank = sort === "popular" ? "popularity" : "vote_average";
  const wide = merge(answers.map((a) => a.results ?? [])).sort((a, z) => (z[rank] ?? 0) - (a[rank] ?? 0));
  const known = new Set([...like, ...close.map((m) => m.id)]);
  return {
    close: close.map((m) => title(m, "movie")),
    wide: wide.filter((m) => !known.has(m.id)).map((m) => title(m, "movie")),
    more: page < 20 && answers.some((a) => (a.total_pages ?? 0) > page * deep),
  };
}

/** Suggestions pendant la frappe : films ou personnes. */
async function suggest(b: any) {
  const query = String(b.q ?? "").slice(0, 100).trim();
  if (query.length < 2) return [];
  const kind = b.kind === "person" ? "person" : "movie";
  const { results = [] } = await tmdb(`/search/${kind}`, { query, include_adult: "false" });
  return results.slice(0, 6).map((r: any) =>
    kind === "movie"
      ? { id: r.id, name: r.title ?? "", detail: (r.release_date ?? "").slice(0, 4), image: r.poster_path ?? null }
      : { id: r.id, name: r.name ?? "", detail: (r.known_for ?? []).map((k: any) => k.title ?? k.name).filter(Boolean).slice(0, 2).join(", "), image: r.profile_path ?? null },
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

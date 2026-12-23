/**
 * Relais TMDB : acteurs avec photo, filmographies et recommandations.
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
    return json(400, { error: "Action inconnue" });
  } catch (e) {
    return json(502, { error: e instanceof TmdbError ? e.message : "Erreur" });
  }
});

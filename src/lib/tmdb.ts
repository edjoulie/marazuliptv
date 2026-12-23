import { supabase } from "./supabase";

/* Acteurs, filmographies et recommandations, via la fonction Supabase « tmdb » (qui garde la clé). */

export interface TmdbTitle {
  id: number;
  type: "movie" | "tv";
  title: string;
  original: string;
  year: number | null;
  poster: string | null;
}
export interface TmdbActor {
  id: number;
  name: string;
  role: string;
  photo: string | null;
}
export interface TmdbDetails {
  id: number;
  cast: TmdbActor[];
  related: TmdbTitle[];
}
export interface TmdbPerson {
  id: number;
  name: string;
  photo: string | null;
  bio: string;
  born: string | null;
  died: string | null;
  place: string | null;
  credits: TmdbTitle[];
}

export const tmdbImage = (path: string, size: "w185" | "w342" = "w185") => `https://image.tmdb.org/t/p/${size}${path}`;

const cache = new Map<string, Promise<unknown>>();
function call<T>(body: Record<string, unknown>): Promise<T | null> {
  const key = JSON.stringify(body);
  if (!cache.has(key)) {
    const job = supabase.functions.invoke("tmdb", { body }).then(({ data, error }) => {
      if (error) throw error;
      return data;
    });
    cache.set(key, job);
    job.catch(() => cache.delete(key));
  }
  return cache.get(key) as Promise<T | null>;
}

/* Toute réponse inattendue est traitée comme « rien trouvé » : la fiche ne doit jamais planter pour ça. */
export const tmdbTitle = (q: { type: "movie" | "tv"; id?: number; title: string; year?: number }) =>
  call<TmdbDetails>({ action: "title", ...q }).then((d) => (Array.isArray(d?.cast) && Array.isArray(d.related) ? d : null));
export const tmdbPerson = (id: number) => call<TmdbPerson>({ action: "person", id }).then((p) => (Array.isArray(p?.credits) ? p : null));

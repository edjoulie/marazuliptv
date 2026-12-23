export type PlaylistKind = "xtream" | "m3u";

export interface Playlist {
  id: string;
  user_id: string;
  name: string;
  kind: PlaylistKind;
  server: string | null;
  username: string | null;
  password: string | null;
  m3u_url: string | null;
  created_at: string;
}

export type Section = "live" | "movie" | "series";

export interface Item {
  key: string; // unique within playlist
  section: Section;
  id: string; // stream_id / series_id / synthetic for m3u
  name: string;
  image?: string;
  categoryId: string;
  plot?: string;
  rating?: string;
  year?: string;
  url?: string; // direct URL when known (live, movie, m3u)
  tmdbId?: number; // when the provider gives it
}

export interface Category {
  id: string;
  name: string;
  section: Section;
}

export interface Episode {
  id: string;
  title: string;
  season: number;
  num: number;
  plot?: string;
  duration?: string;
  image?: string;
  url: string;
}

export interface Catalog {
  categories: Category[];
  items: Item[];
}

export interface TrackPrefs {
  audio_lang: string | null; // ISO 639 code, e.g. "fre"
  subtitle_lang: string | null; // ISO code or "off"
}

-- marazuliptv - schéma Supabase
-- À exécuter une fois dans Supabase > SQL Editor.

create table if not exists public.playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('xtream', 'm3u')),
  server text,
  username text,
  password text,
  m3u_url text,
  created_at timestamptz not null default now(),
  constraint xtream_complete check (kind <> 'xtream' or (server is not null and username is not null and password is not null)),
  constraint m3u_complete check (kind <> 'm3u' or m3u_url is not null)
);

create index if not exists playlists_user_idx on public.playlists (user_id);

create table if not exists public.preferences (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  audio_lang text,
  subtitle_lang text,
  updated_at timestamptz not null default now()
);

-- Row Level Security : chaque utilisateur ne voit et ne modifie que ses propres lignes.
alter table public.playlists enable row level security;
alter table public.preferences enable row level security;

drop policy if exists "own playlists" on public.playlists;
create policy "own playlists" on public.playlists
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own preferences" on public.preferences;
create policy "own preferences" on public.preferences
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Aucun accès pour les visiteurs non connectés.
revoke all on public.playlists from anon;
revoke all on public.preferences from anon;

-- ---------------------------------------------------------------- v2 : synchro entre appareils
-- Historique « Reprendre » avec position de lecture.
create table if not exists public.watch_history (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  playlist_id uuid not null references public.playlists (id) on delete cascade,
  key text not null,
  name text not null,
  image text,
  url text not null,
  section text not null,
  position real not null default 0,
  duration real,
  extra jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, playlist_id, key)
);

-- Ma liste (favoris).
create table if not exists public.favorites (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  playlist_id uuid not null references public.playlists (id) on delete cascade,
  key text not null,
  item jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, playlist_id, key)
);

-- Catégories masquées / épinglées, par playlist.
create table if not exists public.playlist_prefs (
  playlist_id uuid primary key references public.playlists (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  hidden text[] not null default '{}',
  pinned text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create index if not exists watch_history_recent on public.watch_history (user_id, playlist_id, updated_at desc);

alter table public.watch_history enable row level security;
alter table public.favorites enable row level security;
alter table public.playlist_prefs enable row level security;

drop policy if exists "own history" on public.watch_history;
create policy "own history" on public.watch_history for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "own favorites" on public.favorites;
create policy "own favorites" on public.favorites for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "own playlist prefs" on public.playlist_prefs;
create policy "own playlist prefs" on public.playlist_prefs for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.watch_history from anon;
revoke all on public.favorites from anon;
revoke all on public.playlist_prefs from anon;

-- ---------------------------------------------------------------- v3 : listes nommées (Ma liste, Enfants…)
create table if not exists public.lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  playlist_id uuid not null references public.playlists (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.list_items (
  list_id uuid not null references public.lists (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  item jsonb not null,
  created_at timestamptz not null default now(),
  primary key (list_id, key)
);
alter table public.lists enable row level security;
alter table public.list_items enable row level security;
create policy "own lists" on public.lists for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own list items" on public.list_items for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and exists (select 1 from public.lists l where l.id = list_id and l.user_id = (select auth.uid())));
revoke all on public.lists from anon;
revoke all on public.list_items from anon;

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

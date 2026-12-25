-- Run this in the Supabase SQL editor for the project connected to the app.

create table if not exists public.songs (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  artist text not null default 'Imported',
  duration_sec integer not null default 0,
  bpm integer not null default 120,
  difficulty text not null default 'intermediate'
    check (difficulty in ('beginner', 'intermediate', 'advanced')),
  tab_path text not null,
  audio_path text not null,
  tab_file_name text not null,
  audio_file_names text[] not null default '{}',
  youtube_source jsonb,
  created_at timestamptz not null default now()
);

alter table public.songs
  add column if not exists youtube_source jsonb;

-- The score<->audio mapping produced by DTW alignment (points, anchors, method,
-- diagnostics). Stored with the song so a device that has never aligned it -- or
-- one whose localStorage was cleared -- gets the map with the song instead of
-- falling back to the linear offset.
alter table public.songs
  add column if not exists sync_map jsonb;

alter table public.songs enable row level security;

drop policy if exists "Users can read their songs" on public.songs;
create policy "Users can read their songs"
  on public.songs for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users can insert their songs" on public.songs;
create policy "Users can insert their songs"
  on public.songs for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can update their songs" on public.songs;
create policy "Users can update their songs"
  on public.songs for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can delete their songs" on public.songs;
create policy "Users can delete their songs"
  on public.songs for delete
  to authenticated
  using (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public)
values ('song-files', 'song-files', false)
on conflict (id) do nothing;

drop policy if exists "Users can upload their song files" on storage.objects;
create policy "Users can upload their song files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'song-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "Users can read their song files" on storage.objects;
create policy "Users can read their song files"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'song-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "Users can update their song files" on storage.objects;
create policy "Users can update their song files"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'song-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'song-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "Users can delete their song files" on storage.objects;
create policy "Users can delete their song files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'song-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

-- Practice sessions: one graded take of a song or a drill, for progress charts.
-- Only numbers are stored; the take's audio stays on the player's device, so
-- audio_path is null for now (kept for a later, opt-in upload).
-- song_id is text, like songs.id, and has no foreign key: bundled songs have no
-- row in songs. The app deletes a song's sessions when it deletes the song.
create table if not exists public.practice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  song_id text,
  drill text check (drill in ('even-eighths', 'long-short', 'finger-check', 'the-shift')),
  bpm integer not null check (bpm between 1 and 1000),
  scores jsonb not null,
  notes jsonb not null default '[]'::jsonb,
  audio_path text,
  created_at timestamptz not null default now(),
  constraint practice_sessions_song_or_drill check ((song_id is null) <> (drill is null))
);

create index if not exists practice_sessions_user_created
  on public.practice_sessions (user_id, created_at desc);

alter table public.practice_sessions enable row level security;

drop policy if exists "Users can read their practice sessions" on public.practice_sessions;
create policy "Users can read their practice sessions"
  on public.practice_sessions for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users can insert their practice sessions" on public.practice_sessions;
create policy "Users can insert their practice sessions"
  on public.practice_sessions for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can delete their practice sessions" on public.practice_sessions;
create policy "Users can delete their practice sessions"
  on public.practice_sessions for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Minutes practised per day, for the heatmap (features/progress/data/practiceLog.ts).
-- One row per device, replaced whole as the day goes on, so two devices add up.
-- `day` is the player's own date. `seconds` maps "song:<id>", "drill:<id>" or
-- "coach" to seconds.
create table if not exists public.practice_days (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device_id text not null,
  day date not null,
  seconds jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id, day)
);

alter table public.practice_days enable row level security;

drop policy if exists "Users manage their practice days" on public.practice_days;
create policy "Users manage their practice days"
  on public.practice_days for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- The voice coach (docs/ai-coach.md): sessions, takes and weak-spot notes.
-- Only numbers and words are stored; raw audio and video never leave the device.
-- tab_id is text with no foreign key, like practice_sessions.song_id.
create table if not exists public.coach_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  mode text not null check (mode in ('coach', 'tab')),
  tab_id text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  personality text not null default 'friend' check (personality in ('sensei', 'friend', 'hype')),
  recap text
);

create index if not exists coach_sessions_user_started
  on public.coach_sessions (user_id, started_at desc);

-- user_id is repeated here so row-level security needs no join.
create table if not exists public.coach_takes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.coach_sessions(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  exercise jsonb,
  bar_start integer,
  bar_end integer,
  bpm integer,
  mean_abs_ms integer,
  early_late_bias_ms integer,
  miss_count integer not null default 0,
  extra_count integer not null default 0,
  technique_flags jsonb not null default '{}'::jsonb,
  posture_flags jsonb not null default '[]'::jsonb,
  feedback_text text,
  created_at timestamptz not null default now()
);

create index if not exists coach_takes_session on public.coach_takes (session_id);

-- tab_id null = applies everywhere.
create table if not exists public.coach_weak_spots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tab_id text,
  skill text not null,
  issue text not null,
  times_seen integer not null default 1,
  last_seen_at timestamptz not null default now(),
  resolved boolean not null default false
);

create index if not exists coach_weak_spots_user on public.coach_weak_spots (user_id, last_seen_at desc);

alter table public.coach_sessions enable row level security;
alter table public.coach_takes enable row level security;
alter table public.coach_weak_spots enable row level security;

drop policy if exists "Users manage their coach sessions" on public.coach_sessions;
create policy "Users manage their coach sessions"
  on public.coach_sessions for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users manage their coach takes" on public.coach_takes;
create policy "Users manage their coach takes"
  on public.coach_takes for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.coach_sessions s
      where s.id = session_id and s.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users manage their coach weak spots" on public.coach_weak_spots;
create policy "Users manage their coach weak spots"
  on public.coach_weak_spots for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Added with live mode (docs/ai-coach.md).
alter table public.coach_sessions add column if not exists live_minutes numeric not null default 0;
alter table public.coach_sessions add column if not exists cost_usd numeric not null default 0;

-- What the coach has cost, one row per reply or stretch of live voice. The
-- server adds them up to enforce the monthly cap, so rows can be added and
-- read but not changed or removed by the account.
create table if not exists public.coach_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('live', 'voice', 'claude')),
  cost_usd numeric not null check (cost_usd >= 0),
  seconds integer,
  ref text,
  created_at timestamptz not null default now()
);

create index if not exists coach_usage_user_created on public.coach_usage (user_id, created_at desc);

alter table public.coach_usage enable row level security;

drop policy if exists "Users read their coach usage" on public.coach_usage;
create policy "Users read their coach usage"
  on public.coach_usage for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users add their coach usage" on public.coach_usage;
create policy "Users add their coach usage"
  on public.coach_usage for insert
  to authenticated
  with check (user_id = (select auth.uid()));

-- The coach's plan for one song: its parts, goal, how well each bar is known, and
-- notes (features/coach/data/songPlan.ts). One row per song, replaced whole.
create table if not exists public.coach_song_plans (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  song_id text not null,
  plan jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, song_id)
);

alter table public.coach_song_plans enable row level security;

drop policy if exists "Users manage their coach song plans" on public.coach_song_plans;
create policy "Users manage their coach song plans"
  on public.coach_song_plans for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Song cuts (docs/song-cuts.md): named sections of a song, and cuts made from them.
-- Only the recipe is kept, never audio. Bars count from 0 in the order they are
-- played, repeats written out. The ids are made in the browser.
create table if not exists public.song_sections (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null,
  song_id text not null,
  name text not null,
  start_bar integer not null check (start_bar >= 0),
  end_bar integer not null,
  source text not null default 'manual' check (source in ('manual', 'tab', 'detected')),
  draft boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (end_bar > start_bar)
);

create index if not exists song_sections_user_song on public.song_sections (user_id, song_id);

alter table public.song_sections enable row level security;

drop policy if exists "Users manage their song sections" on public.song_sections;
create policy "Users manage their song sections"
  on public.song_sections for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- `entries` is the ordered list of sections with how each is joined; `ending` is how
-- the cut stops (features/cuts/data/cutTypes.ts).
create table if not exists public.song_cuts (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null,
  song_id text not null,
  name text not null,
  position integer not null default 0,
  entries jsonb not null default '[]'::jsonb,
  ending jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists song_cuts_user_song on public.song_cuts (user_id, song_id);

alter table public.song_cuts enable row level security;

drop policy if exists "Users manage their song cuts" on public.song_cuts;
create policy "Users manage their song cuts"
  on public.song_cuts for all
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Since 2026-10-30 Supabase opens no new table to the app by itself, so each one is
-- opened here. The policies above still decide which rows a user can reach.
grant select, insert, update, delete on
  public.songs,
  public.practice_sessions,
  public.practice_days,
  public.coach_sessions,
  public.coach_takes,
  public.coach_weak_spots,
  public.coach_song_plans,
  public.song_sections,
  public.song_cuts
  to authenticated;
grant select, insert on public.coach_usage to authenticated;

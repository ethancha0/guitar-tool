# Learn Bass

Learn Bass is a web app for practicing bass parts against the original
recording. It imports a Guitar Pro/PowerTab score, pairs it with backing audio,
renders the tab in the browser, and keeps the score cursor synchronized to the
recording with an alignment pipeline built for real-song tempo drift.

## What It Does

- Imports tabs from local Guitar Pro/PowerTab files or Songsterr search/results.
- Imports backing audio from local files or YouTube search/download.
- Renders multi-track notation and tablature with alphaTab, including track
  selection, tab-only display, looping, speed control, and separate backing /
  reference-synth volume.
- Syncs alphaTab to the real recording instead of alphaTab's MIDI playback, so
  users practice against the source audio.
- Generates score-to-audio maps with either a fast onset/offset estimate or a
  dev-only DTW pipeline for nonlinear tempo alignment.
- Keeps songs in the signed-in user's account: Supabase Auth, Postgres metadata,
  private Storage files, and row-level security. Importing needs a sign-in;
  without a Supabase project configured, songs stay in the browser instead.
- Includes diagnostics for alignment quality: waveform overlays, bar/beat
  markers, manual anchors, onset residuals, and DTW retry controls.

## Architecture Flow

```text
Library / ImportSongDialog
  -> Songsterr API routes resolve metadata and convert revisions to .gp files
  -> YouTube API routes use yt-dlp + ffprobe/ffmpeg for search and audio import
  -> tab bytes are stored as song metadata; audio bytes are cached in IndexedDB
  -> tab/audio files upload to Supabase Storage and metadata to Postgres, then the song is added
  -> player route opens immediately and queues background alignment

Player / AlphaTabPlayer
  -> alphaTab loads the Guitar Pro/PowerTab bytes and renders the selected track
  -> imported audio is the playback clock via EnabledExternalMedia mode
  -> SyncMap maps score time <-> audio time for cursor movement and future scoring
  -> DTW jobs can replace the initial offset map without reloading the player

Alignment / align/
  -> alphaTab converts the GP score to MIDI + bar/beat timing data
  -> ffmpeg prepares the recording as 22.05 kHz mono PCM WAV for analysis
  -> Python + librosa + SyncToolbox MrMsDTW produce a monotonic nonlinear warp path
  -> the client resamples that path into alphaTab sync points and stores it per song
```

## Tech Stack

- **Frontend:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS.
- **UI:** Radix Dialog primitives, lucide-react icons, class-variance-authority,
  clsx, and tailwind-merge.
- **Music rendering:** `@coderline/alphatab` served from same-origin assets in
  `public/alphatab` for worker/worklet compatibility.
- **Media import:** Node.js route handlers wrap `yt-dlp`, `ffmpeg`, and
  `ffprobe` for YouTube search, download, validation, duration checks, and audio
  normalization. Deployment uses npm-bundled binaries, with env-var overrides
  available for custom hosts.
- **Tab import:** Songsterr lookup/download helpers resolve current revisions
  and convert fetched parts into Guitar Pro data for alphaTab.
- **Persistence:** IndexedDB for large local audio files (as bytes, since iOS Safari can refuse Blobs), localStorage for small
  preferences/sync metadata, and Supabase Auth + Postgres + private Storage for
  imports (optional in local development).
- **Alignment:** TypeScript `SyncMap` utilities plus a Python offline pipeline
  using librosa, fluidsynth, and SyncToolbox MrMsDTW.
- **Testing:** Vitest unit tests cover sync maps, audio clocks, alignment queue
  behavior, waveform/onset logic, Songsterr parsing, and YouTube media helpers.

## Run Locally

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build + type check
npm test         # Vitest
```

For YouTube import and alignment audio preparation on macOS, Homebrew binaries
work locally:

```bash
brew install yt-dlp ffmpeg
```

Deployment does not need Homebrew. The app includes `youtube-dl-exec`,
`ffmpeg-static`, and `@derhuerst/ffprobe-static`, and `next.config.mjs` traces
those files into the media API routes. If your host provides its own binaries,
override them with:

```bash
YT_DLP_PATH=/absolute/path/to/yt-dlp
FFMPEG_PATH=/absolute/path/to/ffmpeg
FFPROBE_PATH=/absolute/path/to/ffprobe
```

For account-backed imports, create `.env.local`:

```bash
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
```

Then run `supabase/schema.sql` in Supabase, enable Google Auth, and configure
the OAuth callback for `/auth/callback`.

For the Play Along practice coach, optionally add `ANTHROPIC_API_KEY` to
`.env.local` (server-only) and set a monthly spend limit in the Anthropic
Console. Without a key, quick tips come from the built-in rules and "Ask the
coach" is unavailable. Quick tips use Claude Haiku 5.5; chat uses Claude Sonnet
5.5. The coach sends Anthropic derived performance data (scores, timing, the
notes you struggled with), the song's title, artist, tempo and tuning, your
optional About me profile, and what you type into the chat. It never sends
audio or account details, and per-run chats are not saved. Claude only writes
text: the buttons a tip shows always come from the app's own rules.

The same key lets the player write easy, medium, hard and solo versions of a
song's bass tab (the Versions button). That sends Anthropic the bass part, its
tempo and section names, and the song's title and artist. It costs roughly $1 to
$3 a song, and counts towards `COACH_MONTHLY_CAP_USD`. Without a key, a simple
Easy version can still be made. On a Claude plan, the skill in `skills/bass-versions`
makes them in a chat instead: `npm run build:skill` packs it for claude.ai. See
[docs/ai-bass-tabs.md](docs/ai-bass-tabs.md).

For the voice coach's live mode and natural voice (`/coach`), also add
`OPENAI_API_KEY`, `COACH_LIVE_USERS` (the account emails or user ids allowed to
use it, comma separated) and optionally `COACH_MONTHLY_CAP_USD` (default 30).
While live mode is on, your talking microphone streams to OpenAI; the bass and
the camera never do. See [docs/ai-coach.md](docs/ai-coach.md).

For DTW alignment, set up the Python environment in `align/README.md` and point
`ALIGN_PYTHON` at that interpreter. The `/api/align` route is intentionally
disabled in production because alignment is treated as an offline preprocessing
step.

## Project Layout

```text
app/                         Next.js pages and API route handlers
features/library/            import dialog, song grid, local/Supabase song stores
features/player/components/  alphaTab player, transport, mixer, diagnostics UI
features/player/data/        sync maps, audio clock, DTW queue, waveform/onset logic
features/versions/           easy, medium, hard and solo versions of a bass tab
lib/songsterr/               Songsterr lookup, revision parsing, GP conversion
lib/youtube/                 yt-dlp/ffmpeg wrappers and media validation
lib/supabase/                browser/server Supabase clients
lib/coach/                   server-only Claude calls and prompts for the coach
lib/versions/                server-only Claude call and prompt for the versions
skills/bass-versions/        the same versions in a Claude chat, as a skill
align/                       offline score-to-recording DTW alignment tools
docs/                        implementation notes and sync audits
supabase/schema.sql          account storage schema, bucket, and RLS policies
```

## Deeper Notes

- [Index of all docs](docs/README.md)
- [YouTube import pipeline](docs/youtube-import-pipeline.md)
- [Alignment pipeline](align/README.md)
- [Sync audit](docs/sync-audit.md)
- [End-of-song drift and anchors](docs/sync-audit-2.md)
- [alphaTab timing drift audit](docs/sync-audit-3.md)

# Practice history: the heatmap and the Recordings page

Built on 2026-12-24. `/progress` opens on a year of practice, one square a day,
and `/progress/recordings` lists every kept take by song.

| File | Job |
| --- | --- |
| `features/progress/data/practiceTime.ts` | All the counting rules and date maths (pure, tested) |
| `features/progress/data/practiceLog.ts` | `usePracticeTime` counts, `usePracticeDays` reads; localStorage and the account |
| `features/progress/components/PracticeHeatmap.tsx` | The calendar, the chosen day, and the table view |
| `features/progress/components/RecordingsBrowser.tsx` | The library: search, songs, sorting, and the take open beside it |
| `features/progress/data/useRecordingList.ts` | The list, and loading one take whole |
| `features/player/data/playAlong/recordingIndex.ts` | A short description of every take (pure parts tested) |
| `features/player/data/playAlong/useRecordingPlayer.ts` | Playing, cleaning, renaming and saving a take, shared with the player |
| `supabase/schema.sql` | The `practice_days` table |

## What counts as practice

There is no start button. `usePracticeTime` runs in the player, drills and coach.

- **Bass input open:** time counts from one heard note to the next. A gap up to
  2 minutes is still practice (a rest, a page turn). Silence at the end never is,
  and one stray note alone is nothing.
- **No input open:** the app can't hear the bass, so a song playing counts. It
  stops after 15 minutes with the computer untouched: a loop left running.
- **A day counts at 5 minutes** (`COUNTS_SEC`). Shades start at 5, 15, 30 and 60
  minutes (`LEVEL_SEC`). Under 5 minutes is an outline only.
- **The keyboard rhythm game at `/practice/[songId]` does not count.** It isn't
  playing bass.

Rules the code depends on:

- **`until` stops double counting.** Two tabs both report the same minutes; the
  second only adds what is past the last moment counted. A clock set back is told
  apart from a tab reporting late by comparing with the time of writing.
- **A tick over 90 s late means the computer slept,** and that stretch is dropped.
  Hidden tabs still tick about once a minute.
- **Days are the player's local date.** A session over midnight is split.
- Written every 5 s and when the page closes, so a crash loses seconds.

## Days before this existed

Earlier days are worked out from saved graded sessions and saved recordings, each
time the page opens. Nothing is written. They read low: only takes were saved, not
the playing between them. For each day and song the longer of counted and
worked-out time is used, since a day's takes are part of its counted time.

## Where it is kept

- localStorage: `learn-bass.practice-days`, `learn-bass.device-id`,
  `learn-bass.recording-index`.
- Signed in, each day also goes to `practice_days`, **one row per device**, so a
  phone and a laptop add up instead of overwriting each other. **Run the
  `practice_days` part of `supabase/schema.sql` in the Supabase SQL editor** first.
  Until then the device copy still works and a warning is logged once.

## Colours

`--heat-1` to `--heat-4` in `app/globals.css`, one blue in four steps, with its own
set for dark mode. The accent colour is not used: it means "playing now" or "needs
attention". In light mode longer days are darker; in dark mode they are brighter,
so the longest day stands out from the background in both.

## Recordings page

Since 2026-12-25 it also shows takes kept in a folder on the Mac. The folder, the
library's screens and their rules are in step 8 of
[recording-studio-plan.md](recording-studio-plan.md).

- **The list never loads the takes.** Sound is several MB a minute, plus video.
  `recordingIndex` keeps names, lengths and sizes, and is rebuilt from the
  recordings whenever it doesn't match them, so losing it loses nothing.
- **One take is loaded when it is picked** (`useOpenTake.ts`).
- **A song deleted or missing on this device** plays bass only.
- `Recording.recordedAt` is when a take was made. Takes from before it show when
  they were last saved, so an old take renamed later shows the later date.
- **The address says what is open:** `?song=<id>`, which the player's panel links to
  ("All recordings of this song"), and `?take=<key>`, which the heatmap's day links to.
  A take's key changes when it moves to the folder; `findTake` still finds it.
- **Search** matches the start of each word in the song, name, file and date
  (`recordingSearch.ts`), so "take 6" doesn't match 2026.
- **Recordings live only in the browser or folder they were made in,** so this page is
  empty on another device even when the heatmap isn't.

## Checked

Tests: the counting rules, day splitting, two tabs, summaries, and the index.

In Chrome with a made-up bass input and camera, signed out: recording a take
counted its time and listed it; the heatmap by mouse and arrow keys; light, dark
and 390 px wide; opening, playing with video in time, renaming, pinning, Save WAV
and Save video from the Recordings page. Also the song picker and its links.

**Not checked:** the account sync, a real bass, Safari, two real tabs, and time
counted from playback, drills and the coach in the browser.

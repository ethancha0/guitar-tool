# How sync and imports work, in depth

[sync.md](sync.md) comes first: what the state is, how accurate, what is broken, what not to
do. This file is for when you are going to change something and need to know how the parts
fit together. It describes the system as rebuilt in December 2026 (aligner version 4).

**Keep it true:** a change that makes a sentence here wrong corrects it in the same commit.
Numbers belong in `sync.md`, not here.

- [What is new](#what-is-new)
- [Four kinds of time](#four-kinds-of-time)
- [Which file does what](#which-file-does-what)
- [What is stored where](#what-is-stored-where)
- [The life of an alignment](#the-life-of-an-alignment)
- [How the aligner decides](#how-the-aligner-decides)
- [From the map to the cursor](#from-the-map-to-the-cursor)
- [Sounds that go with the song](#sounds-that-go-with-the-song)
- [Imports](#imports)
- [What runs where, and how a change gets live](#what-runs-where-and-how-a-change-gets-live)
- [If you want to…](#if-you-want-to)
- [Tests](#tests)
- [Traps](#traps)

## What is new

Useful when old code, an old map or an old document says something else.

| | Until December 2026 | Now |
| --- | --- | --- |
| Judging a map | An early check on the first pass refused good recordings | The finished map is judged (`MATCH_LIMIT` in `align.py`) |
| Recordings with an intro, a cut, another key | Refused | Lined up. A search through the whole recording when the usual one isn't clearly right |
| What the aligner listens to | The whole band, two instruments sometimes on one MIDI channel | A channel each, and the bass register by itself too, so bass-only tabs work |
| Swing | Ignored | `swing.py` moves late sixteenths, marked `swing` in the map |
| The end of a short recording | The rest of the tab squeezed into it | Folded into a few milliseconds. `SyncMap.holds` says what the recording has |
| Playing an mp3 | As it was, up to 1.1 s out after a jump | A WAV copy (`playbackAudio.ts`) |
| Where the song is | `currentTime` as playback started | `AudioClock`, measured again once the sound moves |
| Clicks, synth, takes, count-in | On the context's time, so late at the speaker | From `clock.forSounds()` |
| Songsterr | Our server asked | The browser asks. Our server only when the answer can't be read |
| Repeats and grace notes from Songsterr | Lost, or late | Kept. Old imports are recognised (`tabDamage`) and offered again |
| YouTube | yt-dlp without Node, one bad result failed a search | Node given to it, and the worker keeps itself up to date |
| A dropped connection | Stored as "this song failed" | `interrupted`, tried again on the next open |
| Two places set by hand on a refused song | Moved two seconds either side | Enough to play on, and to start the aligner from |
| A song's new tab | Could end up on the old tab's map | Settings, saves and runs name the tab they are for |

## Four kinds of time

Most sync bugs here were one of these taken for another.

| Time | In the code | What it is |
| --- | --- | --- |
| Tab time | `scoreTime`, `scoreSec` | Seconds into the tab at its written tempo, with repeats played out. What maps, bars and notes are in |
| Recording time | `audioTime`, `mediaTime` | Seconds into the recording |
| Context time | `ctxTime`, `ctx.currentTime` | The sound card's clock. Sounds are scheduled on it and plucks are stamped with it |
| alphaTab's time | `api.timePosition` (ms) | Tab time **divided by the playback speed**. Use `tabTimeSec(api)` |

**What the browser says is not what you hear.** Three differences, all handled by
`AudioClock`:

1. *The start.* `currentTime` moves on for a moment before any sound does. The clock guesses
   from how long the last starts took, then measures for a third of a second.
2. *The output.* The browser gives the song's position as it is heard. A sound started on the
   context still has to go through the output (`outputLatency`: 30-40 ms, more over
   Bluetooth). `forSounds()` takes that off. On an iPhone the song itself goes through the
   context, because volume can't be set there otherwise, and then nothing is taken off
   (`playsThroughContext`). `?webaudio-volume=1` forces that path on a desktop.
3. *Slowed songs.* Chromium plays about 24 ms further on than it says when it slows a song
   down with its pitch kept (`heardAheadSec`). Other browsers haven't been measured.

`clock.now()` and `clock.position` say what is heard. `clock.mediaTimeAt(ctxTime)` says what
was heard when a pluck came in. `clock.forSounds()` is for scheduling.

## Which file does what

| Part | Files |
| --- | --- |
| Tab to notes, beats, bars | `align/gp-to-midi.mjs` for the aligner, `features/player/data/scoreTimeline.ts` for the app. They have to agree |
| Aligner | `align/align.py` (runs it all, judges, writes `sync.json`), `refine.py`, `swing.py`, `channels.mjs` |
| Starting it, waiting for it | `features/player/data/alignmentQueue.ts`, `alignCapability.ts`, `syncGenerator.ts`, `app/api/align/`, `lib/align/provider.ts` |
| On GitHub | `.github/workflows/align-song.yml`, `scripts/align-song.mjs`, `scripts/align-report.mjs` (tells the app when a run failed) |
| The map | `syncMap.ts` (the maths), `buildSyncMap.ts` (from what is stored to what is played) |
| alphaTab's cursor | `backingSync.ts`, and `toAlphaTabBarSyncPoints` and `compensateFlatSyncPoints` in `syncMap.ts` |
| Loading and playing the recording | `playbackAudio.ts`, `audioClock.ts`, `audioEngine.ts` |
| Sounds with the song | `metronome.ts`, `trackSynth.ts`, `clickTrack.ts` and `countIn.ts`, `playAlong/useTakePlayer.ts` |
| Your own playing | `playAlong/bassInput.ts`, `takeRecorder.ts`, `calibrate.ts` |
| Fixing a map by hand | `/sync-debug/<id>`: `SyncDebugView.tsx`, `SyncAnchorEditor.tsx`, `syncDebugSession.ts` |
| Songsterr | `lib/songsterr/`, `ImportSongDialog.tsx`, `SongsterrBookmark.tsx`, `TabDamageNotice.tsx`, `features/library/data/replaceTab.ts` |
| YouTube | `lib/youtube/`, `services/yt-dlp-worker/` |

Files without a path are in `features/player/data/` or, for the dialogs, next to the page
that shows them.

## What is stored where

| What | Where |
| --- | --- |
| The map, as `StoredSyncMap` (`songStore.ts`) | `songs.sync_map` in the account, and `localStorage` `learn-bass.audio-sync` under the song's id |
| The last failed run: `lastRun` {state, message, reason, alignerVersion, at, url} | In `songs.sync_map`, next to the map |
| What this device knows of the run: `dtwStatus`, `dtwMessage`, `dtwReason`, `dtwQueuedAt`, `realignedFor`, `tab`, and `accountPlaces`: the places the account had when it was last read | `learn-bass.audio-sync` only |
| Tab and recording as imported | Bucket `song-files`. On the device: the recording in IndexedDB `learn-bass`, store `backing-audio`, and songs that aren't in the account in `localStorage` `learn-bass.imported-songs` |
| Takes | IndexedDB `learn-bass-recordings`. `exactSong` marks those recorded to the WAV copy |

In a map, `points` is what the aligner made and `anchors` are the places set by hand. They
are kept apart, so a new run doesn't lose them. `createdAt` is when it was solved, `updatedAt`
when it was last edited. On opening a song, the copy that was edited last is taken
(`syncMapStamp`).

**Saving** (`pushSyncMap`) reads the account first. It keeps the map that was solved last, and
changes only the places that were set, moved or removed on this device since `accountPlaces`
(`mergePlaces`). So two devices can have a song open at once (`twoDevices.test.ts`). Without a
connection nothing is saved, and the next edit or the next opening does it.

## The life of an alignment

1. **It is asked for** after an import (`queueAlignment`), or when a song is opened
   (`recoverAlignment`): no map, a map of an older version, or a refusal by an older version.
2. **`GET /api/align` says how.** `local`: the server runs Python itself, one song at a time
   (development). `dispatch`: GitHub does it (live). `unavailable`: neither.
3. **On GitHub** the job reads the tab, the recording and the places set by hand from the
   account, and writes the map there. The app looks at the row every 10 s for up to 20
   minutes. It holds the player for ten of them at most, and only for a song's first map.
4. **It ends** in one of four ways:

| Outcome | `dtwStatus`, `dtwReason` | Tried again |
| --- | --- | --- |
| A map | `ready` | When `ALIGNER_VERSION` goes up |
| Refused: the tab and the recording don't match | `failed`, `mismatch`. With an older map `ready`, `mismatch`: it plays on, and the player says that it may be wrong | When `ALIGNER_VERSION` goes up, or by hand. Other devices believe `lastRun` and don't ask again |
| Cut off: connection lost, time ran out | `failed`, `interrupted` | On the next open |
| Never started: signed out, no token on the server | Not a failure. Only `dtwMessage` | On the next open |

- **A song keeps playing on the map it has** until a better one arrives.
- **`realignedFor`** makes a device ask once per version. `restart` starts a run although one
  is out, for a new tab, and the old one's answer no longer counts (`newRun`).
- **The run saves only if the song still has the tab it read**, and reads the places set by
  hand again just before it does.

## How the aligner decides

`align.py` renders the tab with a soundfont and compares the two recordings.

1. **First pass** (SyncToolbox's MrMsDTW): a rough path. It may be wrong: it is only judged
   when the second pass couldn't run.
2. **Second pass** (`refine.py`, its docstring has the six steps): for each beat, how well
   eight beats of the tab fit at every place near the path, then the best path through all of
   that. Moving costs a little, jumping costs a flat amount. Repeated from its own result.
3. **Everywhere:** if the match isn't clearly right (`CLEAR_MATCH`, `CLEAR_ELSEWHERE`), the
   same from a coarse search through the whole recording. The better match wins.
4. **Another key:** the tab moved by its best guess of the recording's key, kept if it matches
   better by `KEY_GAIN`. The player then says how far off the recording is.
5. **The verdict** on the finished map: the average match over the beats that have something
   to hear, less what the jumps cost. The song is refused under `MATCH_LIMIT`, or when more
   than `LOST_LIMIT` of the beats fit better somewhere else. It gets a warning
   (`low-confidence`) under `SURE_MATCH`, over `ELSEWHERE_LIMIT`, when a stretch between two
   jumps matches weakly by itself, or when there was no soundfont to render the tab with.
6. **Swing** (`swing.py`): sixteenths that the band plays later than written, one delay for
   the song. Only with enough notes that agree.

Places set by hand hold the beats next to them in every step.

A map's `diagnostics` say how it went: `refineMatch`, `refineElsewhereShare`,
`suspectRegions`, `recordingSemitones`, `swingMs25` and `swingMs75`, `refineBeatsLeftOut`
(parts the recording doesn't have) and `refineBeatsSilent` (beats with nothing to hear).

The limits come from seven real songs, wrong pairings of them, and made-up ones. Before you
move one, run `stress.py` and look at how far right and wrong songs are apart.

## From the map to the cursor

`buildPlaybackSyncMap` turns what is stored into a `SyncMap`, and says from what
(`syncSource`): `dtw` (a solved map, bent two seconds either side of each place set by hand),
`anchors` (two or more places set by hand and no map: straight lines between them), `offset`
(neither: the written tempo from the start) or `none`.

`SyncMap` goes both ways, never backwards. `holds(tabTime)` is false for what the recording
leaves out: there the map runs through seconds of tab in a few milliseconds.

`toAlphaTabBarSyncPoints` gives alphaTab a point for every beat, and where the map bends
inside a beat. alphaTab cuts each stretch to whole milliseconds, so
`compensateFlatSyncPoints` works out from alphaTab's own sums what to give it instead. Then
`BackingMediaSync` tells alphaTab where the `<audio>` element is on every frame.

The practice view, Play Along, the coach and the drills don't use alphaTab for time. Each has
an `AudioClock` of its own, and where there is a song, the same map.

## Sounds that go with the song

```ts
const clock = new AudioClock(audio, { context: ctx, onAnchor: (at) => schedule(clock.forSounds(at)) });
// in schedule: take back what is queued, stop if !at.running, and for each `tabTime` to sound
if (!map.holds(tabTime)) continue;                     // the recording leaves it out
const when = at.ctxTime + (map.scoreTimeToAudioTime(tabTime) - at.mediaTime) / at.rate;
```

- `onAnchor` is called at every start, jump, pause and change of speed, and again when the
  position has been measured properly. Schedule afresh each time.
- **The count-in** can't use a clock, because the song isn't running yet. It starts the song
  60 ms before beat 1 (`SONG_START_SEC`), which is what Chromium takes to be heard. That
  varies by some 20 ms, and nobody can tell beforehand.
- **Takes** carry marks (`TakeMarker`): at this context time, that recording time was heard.
  Played back, the song is started where the marks say. Takes without `exactSong` were
  recorded to the mp3 itself, so they are played with the mp3 itself.
- **The delay saved by calibration** is what lies between the song's clock and a pluck on it.
  Its clicks take the song's own path (`playLikeASong`) and are timed by an `AudioClock`, so on
  an iPhone it holds the output's delay too. Drills and the coach play their clicks the same way.
  `latencyClock` drops delays that were measured differently.

## Imports

**Songsterr.** `client.ts` is the only way in: `findSongs`, `lookUpSong`, `downloadTab`. The
browser asks. Our server is asked only when the browser can't read the answer
(`UPSTREAM_FAILED`), never after a refusal (`REFUSED`). Then the dialog offers the bookmark:
a link to drag to the bookmarks bar, which sends the song's description from Songsterr's own
page back to us in the address (`#songsterr=…`). `handoff.ts` checks every field of it.

A tab is JSON, one file for each track (`revision.ts`). `gp7.ts` builds an alphaTab score
from it and writes a `.gp`. `problems.ts` finds bars that don't add up. `origin.ts` leaves a
note in the file that says which song it came from, and `tabDamage` recognises files the old
converter damaged, so that "Get it again" can replace them (`replaceTab.ts`).

[What Songsterr allows](sync-fix-plan.md#songsterrs-rules) is written down, and what the
owner decided. Don't widen it without asking.

**YouTube.** `provider.ts` picks the worker (live) or this machine's yt-dlp (development).
Both run the same yt-dlp options, and both explain a failure with
`services/yt-dlp-worker/failure.mjs`, which tells "out of date" from "takes us for a robot".
See [youtube-import-pipeline.md](youtube-import-pipeline.md) and the
[worker's README](../services/yt-dlp-worker/README.md).

## What runs where, and how a change gets live

| Part | Runs on | Gets live by |
| --- | --- | --- |
| The app, its API, Songsterr's converter (in the browser) | Vercel | Merging to `main` |
| The aligner | GitHub Actions, which always takes the workflow and the code of `main` | Merging to `main` |
| The YouTube worker | Fly | By hand: `fly deploy --no-cache` in `services/yt-dlp-worker` |
| Songs, maps | Supabase | - |

So a new `ALIGNER_VERSION` goes live for the app and the aligner together. A preview of a
branch has the branch's app but `main`'s aligner: if their versions differ, each song it
opens is lined up once by the old one.

Settings: `ALIGN_GITHUB_REPO` and `ALIGN_GITHUB_TOKEN` (or `ALIGN_WORKER_URL`,
`ALIGN_PROVIDER`), `YOUTUBE_WORKER_URL`, `YOUTUBE_WORKER_TOKEN`, `YOUTUBE_PROVIDER`. On
GitHub: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

## If you want to…

| … | Do this |
| --- | --- |
| Add a song to score against | `truth.json` as [`bench.py`](../align/bench.py) says, then check that with [`check_truth.py`](../align/check_truth.py) |
| Change what the aligner puts out | Run `bench.py` and `stress.py` before and after. Raise `ALIGNER_VERSION` in both places, once per release. Correct the scores in `sync.md` |
| Play a recording in a new place | `toPlaybackAudio(file)` for the source, an `AudioClock` for the position |
| Add a sound that goes with the song | [As above](#sounds-that-go-with-the-song), then run the [lab](../scripts/sync-lab/README.md) |
| Score something the player does | `clock.mediaTimeAt(ctxTime - inputDelay)`, then `map.audioTimeToScoreTime` |
| Know where alphaTab is in the tab | `tabTimeSec(api)`, or ticks (`api.tickPosition`) |
| Find out why a song has no map | What the player says, then `songs.sync_map.lastRun`, whose `url` is the run's log |
| Line up one song again | "Run the aligner again" on `/sync-debug/<id>`. Or on GitHub: Actions, "Align song", with the song's id |
| See if a song is lined up right | `/sync-debug/<id>` clicks on the map's beats or bars over the recording. In the player's console: `__syncDebug()` |
| Know what an import error means | [The table in audit 4](sync-audit-4.md#what-the-message-on-screen-means) |

## Tests

| What | Where |
| --- | --- |
| The map's maths, and what is played from what is stored | `syncMap`, `buildSyncMap`, `syncVerify`, `scoreTimeline` `.test.ts` |
| Waiting, versions, refusals, two devices | `alignmentQueue.test.ts`, and `alignmentRuns.test.ts`, which plays the live site from end to end |
| Clock, clicks, synth, count-in | `audioClock`, `metronome`, `trackSynth`, `clickTrack`, `countIn`, `playbackSpeed` `.test.ts`, with `testing/fakePlayback.ts` for the browser |
| The second pass, on made-up music | `align/test_refine.py` |
| Tab to MIDI | `align/gp-to-midi.test.mjs` |
| Songsterr, YouTube | `lib/songsterr/`, `lib/youtube/`, `services/yt-dlp-worker/`. Never the real sites |

They can't hear anything. What comes out of the speaker is only checked by
[the lab](../scripts/sync-lab/README.md), and whether a map is right only by `bench.py` with
real songs.

## Traps

- **A song's position can be measured against the wrong thing.** Audit 4 compared playback
  with what the browser reports and found nothing, while clicks came 36-64 ms late at the
  speaker. Measure what is heard.
- **`outputLatency` is 0** for the first moments of an audio context (0.4 s here), so read it
  when you need it, not once.
- **`tickPosition` counts repeats out**, and so does tab time. Bar numbers in the tab don't.
- **vitest can fail with every test passed**, when something throws after its test. Look at
  the exit code.
- **`npm run lint` doesn't work.** This Next has no `lint` command. Use
  `npx tsc --noEmit -p .`.
- **alphaTab in a test:** write the tab as alphaTex and export it with `Gp7Exporter`, as
  `scoreTimeline.test.ts` does. No Guitar Pro file is needed.
- **`currentTime` of the context moves in steps** of about 12 ms, and the element's scatters by
  5. Take the middle of many readings, not one.

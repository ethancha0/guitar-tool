# Sync and imports: read this first

How a bass tab ends up in time with a recording, how well that works, and what is known
to be wrong. This is the short, current version. The audits behind it are evidence and
stay as they were written.

_Describes aligner version 3. Last checked 2026-12-25._

**Keep this file true.** In the same commit as a change: move a fixed fault out of the
table, correct a number you measured again, add a dead end you tried. Replace lines
instead of adding to them, and keep it under 130 lines.

| Need | Read |
| --- | --- |
| What is being fixed next, and how to tell it's done | [sync-fix-plan.md](sync-fix-plan.md) |
| The measurements behind this file, and what each import error means | [sync-audit-4.md](sync-audit-4.md) |
| Why alphaTab needs corrected sync points | [sync-audit-3.md](sync-audit-3.md) |
| Aligner options, tuning, running it by hand or on GitHub | [align/README.md](../align/README.md) |

## The path of one song

```
tab   Songsterr -> lib/songsterr, in the browser (JSON to .gp), or an uploaded file
sound YouTube   -> services/yt-dlp-worker (on Fly, deployed by hand) -> lib/youtube,
                   or an uploaded file
align alignmentQueue.ts -> /api/align (dev), or GitHub Actions align-song.yml (live site)
        gp-to-midi.mjs   tab -> score.mid + bars.json. A MIDI channel per instrument,
                         and every bass a fretless one, because that starts on time
        align.py         renders the tab, finds a rough path (first pass)
        refine.py        re-decides every beat near that path (second pass)
map   points (tab time, recording time) -> songs.sync_map -> buildPlaybackSyncMap
play  <audio> is the clock. alphaTab's cursor follows it through the map.
      playbackAudio.ts swaps an mp3 for a WAV copy first, so jumps land exactly.
      AudioClock gives scoring, metronome and synth the same position to the millisecond.
```

No map: the player uses the tab's written tempo from 0:00, which is seconds out. It says
why, and links a song the aligner refused to `/sync-debug/<id>`, for lining it up by hand:
the tab then runs straight from one place set there to the next. Two places are enough to
play on. "Run the aligner again" on that page starts from them, on the live site too.

## How good it is

Three real songs, against bass notes timed without the aligner:

| | MIRROR | あの夢をなぞって | KICK BACK |
| --- | --- | --- | --- |
| Map at beats: median, 90% within (ms) | 1.3, 3.9 | 5.5, 12 | 4.9, 30 |
| At bass notes: median, 90% within (ms) | 11.6, 54 | 15.5, 34 | 13.4, 45 |

Targets at bass notes: median 10, 90% within 25. alphaTab follows the map within 0.5 ms,
and the cursor is drawn 11-15 ms behind the sound. The coach calls 25 ms tight, 60 loose.

## Known faults

| Fault | Plan |
| --- | --- |
| Good recordings refused: an intro, a missing start or end | 3.1 |
| Songs imported from Songsterr before 2026-12-26 lack repeats, and notes after a grace note come late, until their tab is fetched again. The player offers that where it sees the damage (`lib/songsterr/origin.ts`) | 1.1 |
| Recording in another key: refused or misplaced | 3.3 |
| Swing the tab doesn't show: the tab is early between beats | 3.4 |
| Refused songs are never retried after an aligner update | 3.7 |
| "May be a beat off" and unreliable bars shown on good songs | 4.1 |
| A song's very first play: synth and clicks up to 0.1 s early for a third of a second, until the start delay is measured | not planned |

Not checked: Safari, Firefox, Bluetooth, live recordings, tabs with repeats. Also whether
Songsterr lets another site's pages search it. If not, the import dialog offers a bookmark.

## Don't break these

- **Songs never go in the repo.** It is public. They stay in `align/fixtures/`
  (gitignored). Only numbers are committed.
- **Raise `ALIGNER_VERSION`** (`align.py` and `alignerVersion.ts`) with any change to what
  the aligner puts out, once per release. Every song is lined up again when it goes up.
- **Load recordings for playback through `toPlaybackAudio`.** An mp3 played as it is lands
  up to 1.1 s from where the browser says after a jump. Its WAV copy lands within 1 ms.
- **Ask Songsterr from the browser** (`lib/songsterr/client.ts`). Since November 2026 it
  turns servers away. Our routes are a second try, and get through on a dev machine.
- **yt-dlp needs Node** (`--js-runtimes`) and a version from the last few weeks, or
  YouTube refuses it. Cookies and proxies only help once it has both.
- **Take the position from an `AudioClock`, and leave `settle` on.** `currentTime` read as
  playback starts runs 25-88 ms ahead of the sound, and stays there.
- **Sync points go through `compensateFlatSyncPoints`.** alphaTab cuts each gap to whole
  milliseconds, which adds up to half a second over a song.
- **The second pass searches near the first.** Searching the whole recording jumped one
  song 8 s to the wrong place.
- **A run that was cut off is not a refusal** (`dtwReason`: `interrupted` or `mismatch`).
  The first is tried again on the next open. The second would only end the same way.
- **A wrong map is worse than none.** Never loosen what is refused without running
  `stress.py`, which also tries wrong songs.

## Dead ends

- Share of "ambiguous" beats as a sign of a bad map: right maps reach 0.82, wrong songs
  start at 0.80.
- Marking single bars by how badly they match: 12% of the marks were right.
- Moving the map by whole beats and comparing: finds a shifted map, not a wrong song.
- Tuning by the distance to the nearest attack (`evaluate.py`): a map a whole beat out
  still scores well. Snapping points to attacks (`--snap`) brought nothing.

## Check your work

```bash
npx vitest run features/player features/library lib/songsterr lib/youtube services
python align/bench.py align/fixtures/*    # how far each beat is from where it sounds
python align/stress.py align/fixtures/*   # damaged and wrong recordings: refused? misplaced?
```

The Python ones need songs with a `truth.json`, which only exist where someone put them
(values in [sync-audit-4.md](sync-audit-4.md#how-it-was-measured)). For playback, measure
the sound that comes out of a real browser: unit tests can't hear a jump land in the
wrong place. Say so if you didn't.

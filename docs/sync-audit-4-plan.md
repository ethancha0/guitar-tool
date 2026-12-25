# Sync audit 4: plan

_Status: plan only, written 2026-12-25. Nothing here has been fixed. Results go in
`sync-audit-4.md`._

**Question:** when the player hears a bass note in the recording, how far away is
that note on the tab, and what would bring it closer?

Audits [1](sync-audit.md), [2](sync-audit-2.md) and [3](sync-audit-3.md) covered the
architecture, the end of the song, and drift inside alphaTab. This one covers what
they left: aligner version 3, which shipped after audit 3 and has no audit; the bass
itself, not the whole band; songs that don't hold a steady tempo; and what the user
sees while a song is being aligned or when it fails.

## What we know before starting

| | Status |
| --- | --- |
| Version 3 scored a 2-8 ms median per song, with no beat more than half a sixteenth out | Claimed in `refine.py`, on nine songs. Not re-checked |
| Those nine songs were also used to tune it | So there is no score on a song it hasn't seen |
| `bench.py` takes the truth to be a straight line (one offset, one tempo) | It can't score a live take, or a song whose tempo moves |
| Without a `truth.json`, `bench.py` estimates the line using the aligner's own features | Partly circular: a bias in the features hides in the truth |
| Playback follows the map after the audit 3 fix: 7.0 ms median, against 7.3 for the map | Measured on one song, on an older aligner |
| The last beat was about 148 ms out, and bar 1 about half a second early | Measured in audit 3. Unknown on version 3 |

## Suspects

Each one gets confirmed or cleared with a number. "Reproduced" means it was run
while writing this plan; "read" means seen in the code only.

| # | Suspect | Evidence | Who it would affect |
| --- | --- | --- | --- |
| S1 | Beats are misplaced in a bar whose tempo changes partway through. The new tempo is applied from the start of the bar. 120 to 60 BPM on beat 3 gives beats at 0, 0.5, **2, 3** s; correct is 0, 0.5, **1, 2** | Reproduced (`gp-to-midi.mjs`; same code in `scoreTimeline.ts`) | Aligner, cursor and metronome, in those bars only. The next bar is right again |
| S2 | A correct map of a song with a real tempo swing is refused or marked low-confidence, because `unreliable()` and the status check measure distance from a straight line (limits 900 and 250 ms) | Read | Live and older recordings |
| S3 | The same straight-line test fills `suspectRegions` (over 120 ms), which Play Along uses to mark bars as unreliable | Read (`report.ts`) | Feedback on good bars |
| S4 | `refine.py` uses one tempo for its 8-beat window and one straight line for its search | Read | Tabs with a tempo change, half-time sections |
| S5 | The map follows the loudest attacks in the band, so a bass that sits behind the drums reads as late | Read: no feature is specific to bass | Every timing verdict |
| S6 | A constant offset between ffmpeg's decode (aligner) and the browser's `currentTime`, from AAC/MP3 padding | Untested. YouTube imports are m4a | Every note in the song, equally |
| S7 | The practice view's clock runs about 50 ms ahead: `PracticeStage.tsx` creates `AudioClock` without `settle` | Read. The size is from the note in `audioClock.ts` | Practice view scoring |
| S8 | The synth plays about 50 ms ahead of the recording | Already open, item 2.1b in `play-along-plan.md` | Synth over recording |
| S9 | A slow run is reported as a failure. The app waits 10 min; the only version 3 run on GitHub took 10 min 48 s, of which aligning was 43 s and installing fluidsynth 9 min 18 s | Actions log, 2026-12-11 | Anyone importing on a slow day |
| S10 | Some songs still play on old maps. There has been one GitHub run since version 3, for one song | Actions log. Local runs don't show there | Songs imported before 2026-12-11 |

## How it will be measured

**Truth that doesn't come from the aligner.** For each real song, take the notated
bass notes, look for each one in the low end of the recording by pitch and attack,
and keep the clear matches. Matching a run of pitches catches a map that is a whole
beat out, which "nearest onset" (`evaluate.py`) can't. A person checks about 20 marks
per song by ear on `/sync-debug` before any score counts.

**Two sets of songs.**

1. _Made-up recordings._ Render a tab with a different soundfont, then bend it by a
   known amount: tempo drift, a tempo change, an added or cut bar, a late bass, noise.
   The truth is exact. These find breakage; they flatter accuracy, so they are never
   quoted as the real score.
2. _Real songs._ At least eight, five of them never used for tuning: two steady studio
   tracks, two with drifting tempo (live or pre-click), one with a tempo change in the
   tab, one with repeats, one busy slap line, one sparse line. Plus two that should
   fail: a wrong song, and a recording with a different arrangement.

The repository is public, so songs stay in the gitignored `align/fixtures/`. Only
numbers are committed.

**Scores, per song, at bass notes.**

| Score | Target | Why |
| --- | --- | --- |
| Constant offset | within 10 ms | Shifts every verdict the same way |
| Median distance | 10 ms or less | |
| 90th percentile | 25 ms or less | The coach calls 25 ms tight (`TIGHT_MS`) |
| Notes over 60 ms out | under 1% | Past `LOOSE_MS`, sync alone fails a perfect player |
| Longest stretch a beat or more out | none | The tab shows the wrong notes |
| Wrong song or arrangement | refused or flagged, every time | |
| Good song refused or flagged | none | |

## Steps

1. **Baseline.** Set up the aligner here, build the made-up set, run version 3 as it
   ships. _Output: score table, S1, S2, S3 and S4 settled._
2. **Real songs.** Build and check the truth, then score three ways: the plain offset
   (what plays with no map), DTW alone, and version 3. _Output: the answer to "how well
   does it do it", S5 settled._
3. **Playback.** Run the maps through `probe-playback.mjs`, then a real browser:
   decode offset by format, cursor position after play, seek, loop and at 70% speed,
   first bar, last beat. _Output: S6, S7 and S8 settled, and an error budget: map +
   transfer + clock._
4. **Around the aligner.** Time from import to synced, what fails, what the user sees,
   which maps are old, and how long a manual anchor takes to fix one bad section.
   _Output: S9 and S10 settled._
5. **Try improvements, one at a time,** against the same scores: a low-frequency
   feature for the bass, tempo taken from the score for each section, a confidence
   check based on the audio match, an aligner image with fluidsynth already installed.
   Tune on the old songs and judge on the new ones. An idea that doesn't move the
   score is recorded and dropped.
6. **Report.** Score per song, confirmed suspects ranked by how many notes they put
   out, and fixes in order with the measured gain of each.

Steps 1-4 change no app code. Step 5 stays in experiments until the report is agreed.

## Needed before step 2

- The recordings and tabs. None are in the repository, by design.
- A person to spot-check the truth marks by ear.

Step 1, and most of step 3, can run without them.

## Left out

Hearing the player's own bass (`play-along-plan.md`, `note-model.md`), mic and
headphone delay, and replacing SyncToolbox. The last is reopened only if step 2 shows
the aligner itself is what misses the targets.

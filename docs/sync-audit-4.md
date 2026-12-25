# Sync audit 4: how close the tab is to the bass you hear

> **This is how the app was before the fixes.** The rest of the file stays as it was written.
> What it found is fixed since, except for what [sync.md](sync.md#known-faults) still lists.
> How each fix turned out is in the [fix plan](sync-fix-plan.md#progress), and how the system
> works now in [sync-system.md](sync-system.md).
>
> **What it missed:** it compared playback with the position the browser reports, not with
> what comes out of the speaker. So it didn't see that clicks, synth, takes and the count-in
> came 36-64 ms late, that Chromium plays a slowed song further on than it says, or that a
> slowed song was counted in off the beat. [The lab](../scripts/sync-lab/README.md) measures
> the sound itself now.

_Run 2026-12-25, following [the plan](sync-audit-4-plan.md). Nothing below is fixed
yet and no app code changed. What to do about it is in the
[fix plan](sync-fix-plan.md). One test tool was added, `align/stress.py`. The last
section covers [YouTube search and the Songsterr downloader](#youtube-search-and-the-songsterr-downloader)._

## The answer

**When a song aligns, the sync is good.** On three real songs the map puts a beat
1-5 ms (median) from where it sounds, and no passage was a beat or more out. alphaTab
follows the map to within 0.5 ms, and the cursor is drawn 11-15 ms behind the sound.

**Three things around the aligner do most of the damage:**

1. **Jumping around in a variable-bitrate mp3 breaks the sync.** After a jump or a
   loop, the browser plays a different spot from the one it reports: 0.3 s away
   typically, 1.1 s at worst. Two of the three test songs are such files. Playing from
   the start is right, and so are m4a files (which YouTube imports are) and
   constant-bitrate mp3s.
2. **Good recordings get refused.** Leave out the last 12 s or the first 8 s, or put
   20 s of other music in front, and the aligner refused all three songs every time.
   The player then falls back on the tab's written tempo, which is 0.3 to 3.4 s out on
   these songs, plus the length of any intro. The aligner has a second pass that gets
   every one of these right, but an early check stops it from running.
3. **Songsterr imports come out with the wrong timing.** The app's converter drops
   repeats, so a section marked to play twice plays once. Notes that follow a grace
   note come up to 0.5 s late. The three test tabs came from a newer converter and
   have neither, so the scores below don't show this.

All three can be fixed. Each fix below was tried and measured.

## Scores

At the bass notes, with the aligner as shipped (version 3). Milliseconds; **bold**
misses the target.

| | Target | MIRROR | あの夢をなぞって | KICK BACK |
| --- | --- | --- | --- | --- |
| Constant offset (minus: the tab is early) | within 10 | -8.7 | **-15.3** | -5.1 |
| Median distance | 10 or less | **11.6** | **15.5** | **10.2** |
| 90% of notes are within | 25 | **53.8** | **33.8** | **47.5** |
| Notes over 60 ms out | under 1% | **5.8%** | 0.5% | **6.5%** |
| Longest stretch a beat or more out | none | none | none | none |
| What the app tells the user | nothing | nothing | **"may be a beat off"** | **"may be a beat off"** |
| _The map alone, at beats:_ median, 90% within | | 1.3, 3.9 | 4.8, 11.1 | 3.6, 77.9 |

For scale, the coach calls 25 ms tight and 60 ms loose. The first pass alone is
14-54 ms out at beats (median). With no map at all, the songs are 1.3 s, 0.3 s and
3.4 s out.

`refine.py` claims "no beat more than half a sixteenth out". That holds for the first
two songs and not for KICK BACK, where 13.6% of beats are (cause 5 below).

## Causes and fixes, in the order to do them

### 1. Jumps in variable-bitrate mp3s

- **Measured in Chromium 159.** 32 jumps in the two variable-bitrate songs: 25 landed
  more than 60 ms from the reported position, from 0.51 s behind to 1.08 s ahead. The
  same jump always gives the same error, so a loop is wrong by the same amount every
  time round. In the real player, 8 of 10 jumps and loops were more than 60 ms out.
- **Fine:** the same files played from the start (0.7 ms), m4a after any jump
  (0.7 ms), webm (3.4 ms), constant-bitrate mp3 (up to 26 ms).
- **Worse:** a variable-bitrate mp3 with no header. The browser reads 395 s for a
  240 s song, and jumps land seconds away.
- **Why:** probably because the browser finds its place from a coarse table in the
  file's header. Not checked in Chromium's source.
- **Fix tried:** decode the mp3 once and play a WAV copy. Every jump is then within
  1 ms. It takes 0.5 s and 34 MB of memory for KICK BACK, and it also repairs songs
  that are already imported. Converting to m4a on import would work for new ones.
- **Also tried:** the same mp3 data put in an m4a file without re-encoding, 3 MB. All
  18 jumps land within 1 ms, but playing from 0:00 starts 24 ms out.
- **Where:** the recording is loaded at `AlphaTabPlayer.tsx:927`,
  `PracticeStage.tsx:194` and `features/coach/data/backing.ts:75`.

### 2. Good recordings refused

- **The check:** `align.py:897` measures how far the first pass strays from a straight
  line and stops if that is over 900 ms. An intro, a missing end or an added section
  bends the line, however good the match is. KICK BACK's clean recording scores 853,
  so it only just passes.

| Recording | Shipped | With the second pass always run |
| --- | --- | --- |
| Last 12 s missing | refused, 3 of 3 | right, 3 of 3 |
| First 8 s missing | refused, 3 of 3 | right, 3 of 3 |
| 20 s of other music in front | refused, 3 of 3 | right, 3 of 3 |
| 20 s of other music at the end | refused, 1 of 5 | right, 5 of 5 |
| Made-up recordings: long intro, 4 bars added, 8 bars cut, gradual 6% tempo change | refused, 7 of 8 | right, 8 of 8 |

- "Right" means as accurate as on the full recording. On the made-up ones, up to 7.5%
  of beats are more than 60 ms out, next to the edit.
- **This is new.** The check moved in front of the second pass in 26c62a6
  (2026-12-11). Before that, the intro and missing-start cases would probably have
  passed. It was moved for a good reason: on BRB, the second pass turned a wrong path
  into a wrong map that looked right.
- **Fix tried:** always run the second pass, then ask how well the recording matches
  the tab along the finished map. `refine.py` already reports that number
  (`refineEvidenceMedian`), but nothing reads it. Across 64 maps, the 45 right ones
  score 0.117 or more and the 19 wrong ones 0.068 or less. So a limit of 0.09 separates
  them all, where the shipped check refuses good songs and let 2 of 13 wrong songs
  through with a warning.
- **Before shipping it:** the maps come from only four tabs, and BRB itself has not been
  tested, because the files weren't here. Speed alone isn't what broke it: all three
  songs still align at 1.4% fast.
- **To check a fix:** `python align/stress.py align/fixtures/*` damages each song in
  these ways and runs the real `align.py`. Today it refuses 11 of 18 good recordings,
  publishes 2 more with the tab in the wrong place (cause 7), and refuses all 3 wrong
  songs.

### 3. Songsterr imports: lost repeats, late notes

- **Repeats.** `lib/songsterr/gp7.ts:293` reads a field called `repeatCount`. Songsterr
  calls it `repeat`, so no repeat is ever read. First and second endings are lost too
  (a list is sent, a number is expected). With 8 bars marked to play twice, the
  imported tab came out 16 s short. The recording then has bars the tab doesn't, which
  is the "4 bars added" case above: refused.
- **Grace notes.** They are counted as normal notes, so everything after one in the
  same bar is late: 88-469 ms on the guitar parts of the sample song in the repo. Its
  bars with grace notes are exactly full without them, so they must not take up time.
- **Fix tried:** the converter was copied from
  [songsterr-downloader](https://github.com/Metaphysics0/songsterr-downloader) on
  2026-08-31, and that project fixed all of this on 2026-09-19 (its commit 097ee38,
  with tests). The same change in our copy gives the right number of bars and puts the
  notes back.
- Tabs already imported through the app keep the fault until they are imported again.

### 4. The practice view hears you late

- **Measured:** its clock runs 81-88 ms ahead of the sound. A note played exactly in
  time is judged that much late, which is outside "perfect" (65 ms).
- **Fix tried:** `new AudioClock(audio, { context: ctx, settle: true })` at
  `PracticeStage.tsx:353`, as every other view already does. Within 1 ms.
- The reference synth has the same fault: it sounds 25-88 ms before the recording
  (6 starts in the real player). Known as item 2.1b in
  [play-along-plan.md](play-along-plan.md).
- Measured without a sound card. The note in `audioClock.ts` puts the lead near 50 ms.

### 5. The aligner listens for the wrong instruments

- alphaTab gives every track two MIDI channels, whatever the file says. MIDI has 16, so
  in a tab with more than about 8 tracks the numbers wrap and tracks share an
  instrument. KICK BACK has 15 tracks and 13 of them share. Its bass part is played to
  the aligner by a reverse cymbal.
- As a result the map runs up to 138 ms early in bars 1-3 and 90-113.
- **Fix tried:** one channel per track. Beats over 60 ms out: 12.8% to 1.7%. 90% of
  beats within: 78 to 30 ms. The other two songs have no clash and should be left as
  they are: renumbering made あの夢をなぞって slightly worse (11 to 17 ms).
- **Where:** `gp-to-midi.mjs`, only when two different instruments share a channel.

### 6. Swing the tab doesn't show

- MIRROR's sixteenths are written straight and played 45-55 ms late. The map has one
  point per beat, so about 41% of its bass notes come early on the tab.
- **Fix tried:** measure that delay from the recording and add points inside the beat,
  only when it is steady through the song. MIRROR then meets every target (table
  below). Nothing was added to the other two songs or to five made-up recordings
  without swing. On a made-up one with 44 ms of swing it found 51-53 ms.
- A song with few sixteenths is left alone, so its swing is missed. The method was
  tuned and tested on one swung song and needs more.

### 7. Recordings in another key

- With the recording moved by one or two semitones, 2 of 5 were refused. The other 3
  were published with only a warning, and the tab was 0.2-3.8 s out.
- **Fix tried:** ask SyncToolbox for the best shift first
  (`compute_optimal_chroma_shift`). It was right 8 times out of 8, including the three
  songs already in key. The five maps came out 5-14 ms from the beat (median).

### 8. Warnings that aren't true

- "Timing may be a beat off in places" shows on two of the three songs. Neither is a
  beat out anywhere. The same words show when the real reason is a tempo change.
- Play Along marked 124 bars with bass notes as unreliable on those two songs. In 121
  of them every beat is within 25 ms.
- Correct maps of songs whose tempo really moves get the same warning: 6 of 13 made-up
  recordings with a live feel, a pause or a drifting tempo. A seventh was refused.
- A refused song offers "Try again", which runs the same files to the same answer. The
  page for fixing it by hand isn't linked there.
- **Fix:** use the match from fix 2 for the message, and stop marking bars on a song
  that matches well. Marking bars by their own match was tried and doesn't work (see
  Tried and dropped).

### 9. Slow runs reported as failures

- GitHub has run version 3 twice. One run took 2 min 34 s, which is normal. The other
  took 10 min 48 s, 9 min 18 s of it installing fluidsynth. The app gives up at 10 min
  and says it failed, though it picks the map up the next time the song is opened.
- **Fix:** cache fluidsynth or use a ready-made image. Not measured.

### 10. Small ones

- The tab's last bars get squeezed in when the recording ends first (KICK BACK, bars
  166-170 in 0.13 s).
- A dropped connection is saved as a failed alignment, which is never retried on open.
  It happened once here, with three songs aligning together.
- A refused song isn't retried after an aligner update either (`alignmentQueue.ts:389`),
  so a better aligner never reaches it.
- "Re-run DTW" on the sync-debug page saves its map without a version number
  (`SyncAnchorEditor.tsx:110`), so the app takes it for an old one and redoes it.
- Beats are misplaced inside a bar whose tempo changes partway (S1 in the plan).
- 26c62a6 changed the aligner without raising `ALIGNER_VERSION`, so songs aligned
  between the two aren't redone.

### What fixes 5 and 6 do for the scores

| At bass notes | MIRROR (6) | KICK BACK (5) | あの夢をなぞって |
| --- | --- | --- | --- |
| Median distance | 11.6 to **7.3** | 10.2 to 13.2 | 15.5, no change |
| 90% within | 53.8 to **24.8** | 47.5 to **44.6** | 33.8, no change |
| Over 60 ms | 5.8% to **0.2%** | 6.5% to **4.4%** | 0.5%, no change |

The other two songs still miss at the bass notes, though their maps are close at the
beats. Part of that is how the bass was played: it sits 12-13 ms behind the beat on
あの夢をなぞって. Part may be errors in my note marks, which nobody has checked by ear.

## The plan's suspects

| | Result |
| --- | --- |
| S1 tempo change inside a bar | Real, reproduced. None of the tabs here has one |
| S2 real tempo swings refused or flagged | Real. See 2 and 8 |
| S3 good bars marked unreliable | Real. 121 of 124 |
| S4 one tempo for the whole tab | Cleared. A tab with 16 tempo marks aligned at 3.9 ms median |
| S5 a late bass reads as late | Small: 2-6 ms on two songs, 12-13 ms on the third |
| S6 ffmpeg and the browser start at different points | Cleared, 0.7-3.4 ms. Seeking is the real problem (1) |
| S7 practice view clock | Real, 81-88 ms |
| S8 synth ahead of the recording | Real, 25-88 ms |
| S9 slow run shown as failed | Real |
| S10 songs still on old maps | Each is redone once when opened. If that run fails, not again until the next version |

## Tried and dropped

- **Searching the whole recording** in the second pass: no better anywhere, and on one
  song it jumped 8 s to the wrong place. Keep the search near the first pass.
- **The share of "ambiguous" beats** as a sign of a bad map: right maps go up to 0.82
  and wrong songs start at 0.80.
- **How far the match drops when the map is moved by whole beats:** it catches a map
  that is some beats out, but doesn't tell wrong songs from right ones.
- **Marking the bars that match badly:** only 12% of the beats it marked were really
  out. On KICK BACK it found 4 of 84, because the misplaced beats there match _better_
  than the rest.

## How it was measured

- **Truth:** a straight line per song (offset and tempo), found from the recording
  without the aligner, then checked by pitch. The written bass notes match what is
  heard at 78-96% of notes on the line, and at far fewer when it is moved by a beat.
  Each bass note's own time is the strongest attack within about 60 ms of the line.
- **To score a map again** with `bench.py`, put these in `align/fixtures/<song>/truth.json`:

| Song | offsetSec | tempoPpm |
| --- | --- | --- |
| MIRROR | 1.286 | 0 |
| KICK BACK | 0.324 | 4902 |
| あの夢をなぞって | 0.0937 | 0 |

- **Made-up recordings:** 30, rendered from five tabs with other instruments and a
  known change. They find breakage; their accuracy is not quoted as the real score.
- **Playback:** the real app in headless Chromium, comparing the sound that came out
  with the recording.

**Not checked:**

- The note marks, by ear.
- Safari and Firefox, and any real sound card.
- More than three real songs. None is live, slapped, or has repeats or tempo changes
  in the tab.

## YouTube search and the Songsterr downloader

**Songsterr is very likely blocking the live site, since November.** The app's
Songsterr code was copied from
[songsterr-downloader](https://github.com/Metaphysics0/songsterr-downloader) on
2026-08-31. That project runs on Vercel too. On 2026-11-11 it recorded that Songsterr
now answers its server with a 429 "Quick check" page (its commits b29ccbf and d683dd0),
although it was already sending browser-like headers. It has since moved every
Songsterr request into the visitor's own browser. This app still asks from the server.

Not proven: that project read the song's web page, and this app asks Songsterr's JSON
API. If the import dialog says "Songsterr returned 429" or 403, that settles it.

**YouTube has several faults that can stop it.** Which one is at work isn't known. A
blocked Songsterr can also make both look broken, because the dialog starts the YouTube
search from the Songsterr result. The YouTube box still works on its own.

Neither site could be reached from where this ran. The rest comes from the code, that
project's history, yt-dlp's own source, and tests that don't need the network.

### What the message on screen means

| Message | What it means |
| --- | --- |
| "Songsterr returned 429" (or 403) | The block above |
| "Songsterr returned invalid JSON" | Probably the same block: a bot-check page in place of data |
| "No Songsterr results found", "no downloadable revision" | If every song says this, Songsterr changed its format |
| "YouTube import is not configured on this deployment" | `YOUTUBE_WORKER_URL` isn't set on Vercel |
| "Could not reach the YouTube worker", "did not respond within…" | The worker is down, or its address is wrong |
| "rejected this app's token" | The two tokens differ |
| "YouTube refused this server's IP address" | A real block **or** an outdated yt-dlp. The app can't tell them apart |
| "yt-dlp could not search YouTube" | Something else in yt-dlp. On a dev machine, often YouTube fault 4 below |
| "Sign in to import songs." | Both have needed an account since 2026-12-11. The coach uses the same check |
| "Unexpected token … is not valid JSON" | Our own server crashed or timed out before answering |

### Songsterr: faults found

1. The block, above.
2. Repeats, endings and grace notes are converted wrong (cause 3 above).
3. If a track fails to download, only the server's log says so. That can be the bass.
4. A link to a particular revision downloads the latest one instead.
5. The download path (`http.ts`, `revision.ts`, `gp7.ts`) has no tests. The 34 unit
   tests around it pass, but none touches the network.

### YouTube: faults found

1. **yt-dlp has no JavaScript runtime.** It needs one for YouTube, and by default only
   looks for Deno. The worker's image has Node, which would do, but nothing passes
   `--js-runtimes node`, and `--no-warnings` hides yt-dlp's complaint. Checked by
   running 2026.12.12 offline: it is left with one YouTube client out of its usual two.
2. **Cookies, the README's "usual fix", then make it worse.** Signed in, yt-dlp picks
   two other clients, and both need the runtime (same offline check).
3. **yt-dlp is frozen when the worker's image is built.** The worker's code last
   changed on 2026-08-31. If it was last deployed then, it is five releases behind,
   and those include YouTube fixes. `fly deploy --no-cache` updates it.
4. **On a dev machine, one unavailable video fails the whole search.** yt-dlp returns
   the other seven results with exit code 1, and `search.ts` throws them away.
   Reproduced offline. The worker isn't affected, because it passes `--flat-playlist`.
5. On a dev machine, the yt-dlp that came with `npm install` is never updated, and it
   is used ahead of Homebrew's.
6. Every 403 is reported as an IP block, which points to cookies and proxies when the
   cause may be 1 or 3.
7. _Unverified:_ Vercel limits a function's reply to
   [4.5 MB unless it is streamed](https://vercel.com/docs/errors/FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE).
   An m4a passes that at about 4 min 40 s. Whether this route counts as streamed isn't
   known; try a six-minute song.

### To settle it

- Note the exact error for one Songsterr search, one YouTube search and one YouTube
  download.
- Open the worker's `/health` page. It shows its yt-dlp version and whether cookies
  and a proxy are set.

### Fixes, in order

Songsterr:

1. Bring the converter up to date with the project it came from, tests included. Its
   licence allows it as long as the notice stays.
2. Make the requests from the user's browser. That project's notes say Songsterr's
   file server allows this for the tab itself. For search and lookup it isn't known.
   This line, run in the browser console with the app open, tells:

   ```js
   fetch("https://www.songsterr.com/api/songs?pattern=muse&size=1").then((r) => r.json()).then(console.log, console.error)
   ```

   If it prints a song, the search box can stay as it is. If it prints an error, do
   what that project does: a bookmark button, clicked on the Songsterr page, hands the
   tab to the app.
3. Tell the user when a track is missing. Keep the revision from the link.

Until then, songsterr-downloader.com makes a `.gp` file that can be uploaded. The three
test tabs were made with it.

YouTube:

1. Pass `--js-runtimes node` in the worker and the app, then redeploy the worker.
2. Local search: add `--flat-playlist`, and keep results when the exit code is 1.
3. Separate "outdated" from "blocked" in the errors, and move cookies below the
   runtime in the worker's README.

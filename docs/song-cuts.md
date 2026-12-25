# Song cuts

Cut a song to a shorter arrangement ("intro, verse, chorus, last chorus"), with the
recording and the tab both following it. The page is `/cuts/<song>`, the code is in
`features/cuts/`.

A cut is a recipe: an ordered list of sections. The recording and the tab file are never
changed, and no new audio is stored.

## What the app gives it (checked 2026-12-25)

| Question | Answer | Where |
| --- | --- | --- |
| Is the audio a file or an embedded player? | A file. YouTube is only a way to download one, so an `AudioBuffer` is there for the asking (`decodeAudio`) | `audioStore.ts` (IndexedDB), `waveform.ts`, `playbackAudio.ts`, `lib/youtube/` |
| How are tabs kept and drawn? | The Guitar Pro bytes, base64 in `song.tabData`, drawn by alphaTab 1.8.4. A Songsterr tab is converted to a `.gp` first | `tabFile.ts`, `lib/songsterr/gp7.ts`, `AlphaTabPlayer.tsx` |
| How does the tab follow the recording? | A `SyncMap`: a point per beat, tab time to recording time. Without a solved map, the tab's own tempo from a start offset | `syncMap.ts`, `buildSyncMap.ts`, [sync.md](sync.md) |
| What survives an import? | See below | `gp7.ts`, `scoreTimeline.ts` |
| Is note detection good enough for a score per section? | **Not shown to be, yet** (below) | `pluckDetector.ts`, [ai-coach.md](ai-coach.md#the-ears-how-good-they-are) |

**Kept on import:** section markers, repeats, alternate endings, tempo changes, time
signatures and every track. An uploaded file is kept as it is, so it has all it came with.
**Not there:** a Songsterr tab has no key signature, because Songsterr doesn't send one. So
nothing here reads the key from the file: it is worked out from the notes. Songs fetched from
Songsterr before 2026-12-26 lack their repeats until the player's "fetch it again" is used.

**Note detection.** On a real bass, one take: 52 of 52 clean notes named right, played one at a
time. On sampled basses 83 of 100 exactly right, 7 more an octave off. But notes that overlap are
right 38% of the time, one of two slap basses is wrong 14% of the time, soft connected notes
0.15 s apart are half to three quarters heard, and Play Along has never been checked against a
real bass playing a real song. A per-section percentage would blame the player for the
detector's misses. What it needs first: about two minutes of raw bass over one song, with the
notes that were really played marked, scoring at 95% or better on both "found" and "right".

## How it works

`Song`'s recording and tab → **grid** (`songGrid.ts`: every played bar, with its time in the
recording) → **sections** (bar ranges on the grid) → **cut** (sections in order) → **timeline**
(`cutTimeline.ts`) → the sound (`cutTransport.ts`), the tab (`cutTab.ts`) and the cursor.

- **Bars are played bars.** Repeats and endings are written out, so bar 13 can be the second
  time through written bar 5. `startBar` counts from 0 and `endBar` is the bar after the last.
- **One module converts time**: `cutToSong`, `songToCut`, `cutBarAt`, `cutSyncPoints` in
  `cutTimeline.ts`. It reads each bar's place in the recording off the sync map, so nothing
  assumes a tempo. Two parts the song itself plays in a row are one piece of sound, no join.
- **A join has two dials.** *Switch* (`nudgeMs`) moves the moment one part hands over to the
  next, with the beat left alone. *Next part* (`timingMs`) brings the next part in early or late.
- **Sound.** Every piece is a source node scheduled on the `AudioContext` clock, faded by gain
  curves. `cutMix.ts` says how loud each piece is, and both live playback and export read it.
- **Speed.** Off 100% the pieces play slower, pitch and all, and one stretcher puts the pitch
  back. It answers 0.12 s late, so runs through it start that much earlier.
- **Tab.** A Guitar Pro file is made of the cut's bars, and a second alphaTab draws it. That
  alphaTab follows the transport and can't drive it (`CutScore.tsx`).
- **Saving.** `cutsStore.ts`: on the device always, and in `song_sections` and `song_cuts` for a
  song in the account. If the tables aren't there it stays on the device and says so.

## Suggestions and join scores

All fixed rules, no model.

- **Suggestions** (`suggestCuts.ts`) try every cut of up to three runs of sections, in the song's
  order, and score them: near the length, a verse played through to its chorus, a start and an
  end that sound like one, few joins and none rough. The three best that differ are shown.
- **Which part is the chorus** comes from its name (`sectionKinds.ts`). Without one, the loudest
  part that comes back stands in, and the panel says so.
- **Join scores** (`joinScore.ts`) compare the bars each side of the join: *key* and *harmony* from
  every track's notes in the tab, *tempo* from the sync map, *loudness* from the recording. Each is
  good, fair, rough or unknown. They can't hear a word cut in half.
- **Auto-nudge** (`autoNudge.ts`) looks in the recording for a quiet place, or one just before a
  hit, up to 0.35 s before the bar line. It also lines up the two downbeats when both are clear.
  Tested on made-up sounds only, never by ear on a song.

## Practice loop

`practiceLoop.ts` says how fast each pass is and where its count-in clicks go;
`CutTransport.playRange` schedules a pass before the one playing ends, so the loop has no gap of its
own. A loop sets its own speed, and the old one comes back when it stops. The count-in is in the
time of the bar that follows, not the one the song has before it.

There is no accuracy per section, on purpose: see note detection above.

## Measured

In Chromium, on made-up sounds: live playback is the same as the rendered cut to
within 0.0004 of full scale, for every ending. At 50% and 75% notes land within 2 ms and the
pitch within 1 Hz of 110. The cursor is within 20 ms of the sound. Not tried: Safari, a real phone.

**Why `signalsmith-stretch`**: MIT, 110 kB, no dependencies, takes a live input. SoundTouch's
ports are LGPL or MPL, Rubber Band is GPL, and Tone.js is a whole framework. The page loads it only
when a speed other than 100% is used, and full-song playback doesn't use it. Its worklet is served from
`public/worklets/`, because the bundler breaks the one it would build itself. A test fails when
the copy is out of date.

## Plan

| Phase | What | Blockers and risks |
| --- | --- | --- |
| 1 (done) | Sections, cuts, playback with crossfades, the cut's own tab | |
| 2 (done) | Suggested cuts, scored joins, auto-nudge, endings | |
| 3 (done) | Loop a join, count-in, speed-up | No accuracy per section, for the reason above |
| 4 | No-bass track from a local script, toggle, export | Stem separation has to run on the Mac |
| 5 | Section detection from a local script, as drafts | The best models are research code; none is made for a Mac |

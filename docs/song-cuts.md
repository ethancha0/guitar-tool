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
  alphaTab follows the transport and can't drive it (`CutScore.tsx`). The file format keeps the
  bars of every track in one list, so ids must be unique across tracks, or their notes mix.
- **Playing a cut** happens in the normal player: `/player/<song>?cut=<cut id>`, from the part menu
  there (`PartMenu.tsx`) or **Open in player** on the cuts page. See the next section.
- **Saving.** `cutsStore.ts`: on the device always, and in `song_sections` and `song_cuts` for a
  song in the account. If the tables aren't there it stays on the device and says so.
  **A new table also needs its line in the `grant` at the end of `supabase/schema.sql`:** since
  2026-10-30 Supabase opens none to the app by itself, and that looks the same.
- **Every save is a merge** (`cutsMerge.ts`): this browser's copy, the account's, and the last one
  they agreed on, section by section and cut by cut. So two tabs or devices keep each other's
  work, and one save runs at a time. Saving the whole document instead lost cuts in three ways:
  after one failed read, when two saves overlapped, and with two tabs. When both sides
  changed the same cut, the copy being saved wins.
- **Sections filled in from the tab aren't sent** until the user edits something, and give way to
  whatever the account has.
- **A new tab moves the sections** (`moveBars.ts`, from `replaceTab.ts`): each one follows its
  written bars. The ones that had to be guessed come back as drafts.
- **A recording can leave out bars in the middle** (`SyncMap.holds`). They stay in the cut's tab
  and pass at once, as in the player. A section with nothing recorded is left out of the cut.

## A cut in the player

The owner wants a cut to have everything a song has there, so there is no second, smaller player.
(There was one for a day: the cuts page with its editor hidden.) `useCutPlayback.ts` renders the
cut to a WAV (`renderCut`), makes its Guitar Pro file, and turns `cutSyncPoints` into a sync map.
`AlphaTabPlayer` gets the three in its `cut` prop and plays them as it would a song. The cut's
sound is made again each time and never stored.

- **`songId` stays the real song's,** so levels, part, practice time and recordings are shared.
- **The cut's sync must never be saved to the song.** `readSync` puts it in place of the stored one.
  Everything that writes a map (offset, auto-align, the aligner, sync diagnostics) is hidden on a cut.
- **Recordings are kept in the whole song's time.** `recordingOnSong` moves each marker from the cut to
  the song and adds one at every join (`songPlaces.ts`), with `jumps: true`. So the library, the
  editor and a saved video work as for any take, also after the cut is changed or deleted. A session
  keeps `places` beside its markers, and `takeOf` does the same.
  In the player they then play over the whole song's recording (`wholeSong` in `useTakePlayer.ts`),
  while Play Along's own takes play over the cut.
- Such a take isn't kept as scored: its notes were timed and numbered by the cut. The review right after
  playing does have them. Its bars are the lowest and highest it touched, so a take over the
  last chorus and then the first verse says "Bars 5–24".
- The coach keeps no history for a cut, since bar numbers differ.
- Another cut, a changed one, or a new sync for the song starts the player over (`key`). A new volume doesn't.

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

## Without the bass

`scripts/mac-audio/no-bass.sh` makes the file on the user's Mac, and **Files** on the cuts page loads
it. It is kept in this browser only (`noBass.ts`, IndexedDB under `<song>:no-bass`), deleted with
the song and moved when the song is saved to an account. **No code may upload it.**

- On loading, `trackOffset.ts` finds how far it is off the recording by matching phases above
  250 Hz at nine places, 3 s each. The file is then kept shifted and just as long as the
  recording. So the player only swaps the `<audio>` source (`useNoBass.ts`), and sync, loops and
  speed carry on. Another song, or a copy that runs at another speed, is turned down.
- A cut plays both recordings at once and switches which one is heard (`selectSound`).
- **Why Demucs 4.1.0** (`htdemucs_ft`): MIT, from its own author, runs on Apple's GPU, and needs
  no build step. `audio-separator` (MIT) pulls in much more. `demucs-mlx` (MIT) is faster on a
  Mac, but is one person's port: worth a try if Demucs is too slow.
- The script takes the bass away from the song itself, not adds up the other parts, so
  what isn't bass stays as it was.

## Export

**Files** also saves the cut: a WAV rendered by the same code that sets the levels in live playback, with or
without the bass, the tab as `.gp` with every track, and the part shown through the print window,
which can save a PDF. Nothing is exported at another speed.

## Finding sections from the sound

`scripts/mac-audio/find-sections.sh` writes a JSON file on the Mac; **Files** loads it.
`detectedSections.ts` puts each end on the nearest bar line and adds the sections as drafts, only
where no section stands already. Loading again replaces the drafts nobody kept, edited or used.
A tab with marks covers the whole song, so there is nothing to add until some are deleted.

Models compared, 2026-12-25. The scores are the SongFormer paper's, on the Harmonix songs; its
authors ran both:

| | [All-In-One](https://github.com/mir-aidj/all-in-one) (chosen) | [SongFormer](https://github.com/ASLP-lab/SongFormer) |
| --- | --- | --- |
| Section starts found within 0.5 s / 3 s | 0.596 / 0.730 | 0.703 / 0.784 |
| Right name for the part | 0.740 | 0.795 |
| License | MIT | Code CC BY 4.0, and it needs MuQ, whose weights are non-commercial |
| On a Mac | `all-in-one-mlx`, one install, made for Apple silicon | Written for NVIDIA; no Mac instructions |

SongFormer is the better model. All-In-One wins because it installs and its license fits. Expect
about one start in four to be more than 3 s off, which is why they are drafts.

## Measured

In Chromium, on made-up sounds: live playback is the same as the rendered cut to
within 0.0004 of full scale, for every ending. At 50% and 75% notes land within 2 ms and the
pitch within 1 Hz of 110. The cursor is within 20 ms of the sound. Not tried: Safari, a real phone.
Exported cuts with and without the bass line up to one sample.
In the player, with a pretend input: a take recorded across a join has the song under it within 0.02 ms of
where the cut had it, on both sides. Loop, count-in, speed, mixer, no-bass, Play Along, a filmed session and
its clip in the editor all work on a cut. Not tried with a real bass.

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
| 4 (done) | No-bass track from a local script, toggle, export | The script has not run on a Mac yet |
| 5 (done) | Section detection from a local script, as drafts | The script has not run on a Mac or a real song yet |

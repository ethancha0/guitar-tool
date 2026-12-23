# Recording studio: plan

Written 2026-12-23. Design: the "Recording studio redesign" canvas
(https://claude.ai/artifact/5BJHY9wNdc5vbjR61JJvZr), boards Main (player), Clip
and Editor. Builds on [recorder-plan.md](recorder-plan.md); read that first.

**Status:** step 1 built on 2026-12-23. Steps 2 to 6 not started.

## What you get

1. Record starts with one press. Setup shows only the first time.
2. Bass is kept at the full quality the browser delivers, and saved as 24-bit.
3. An editor: see the song and bass waves, trim, set volumes, line them up.
4. Save the mix, the bass, separate tracks, or a 1080p video.
5. Always listening: clip any length from the last 5 seconds to 5 minutes.
6. Clips with video.

## Order

| Step | Size | Effort | Needs |
| --- | --- | --- | --- |
| 1. One-press Record | Small | Medium | |
| 2. Sound quality | Medium | Medium | |
| *Real bass check* | *About 10 minutes of playing* | | 2 |
| 3. Editor | Large | Medium | 2 |
| 4. Saving the mix and 1080p video | Large | High | 3 |
| 5. Always listening and Clip (sound) | Large | High | 2; Edit button needs 3 |
| 6. Clips with video | Medium | High | 4, 5 |

Each step works on its own and is its own commit, with its tests and docs.

**Branch:** `feat/recording-studio`, from `feat/practice-feedback-enwnvq`. The
video code is only there, not in `main`. That branch should merge first, or this
one's pull request will show its changes too.

**Before the first commit:** ask the owner for the video of them playing.

## Decisions

- **The raw take is never changed.** Edits are a small set of numbers saved next
  to it, so Reset always works.
- **Samples are 32-bit float in the app** (`Float32Array`), 24-bit in saved WAVs.
  The browser already hands us float; 16-bit is our own rounding. About 11.5 MB a
  minute at 48 kHz, up from 5.8.
- **Always listening keeps 5 minutes.** One constant, `KEEP_SEC`, easy to change.
  About 58 MB for the bass. Off by default, and nothing is saved until Save clip.
- **A normal take still never spans a jump.** Only clips can, and they carry the
  list of jumps with them.
- **Clips are not scored.** They're for keeping a good moment; Play Along scores.
- **Recordings stay on the device,** as now.

## 1. One-press Record (built)

**Cause of the bug.** Record skipped setup only if this input's timing had been
measured. Never measured meant setup every time. (An earlier version of this plan
blamed the device id. That was wrong: with no device picked, Chrome uses the id
"default" both when saving the timing and when looking it up.)

| File | Job |
| --- | --- |
| `recordSetup.ts` | When setup is needed, and whether the open input is one the player set up (pure, tested) |
| `playAlongSettings.ts` | `recordInputs`: names of the inputs that went through setup, newest first |
| `usePlayAlong.ts` | `unknownInput`, `acceptInput`, `rememberInput`. Nothing is recorded while `unknownInput` is set |
| `RecordOptions.tsx` | The menu beside Record, and `RecordNotice`, the short messages in the same place |
| `CameraSection.tsx` | Record video, moved here from the Recordings panel |
| `InputLevel.tsx` | The level meter, shared with the setup dialog |
| `AlphaTabPlayer.tsx`, `Mixer.tsx` | The button and wiring. On a phone the menu opens from the Mixer |

Rules the code depends on:

- **Setup opens by itself once.** A saved timing from before counts as set up.
  Starting from the setup dialog, or picking an input in it, remembers that input.
- **Inputs are told apart by name, not id.** Unplug the interface and Chrome gives
  you the Mac's microphone, still under the id "default".
- **An input that isn't remembered asks first,** before the song starts. "Record
  anyway" lasts until the page is left and isn't saved, so a slip doesn't make the
  microphone a known input.
- **The input opens with the menu** to show its level, but never before setup,
  which is where the browser's permission question belongs.
- **A microphone gets a "Wear headphones" tip** in setup and in the menu
  (`HeadphonesTip.tsx`): it hears the song from the speakers. The app never plays the
  input back. The browser's echo cancelling stays off, since it is made for speech
  and would be expected to thin out or cut the bass (not measured).
- **The camera stays open 1.5 s after a take,** like the input, for its last frames.

Checked in Chrome with its fake microphone and camera, on the `monster` song: first
use, one press after a reload, picking an input and cancelling, Play Along's setup,
a different input (from stopped, mid-song, and cancelled), an input that fails and
then works, a take with video, and the phone layout. **Not checked:** a real
interface being unplugged and plugged back in, and Safari.

**Known gap:** timing is still saved per id, so in Chrome the interface and the
microphone share one timing while neither has been picked by hand.

## 2. Sound quality

- **Float samples.** `TakeAudio.samples` becomes `Float32Array`. Change
  `takeRecorder.ts`, `cleanBassRender.ts`, `useTakePlayer.ts` (`load`),
  `waveform.ts`, `takeAnalysis.ts`, its worker and `analyzeTakeAsync.ts`.
  `features/drills` goes through the same analysis.
- **Old recordings still open.** `fromStored` accepts both kinds and turns 16-bit
  into float on loading.
- **24-bit WAV.** `encodeWav` takes float samples, 16 or 24 bits, and 1 or 2
  channels. `clickWav.ts` and drills stay 16-bit.
- **Input choice.** New channel setting "auto", the new default. The worklet
  reports each input's level; if one has the bass and the other is near silent,
  use that one. Today "both" averages them, which halves the bass (-6 dB). A saved
  "both" becomes "auto" once, since it was only the old default. The choice never
  changes during a take.
- **Too loud.** A peak at or above -0.1 dBFS while the input is live shows "Too
  loud. Turn the gain down on your interface." The take is marked too.

**Tests:** float in gives the same float out; 24-bit header and values; an old
16-bit row loads; auto picks left, right or both, and holds during a take; the
existing sound grades give the same results as before within rounding.

**Done when:** a quiet take (-30 dBFS peak) saved as 24-bit has a noise floor
below the 16-bit one measured in the audit (-101 dBFS), from the app's own
recorder.

**Watch for:** the +6 dB from "auto" changes the level the pluck detector hears.
Its tests must pass, and Play Along needs a check on the real bass.

### Real bass check

Before step 3, the owner records:

- one take of the song they're learning, Clean bass on
- soft and hard notes on each string
- 5 seconds of silence with the bass plugged in

This answers three open questions: does the interface really deliver more than
16 bits through the browser, does "auto" pick the right input, and do Clean bass's
settings need tuning (still open in recorder-plan.md). It also shows whether the
"J-rock" tone switch is worth building.

## 3. Editor

Opens from Edit on a take, full screen, as on the Editor board.

- **New `recordingEdit.ts` (pure):** `RecordingEdit` = trim start and end, song
  and bass volume in dB, song and bass mute, nudge in ms, Clean bass. Saved as
  `Recording.edit`; missing means no edits. Older recordings need no conversion.
- **New `songAudio.ts`:** the song as samples, decoded when the editor opens and
  let go when it closes. A 4-minute stereo song is about 92 MB, so only one is
  held.
- **New `mixRender.ts`:** `mixTake(take, song, edit)` returns the finished stereo
  sound. For takes at 100% speed. The preview uses the same volumes, trim and
  nudge, so what you hear is what you save.
- **New `components/recording/RecordingEditor.tsx`,** plus `WaveLane.tsx` drawn on
  a canvas from `computePeaks` (`waveform.ts` in `features/player/data`). Whole
  take and Close up views, bar and beat lines from the sync map, trim handles,
  play, Reset changes.
- **Line up for me.** Find each pluck's start in the take, compare with where the
  written notes fall, and move the bass by the middle (median) difference. Needs
  at least 8 matching notes, otherwise it says so. The timing between your notes
  is untouched, and so are scores.
- **Loudest point.** Measured on the real mix. Over -1 dBFS it warns; the saved
  file is also limited there, so it never clips.
- **Slowed takes.** The browser can only slow the song without changing its pitch
  while playing it. So for these the song wave is drawn stretched, and the preview
  plays as Recordings does now.

**Tests:** edit limits and reset; mixing with volume, mute, trim and nudge at exact
sample positions; line-up on made-up plucks shifted by a known amount; too few
notes; an edit surviving a reload.

**Prove first:** the decoded song and the playing song may start at slightly
different points, because MP3 and M4A files have padding at the front. Make a
click file in each format, compare both, and correct for any difference. If this
is off, every mix is off.

**Done when:** with that click file, bass and song in the mix are within 5 ms of
what the preview plays.

## 4. Saving the mix and 1080p video

| Save as | File |
| --- | --- |
| Mix | One 24-bit stereo WAV |
| Bass only | One 24-bit mono WAV |
| Separate tracks | Two 24-bit WAVs of the same length, starting together, for GarageBand |
| Video | 1080p MP4 with the mix |

- **Camera** (`useCamera.ts`, `videoTake.ts`): ask for 1080p at 30 fps and record
  at 10 Mbit/s, up from 720p at 2.5. About 75 MB a minute. A camera that can't do
  1080p gives its best.
- **Video saving:** today it plays the take through once and compresses the
  picture a second time at 720p. Instead, copy the camera's picture as it is and
  add the mix as sound, using the `mediabunny` library (MPL-2.0; it reads and
  writes MP4 in the browser). Faster than playing, and no second loss of quality.
- **Trimmed video:** a copied picture can only start at a key frame, so a trimmed
  start has to be compressed again.
- **Slowed takes** still save by playing through once, for every option with the
  song in it.
- **If a browser can't do it,** keep today's `exportVideo` as the way back, at
  1080p and 10 Mbit/s.

**Prove first:** `mediabunny` reading a clip from Chrome's own recorder and copying
its picture. Checked already on 2026-12-23 in Chrome 156 on this Mac: H.264 at
1080p and AAC sound are both supported, and 6 s of 1080p compressed in 1.2 s. Not
checked: the library itself.

**Tests:** track lengths and starts match; file names; picking a way to save.
**Done when:** in a saved video of a clap or a string slap, picture and sound are
within 40 ms (about one frame), at the start and at the end of a 5-minute take.

**Watch for:** the camera's own delay isn't measured today. If the clap test shows
a steady gap, add a fixed correction.

## 5. Always listening and Clip (sound)

- **New `rollingTake.ts` (pure):** keeps the last `KEEP_SEC` of bass, reusing
  `SampleLog` from `takeRecorder.ts`, and every play, pause, seek, loop and speed
  change in that time. Unlike a take, a jump doesn't end it.
- **New `useListening.ts`:** feeds it from the one open input, and keeps that input
  open while Always listening is on. It only listens to the player; the existing
  take effects in `usePlayAlong.ts` don't change.
- **Jumps.** New pure `songSegments(clip)`: which part of the song goes under which
  part of the clip, with gaps where it was paused. `recordings.ts` (`songAt`),
  `useTakePlayer.ts` and `mixRender.ts` use it. A normal take is one segment.
- **Clip panel** (`ClipPanel.tsx`), as on the Clip board: song and bass waves, a
  handle from 0:05 to 5:00, buttons for 30 sec, 1 min and 2 min, Save clip, Edit.
  Buttons longer than what's been kept so far are off. The wave is frozen while
  the panel is open, so the handle doesn't move under you.
- **Saved clips** land in Recordings as normal ones, marked "Clip". Older sound
  outside the clip is not saved.
- **It empties** when you change song or part, turn it off, or leave the page.
- **Always visible:** "Listening, 2:14 kept" at the top while it's on.

**Tests:** old sound is dropped at 5 minutes; a clip across a loop, a seek, a pause
and a speed change puts the song in the right place each time; a clip longer than
what's kept; input unplugged and back.

**Done when:** loop 4 bars five times, clip 2 minutes, and the bass sits on the
song in every pass, by ear and in Close up.

**Watch for:**

- Clips with slowed parts can't be mixed directly (see step 3). They save by
  playing through, and the song may skip for a moment at each jump.
- Leaving it on for an hour must not grow memory. Check it.

## 6. Clips with video

- **New `rollingVideo.ts`:** compress the camera as it runs (WebCodecs), with a key
  frame every 2 s, and drop what's older than 5 minutes. Save clip packs what's
  left into an MP4 without compressing again.
- **Why not the current recorder:** its files can't have their start cut off, so
  keeping "the last 5 minutes" would mean keeping up to 10.
- **Memory:** about 375 MB for 5 minutes at 10 Mbit/s. If that's too much on the
  real machine, keep 2 minutes of video and 5 of sound, and say so in the panel.
- **Other browsers:** where this isn't supported, clips are sound only and the
  panel says so.

**Done when:** 30 minutes of listening with the camera on, with no stutter in the
song or the score, then a 5-minute clip that stays in sync to the end.

## Risks

| Risk | What we do |
| --- | --- |
| Timing code in `usePlayAlong.ts` breaks | New features listen from outside it. All its tests must pass unchanged |
| Recordings made with the new version are missing in older ones | The old code skips float takes, then can reuse their take numbers and **overwrite them**. After step 2, don't record on an older branch at the same localhost address |
| Memory | Up to 20 minutes of takes load at once: about 230 MB after step 2, up from 115. If it's a problem, load only the selected take's sound |
| Disk | 1080p is about 75 MB a minute, on the device. Show each take's size and keep Delete one press away |
| Safari and phones | Not tested so far. Chrome on the Mac first, and nothing may break elsewhere |

## Not included

- Tone tools. Decide on the "J-rock" switch after the real bass check.
- Live effects while playing: the browser's delay is too long.
- Changing when Play Along shows its setup.
- Uploading recordings.

## Docs to update

- Every step: this file's status, and `recorder-plan.md` where it changes (sample
  format, Save WAV, the video numbers, "a take never spans a jump", and its "Not
  included" list, which rules out mixdown and trimming).

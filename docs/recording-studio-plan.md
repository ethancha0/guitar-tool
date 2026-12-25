# Recording studio: plan

Written 2026-12-23. Design: the "Recording studio redesign" canvas
(https://claude.ai/artifact/5BJHY9wNdc5vbjR61JJvZr), boards Main (player), Clip
and Editor. The library, viewer, editor with tone, Mac folder and phone screens are on
"Fretly recordings and studio" (https://claude.ai/artifact/KUN1ZChca2GgxS8pWR21KV),
2026-12-25; where the two differ on the editor, the newer one wins. Builds on
[recorder-plan.md](recorder-plan.md); read that first.

**Status:** step 1 built on 2026-12-23, step 2 on 2026-12-24. **Next: the real bass
check below.** Step 8, step 3 and most of step 4 built on 2026-12-25, still to be tried
on a real Mac. Steps 5 to 7 not started. The goal, from the owner on 2026-12-24:
stop needing GarageBand, for bass and guitar, picture and sound.

## What you get

1. Record starts with one press. Setup shows only the first time.
2. Bass is kept at the full quality the browser delivers, and saved as 24-bit.
3. An editor: see the song and bass waves, keep the good parts of a long recording,
   trim, cut the middle out, set volumes, line them up.
4. Save the mix, the bass, separate tracks, or a 1080p video.
5. Always listening: clip any length from the last 5 seconds to 5 minutes.
6. Clips with video.
7. Tone settings for bass and guitar, like the ones used in GarageBand now.
8. Recordings kept as normal files in a folder on the Mac, with a library to find
   and watch them in.

## Order

| Step | Size | Effort | Needs |
| --- | --- | --- | --- |
| 1. One-press Record | Small | Medium | |
| 2. Sound quality (built) | Medium | Medium | |
| *Real bass check* | *About 10 minutes of playing* | | 2 |
| 8. Mac folder and library (built) | Large | High | |
| 3. Editor (built) | Large | Medium | 2 |
| 7. Tone for bass and guitar | Large | High | 2, the bass check; best right after 3 |
| 4. Saving the mix and 1080p video (built, except Record video's own Save) | Large | High | 3 |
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
- **Recordings stay on the device,** in the browser or the player's folder. None has ever gone to Supabase, whose
  storage holds only songs' audio and tabs.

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

## 2. Sound quality (built)

| File | Job |
| --- | --- |
| `takeRecorder.ts` | Takes are `Float32Array`, exactly as the browser delivered them |
| `recordingStore.ts` | `fromRow` turns a saved 16-bit take into float when it is read |
| `wav.ts` | Float samples save as 24-bit, one or two channels. Clicks and drills stay 16-bit |
| `inputLevel.ts` | `ChannelPicker` ("auto"), and what counts as too loud (pure, tested) |
| `bass-capture.js`, `bassInput.ts` | Each block carries every input's peak; the input follows the picker |
| `InputLevel.tsx`, `RecordOptions.tsx`, `RecordingsPanel.tsx` | "Too loud" on the meter, while recording, and on the take |

Rules the code depends on:

- **"Auto" is the default input.** Averaging both, the old default, halves a bass
  that is only on one (-6 dB). It picks one input when the other is 12 dB quieter,
  and joins them when both have the bass. A saved "both" becomes "auto" once
  (`channelVersion`); choosing Both after that is kept.
- **It decides on playing, not hum:** nothing under -40 dBFS counts. Until then the
  worklet sends the louder input block by block, which is already the level the
  choice will give, so choosing never sounds like a pluck.
- **The choice never changes during a take.** `holdChannelWhile` asks the recorder,
  its last second included. A take that starts before any playing may still make
  its first choice.
- **Too loud is -0.1 dBFS**, measured on the inputs in use before they are joined:
  an average hides one that is too loud. A take is marked from its own samples,
  so older takes are marked too.
- **An old 16-bit take stays 16-bit on disk** until it is renamed or pinned, which
  saves it again as float, twice the size.

Tested: samples kept bit for bit; old rows; 24-bit values, header and padding; a
-30 dBFS take gaining under -140 dBFS of noise when saved, where 16 bits gave about
-101; the picker; settings moving over once. The sound grades' tests pass unchanged,
and the pluck detector's also pass with the input 6 dB louder and 6 dB quieter.

In Chrome with a made-up stereo input, bass on input 2 at -8.0 dBFS: the take came
out at -8.0 (averaging gives -14). A clipped input showed both warnings. A 16-bit
take from before opened, played, saved and deleted. **Not checked:** a real
interface, and Safari.

### Real bass check

Before step 3, the owner records:

- one take of the song they're learning, Clean bass on
- soft and hard notes on each string
- 5 seconds of silence with the bass plugged in

This answers three open questions: does the interface really deliver more than
16 bits through the browser, does "auto" pick the right input, and do Clean bass's
settings need tuning (still open in recorder-plan.md). It is also the raw sound the
tone settings in step 7 get tuned on.

## 3. Editor (built)

Edit on any take or file in the library opens `/progress/recordings/edit?take=<key>`.
The owner asked for four things past the first plan: several parts of one long
recording, each saved as its own file; cutting out the middle; a tall 9:16 crop; fades.
The Tone tab on the canvas is left out until step 7: Clean bass is on or off.

| File (`features/studio/`) | What it does |
| --- | --- |
| `data/edit.ts` | The edit as numbers: parts with their cuts, volumes, nudge, fades, crop. Pure |
| `data/mix.ts` | The finished sound in half-second blocks: joins, fades, a limit at -1 dBFS |
| `data/songOnTake.ts` | The decoded song laid on the take's clock from its markers, slowed where it was |
| `data/lineUp.ts`, `data/guide.ts` | Line up for me; bar lines and written notes on the take's clock |
| `data/source.ts` | Opens a take (in memory) or any other file (read from disk as needed) |
| `data/save.ts`, `data/useSaving.ts` | Writes MP4 and WAV; into the folder, or as downloads without one |
| `data/useEditor.ts`, `data/useEditPlayer.ts` | Undo and keeping the edit; playing it |
| `components/` | The page: `StudioEditor`, `Stage` (picture), `Timeline`, `EditorPanel` |

Files come in through Add files on the Recordings page (`AddFiles.tsx`), a drop on that
page, or Finder.

**Rules the code depends on:**

- **Recordings are never written to.** An edit is kept in IndexedDB (`learn-bass-folder`,
  `kv`, under `edit`), found by song, part and time recorded, so it survives a take's
  move to the folder. It isn't in the take's `.json`: saving on every drag would rewrite
  the owner's files. So it stays in this browser. A saved copy is a new file.
- **Times are in seconds of the recording,** never of the finished clip. `toFileTime` and
  `toSourceTime` convert.
- **Picture and bass move together,** because they were filmed together. Moving the bass
  later is reading the song further on.
- **What plays is what is saved for a take:** both come from the same spans, gains, fades
  and joins. Another file plays in its own element, which jumps at a cut, so a cut has a
  short gap in the preview that the saved file doesn't.
- **Inside the chosen part the preview plays the edit; outside, the untouched recording.**
  Otherwise the good bits of a long session couldn't be found.
- **A file's sound is read in order and dropped,** so an hour of video doesn't fill the
  memory. Lanes in `mix.ts` may only be asked forward.
- **A second marker within 0.25 s corrects the first; it isn't a jump.** The player marks
  a guess when the song starts, then where it really was. Taken as a jump, the first beat
  sounded twice.
- **Cuts blend over 10 ms** at equal power. Cut out takes the whole bar when the playhead
  is near a bar line, so the song keeps its beat.

**Slowed takes are mixed directly,** by slowing the decoded song with `changeSpeed`
(`slowDown.ts`), which cuts both channels at the same places and centres each piece in
time. Before that, hits came 22 ms early at half speed. The plan had these play through.

**Decoded song against the playing one,** measured in Chromium with a click file: the same
to the millisecond for WAV, M4A, WebM, Ogg and for MP3 from the start. After a jump an MP3
can play up to 1.1 s from where it says. Since December 2026 the player and the Recordings
page play an exact copy of it instead (`playbackAudio.ts`), so new takes fit the decoded
song. An older take of an MP3 that began after a jump is out by as much as that jump was.
Line up for me only looks 250 ms either side, so slide such a take by hand. YouTube
imports are M4A.

## 4. Saving the mix and 1080p video (built)

| Save as | File |
| --- | --- |
| Video | MP4 with the mix, at the camera's own size, or 1080x1920 when tall |
| Mix | One 24-bit stereo WAV |
| Bass only | One 24-bit mono WAV |
| Separate tracks | Two 24-bit WAVs of the same length, starting together, for GarageBand |

A file the app didn't make has only Video and Sound only. Each ticked part becomes its own
file in the song's folder, such as `2026-12-25 Take 5 Slap intro.mp4`, shown in the
library like any other file. A cancelled or failed one is removed.

- **The picture is copied, with no loss, when it can be:** one stretch, no crop, no fade,
  and starting on a key frame. Anything else is compressed again as H.264 at
  `videoBits`, faster than playing it.
- **The sound is AAC where the browser can make it, else Opus,** as in step 8.
- **Not moved over yet:** Save a copy in the viewer, and Save video in the player, still
  play the take through once (`videoExport.ts`).

**Tested:** the pure parts (`features/studio/**/*.test.ts`) and adding files
(`folderLibrary.test.ts`). In Chromium, with a flash and beep each second: picture and
sound of saved clips together within a frame before and after a cut, tall, faded, and from
a file filmed sideways; the saved mix within 1 ms of the original take after a cut; a
take at 45% with the song's clicks evenly spaced; Line up for me on a made-up bass that
was 89 ms late, then 0 ms; an hour-long file opened, trimmed and saved; cancel; undo; reload; no folder; a phone-sized
dark screen.

**Not checked:** Chrome on a real Mac, AAC and QuickTime, a real iPhone file (HEVC, HDR),
Safari, a real bass with Line up for me, and how a slowed song sounds.

**Watch for:** the camera's own delay isn't measured today. If a clap test shows a steady
gap, add a fixed correction.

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

- Clips with jumps can be mixed directly: `songOnTake.ts` already takes several markers.
  The song may skip for a moment at each jump.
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

## 7. Tone for bass and guitar

Asked for on 2026-12-24: the settings the owner uses in GarageBand, here.

- **Added after recording, never into the take.** Settings are saved beside the
  take like the editor's, so a tone can be changed or removed later.
- **First version:** amp gain, bass, mid, treble, compressor, and a speaker cabinet.
  Guitar also gets reverb and delay. A few named presets for each, and saving your
  own.
- **Built like Clean bass:** the same offline chain (`cleanBassRender.ts`), with
  drive from a `WaveShaperNode` at 4x oversampling and the cabinet from a
  `ConvolverNode`. The cabinet recordings must have a licence that allows use here.
- **Clean bass becomes one of the bass presets,** so there is one place for sound.
- **Guitar takes need their own checks.** The recorder keeps any input as it is, but
  the text says "bass" throughout, the pluck detector is made for single bass notes
  (Play Along would misjudge chords), and Clean bass's EQ is wrong for guitar.
- **Hearing the tone while playing** stays out: the browser's delay is too long.
  Monitor through the interface.

**Needs from the owner first:** which GarageBand amp, pedals and settings they use
for each instrument (a screenshot of each is enough), and one raw take of each.

**Done when:** the same raw take through GarageBand and through this, at matched
loudness, sounds close enough that the owner would use either.

## 8. Mac folder and library (built)

Built on 2026-12-25. Takes are normal files in a folder the player chose, found and
watched at `/progress/recordings`. Before, they were only in the browser's own storage
(`learn-bass-recordings`), which is tied to one browser, can be cleared, and can't be
opened from Finder.

**How it reaches the folder.** The browser's File System Access API:
`showDirectoryPicker` once, with the folder's handle kept in IndexedDB. No helper app
and no upload. What comes with that:

- **Desktop Chrome and Edge only.** Safari, Firefox and phones keep using the
  browser's storage.
- **Permission can lapse** when the browser restarts, unless "Allow on every visit"
  was chosen. Asking again needs a press: Open folder in the library, Open in the menu
  beside Record.
- **The choice belongs to one address.** The live site and localhost each ask once.
- **Chrome refuses some folders,** such as the home folder, or Documents itself.
- **A web page can't open Finder or see the full path,** so the app shows
  "Fretly › Focus Riff" and the file's name.

```
Fretly/
  Focus Riff/
    2026-12-24 Take 5.mp4    the camera's picture, with the bass as its sound
    2026-12-24 Take 5.wav    the original bass, 24-bit
    2026-12-24 Take 5.json   everything else in `Recording`, plus song id and part
```

| File | Job |
| --- | --- |
| `folderFiles.ts` | Names, the `.json`, and putting takes back together from what is in the folder (pure, tested) |
| `folderLibrary.ts` | `FolderLibrary`: choosing, reading, moving takes in, renaming, deleting. Takes its browser parts as `FolderDeps`, so tests run it on a folder in memory |
| `folder.ts` | The page's one `FolderLibrary`, wired to Chrome; `useFolder` |
| `folderDb.ts` | IndexedDB `learn-bass-folder`: the folder's handle, and small pictures of videos |
| `folderVideo.ts` | Writes the clip again with the bass in it (`mediabunny`, loaded only then) |
| `takeStore.ts` | What the player and library save, load and delete through: the browser's store or the folder |
| `cameraQuality.ts` | 1080p or 720p, an iPhone's best, and the bits for each |
| `slowDown.ts` | A take slower at the same pitch, for 50% and 75% in the viewer (pure, tested) |
| `RecordingsBrowser.tsx`, `TakePreview.tsx`, `TakeViewer.tsx` | The library, the take beside it, and one take on the whole screen |
| `FolderSettings.tsx`, `FolderCard.tsx` | `/progress/recordings/folder`, and what to do when the folder isn't ready |
| `SharePanel.tsx`, `shareTakes.ts` | Takes from a phone to the Mac by AirDrop |

Rules the code depends on:

- **"Save every take here" is on by default.** Off, a take moves when it is pinned
  (`FolderSave`). Unpinning never moves one back. Turning it on moves the takes already
  in the browser too.
- **The browser first, then the folder.** Files are written, read back (the WAV byte
  for byte, the video's length), the `.json` last, and only then does the browser's
  copy go. Anything that fails leaves the take in the browser and removes the half
  files. Nothing moves while recording (`hold`), and one tab moves at a time.
- **A take is song, part and `recordedAt`,** not its number: two browsers can both make
  a Take 5. The last numbers are kept in localStorage (`learn-bass.folder-numbers`), so
  a closed folder doesn't make numbers repeat.
- **The `.json` says which take it is,** never the file's name. It holds its files'
  names and sizes, so one renamed or moved in Finder is found by size and type.
  A renamed song folder stays in use.
- **A video or sound with no `.json` still shows,** under the song whose folder it is
  in: phone videos and old bounces. It plays in the browser's own player and can be
  deleted. AIFF can't be played by Chrome, so it isn't listed.
- **Only a press of Delete deletes a file.** The limits on unpinned takes take them
  off the player's list (`drop`), never out of the folder, and deleting a song leaves
  its files. A take waiting for a closed folder isn't dropped either, so those can
  pile up in the browser until it is opened.
- **The player's panel loads the newest 10 or 20 minutes** from the folder. The library
  lists all of them, reading only the `.json` files.
- **A folder with other things in it gets a "Fretly" folder inside.** An empty one, one
  called Fretly, or one with takes in it is used as it is.
- **The video's picture is copied, not compressed again,** and its clock is kept, so
  `startSec` still holds. The sound is AAC where the browser can make it, else Opus,
  which QuickTime may not play. If adding sound fails, the clip is saved silent.
  The last second is the note ringing out over the last frame.
- **On an iPhone the camera is asked for 4K at 60** and gives its nearest. Up to
  50 Mbit/s, so as much as 375 MB a minute. The coach's camera stays at 720p.

**Tested:** names, the `.json`, WAV there and back, files renamed and moved, failed
writes, a full disk, a lapsed permission, a missing folder, a rename or delete during a
move, limits (`folderFiles.test.ts`, `folderLibrary.test.ts`). In Chromium, with its
private file system standing in for the folder and a made-up bass and camera: takes
moved after choosing, both settings of the switch, reload, playing at full and half
speed with the picture in time, renaming, deleting, dropped-in files, the closed and
missing folder, and an iPhone-sized screen with sharing replaced by a stand-in.

**Not checked:** a real folder on a Mac, sound in QuickTime (that Chromium wrote Opus),
a real iPhone, its camera, AirDrop, and Safari.

**Done when:** on the owner's Mac, a take with video lands in the folder, plays with
sound in QuickTime, and still opens in the library after Chrome restarts and after the
file is renamed in Finder.

## Risks

| Risk | What we do |
| --- | --- |
| Timing code in `usePlayAlong.ts` breaks | New features listen from outside it. All its tests must pass unchanged |
| Recordings made with the new version are missing in older ones | The old code skips float takes, then can reuse their take numbers and **overwrite them**. After step 2, don't record on an older branch at the same localhost address |
| Memory | Up to 20 minutes of takes load at once: about 230 MB after step 2, up from 115. If it's a problem, load only the selected take's sound |
| A synced folder (iCloud Drive) | macOS may move old files off the Mac, so opening one waits for a download. Suggest Movies, not Documents or Desktop |
| Disk | 1080p is about 75 MB a minute, on the device. Show each take's size and keep Delete one press away |
| Safari and phones | Not tested so far. Chrome on the Mac first, and nothing may break elsewhere |

## Not included

- Live effects while playing: the browser's delay is too long.
- Changing when Play Along shows its setup.
- Uploading recordings.

## Docs to update

- Every step: this file's status, and `recorder-plan.md` where it changes (sample
  format, Save WAV, the video numbers, "a take never spans a jump", and its "Not
  included" list, which rules out mixdown and trimming).

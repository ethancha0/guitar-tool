# Recorder in the player: plan

Written 2026-12-18. Design: the "Bass recorder" canvas
(https://claude.ai/artifact/5cbXr7xMpkE6CBWcqCXdWA), frames "Player with recorder ·
desktop" and "· phone".

Press **Record** in the playback bar. The song starts and your bass is recorded
along with it. Stop, then open **Recordings** to play the take back alone or with
the song, with one **Clean bass** switch that makes it sound evened out and clean.

**Status:** steps 1 to 5 built on 2026-12-18. Clean bass's settings still need
tuning on real bass recordings. What comes next (sound quality, an editor, clips)
is in [recording-studio-plan.md](recording-studio-plan.md), which also covers when
Record opens setup and the menu beside it.

## What is built

| File | Job |
| --- | --- |
| `features/player/data/playAlong/recordings.ts` | The `Recording` type, the list's limits, names, the Record button's state, and where the song was at any moment of a take |
| `usePlayAlong.ts` | `recording` flag. With Play Along on, its own take is also kept as a recording. With it off, a second, smaller effect records without scoring |
| `useTakePlayer.ts` | Whole-recording playback from any point, the raw / clean crossfade, and a settable song volume |
| `waveform.ts` | Bar heights for the panel's waveform |
| `cleanBass.ts` | Noise gate, playing level, level and limit (pure, tested) |
| `cleanBassRender.ts`, `useCleanBass.ts` | Runs the whole chain once per recording and caches it |
| `components/playAlong/RecordingsPanel.tsx` | The panel, built on `Panel` like the Mixer |
| `AlphaTabPlayer.tsx` | Record and Recordings buttons, starting and stopping |
| `useRecordingPlayer.ts` | Playing a take, Clean bass, Save WAV and Save video, shared with the Recordings page ([practice-history.md](practice-history.md)) |
| `recordingIndex.ts` | A short description of every take, so that page needn't load them. `recordingStore.ts` keeps it in step |
| `PlayAlongSetupDialog.tsx` | `purpose="record"`: only input, tuning and timing, and "Start recording" |
| `Mixer.tsx` | A Recordings row, phone only |
| `recordingStore.ts` | Keeps recordings on this device (IndexedDB), per song and part |
| `features/library/data/deleteSong.ts` | Deleting a song deletes its recordings |

Rules the code depends on:

- **Recording ids are negative** (Play Along's take ids are positive), so the two
  never collide in `useTakePlayer`'s `sounding`.
- **The pass number is taken when a take ends,** not when its tail arrives a second
  later, or a quick second press of Record would renumber it.
- **The input closes 1.5 s after Record and Play Along are both off,** so the last
  take gets its tail. Closing at once flushes the take short.
- **Stopping is noticed 400 ms late on purpose.** A loop with a count-in pauses
  between passes, and that pause must not end the recording.
- **The compressor's 6 ms look-ahead is taken out** of the clean render, so clean
  and raw line up sample for sample and the crossfade doesn't smear.
- **Recordings stay on the device.** Their own database, `learn-bass-recordings`
  (store `recordings`, key `songId \0 track \0 take number`, index on `songId`),
  not a new store in `learn-bass`: adding one there means a version bump that an
  open older tab would block. Only the raw take is kept; clean is made again.
  Each take is saved when it ends; a take the 10-take limit drops and a deleted
  take are removed. Ids are given again on loading (they only need to be unique
  on the page); take numbers carry on from the highest saved. The first save asks
  the browser for persistent storage. If a save fails, the panel says the take
  will be gone after a reload. Nothing is uploaded: see "Storing recordings"
  below.
- **Clean is rendered whenever the panel shows a take,** on or off, so switching it
  on while playing is instant.
- **A take without `exactSong` plays with the song's own file,** not with the exact copy
  that the player uses ([sync.md](sync.md)). Before December 2026 an mp3 was played as it
  is, up to 1.1 s from where the browser said after a jump. The take's markers have that
  error in them, and the same file mostly makes the same one again. In tests 11 of 13 such
  takes were within 13 ms of the song, and two were 0.37 s out.

Differs from the plan below:

- **The Review take bar stays.** Play Along's note-by-note review (`TakeReview`,
  `SongSoundPanel`) is still where you tap notes; Recordings is for whole takes. A
  recording made with Play Along on keeps its scored notes for a later merge.
- **No Space shortcut in the panel**, and no one-time headphones tip for mics. The
  empty panel mentions direct monitoring.
- **Gate levels are relative to the take's peak** (opens 36 dB below it, closes 40
  below), not fixed dBFS, so interface gain doesn't change what is gated.
- **Level is the playing's power at -16 dB**, from 50 ms stretches within 30 dB of
  the loudest, not a true LUFS measure.
- **On a phone the speed readout gave its place to Record.** Speed is in the mixer.
  With a side panel open on a window under 1536 px, the bar also drops its labels,
  the speed stepper and the count-in button, which the mixer has too.

Checked in the browser with a simulated input (sawtooth plucks alternating 15 dB
apart, with hum), on the `align/fixtures/monster` song:

- Record from the setup dialog, from a live input, and with Play Along on (marks
  scored while recording); stop with the button. The take lands in the panel,
  which opens by itself.
- Playback alone and with the song, the playhead, Clean bass on and off, Save WAV.
- Clean bass on that take: loud-to-soft spread 15.9 dB → 8.3 dB, peak -1.0 dBFS,
  clean within 0.2 ms of raw. A 13.7 s take rendered in 78 ms.
- The phone sheet, the Mixer's Recordings row, and the playback bar at 1211 px with
  the panel open.
- A take saved, still there and playing after a reload; deleted, and still gone
  after one.

**Not checked:** a real bass or mic, Safari, a loop of several passes while
recording, deleting during playback, and the 10-take limit outside the tests.

## Names and pins

Added on 2026-12-23. In the Recordings panel, the pencil by a take's name
renames it (Enter or leaving the box saves, Escape cancels, an empty name gives
back "Take 4"). The pin by Delete pins it.

- **`Recording.name` and `Recording.pinned`** are optional, saved with the take
  (`usePlayAlong`'s `updateRecording` saves it again under the same key). Old
  saved takes load with neither.
- **Pinned takes are never dropped to make room and don't count toward the
  limits:** `addRecording` keeps 10 unpinned takes and 20 unpinned minutes, plus
  every pinned one. So pinned takes can grow without limit; that is the
  player's choice. Takes in the player's folder leave the list but are never deleted
  (recording-studio-plan.md, step 8).
- **Delete is off while a take is pinned.** Unpin it first.
- **Saved files use the name** (`Song - Best groove (clean).wav`) when it has one.
- Names are tidied and cut to 60 characters (`cleanRecordingName`).

Tested: pinned takes surviving the count and minute limits, names
(`recordings.test.ts`). **Not checked in the browser.**

## Video (Record video)

Added on 2026-12-18. A "Record video" switch (setting `recordVideo`,
off by default; in the menu beside Record since 2026-12-23) films the player with each take.

| File | Job |
| --- | --- |
| `videoTake.ts` | `VideoTakeRecorder` (one `MediaRecorder` per take), formats, and lining a clip up with its take (pure parts tested) |
| `useCamera.ts` | Opens the camera (picture only, front-facing) while wanted, at the quality in `cameraQuality.ts`; plain-words errors |
| `videoExport.ts` | Save video, and `followTake`, which keeps a `<video>` at the take's playhead |
| `usePlayAlong.ts` | `cameraRef`: both take effects start a clip with each recorded take and stop it at the take's end |
| `useTakePlayer.ts` | `tap`: everything a playback sounds also goes to a node, for Save video |
| `CameraSection.tsx` | The switch with a live preview |
| `RecordingsPanel.tsx` | The take's video, Save video with progress and Cancel |
| `AlphaTabPlayer.tsx` | When the camera is open, the floating preview while recording. `saveVideo` is in `useRecordingPlayer.ts` |

Rules the code depends on:

- **Only the picture is recorded.** The sound is the take, so Clean bass and the
  song volume still apply to it. The clip is `Recording.video` (a Blob, saved
  with the take in IndexedDB), with `startSec`: take seconds at its first frame.
- **Lining up:** the clip's start is the audio clock's time at the recorder's
  `start` event. The take's sample 0 was played at `startCtx - latencySec`, so
  `startSec = clipStartCtx - (startCtx - latencySec)`. It is about 0.5 s, the
  take's pre-roll. Camera delay isn't measured; in the browser test playback kept
  within 20 ms of the sound.
- **MP4 first** (`video/mp4;codecs=avc1`, then WebM): Chrome's WebM blobs from
  `MediaRecorder` have no duration and seek badly. 1080p at 10 Mbit/s since 2026-12-25,
  about 75 MB a minute (720p at 2.5 before), kept on the device with the take.
- **The camera is open while recording and while the menu beside Record is open,**
  so you can frame yourself, and for 1.5 s after. Record waits for it to be live before starting the song.
  The live preview is mirrored; the take's video is not.
- **Save video plays the take through once** and records a canvas (the clip
  drawn at the playhead) with the playback's sound from `tap`, through a limiter
  at -6 dB: bass and song together went over full scale. Frames come from a
  30 fps timer, not animation frames, which stop in a hidden tab (timers there
  slow to about 1 a second: it finishes, but the picture stutters). To record
  the song, its element is moved into the audio graph once (`songGain`), and
  from then on its level is set there with `el.volume = 1`. That is skipped for
  a song from another site without CORS, which would go silent: such a file has
  no song.
- Stopping playback part way, picking another take, closing the panel or Cancel
  ends Save video with no file.

Checked in the browser with a simulated camera and bass: the floating preview
while recording, a 13 s take saved with a 1.2 MB MP4 clip, synced playback (within
20 ms), Save video as an MP4 with picture and sound (bass clean, with the song,
peak 0.91), the clip still there and saving after a reload, and the "No camera
found" message. **Not checked:** a real camera, Safari and iPhone, the phone
sheet with video, and long takes (memory while saving).

## On a phone

Checked on 2026-12-24 in Chrome's phone emulation (iPhone 14, Pixel 7 and iPhone SE
sizes, touch, made-up bass and camera): first-time setup, recording with and without
video, playing back, Save WAV, Save video, a reload, and the Recordings page.

- **The screen is kept on** while a song plays, while recording and while a video is
  being saved (`lib/useWakeLock.ts`). A phone that locks ends the take. In battery
  saver the browser may refuse, and the phone's own setting applies.
- **An upright phone films a tall picture.** The previews, the take and the saved
  video all keep that shape.
- **While recording, the bar drops Back to start and Play along** below `md`, so the
  timer and the mixer fit. The mixer is the way to Recordings there.
- **It needs https.** Opened from a computer's address on the home network
  (`http://192.168...`), a phone's browser gives no microphone or camera.

**Not checked: a real phone, and Safari at all.** Emulation runs Chrome's engine with
a phone's size, so it says nothing about iPhone's own rules. Look there first at: the
song's volume while the microphone is open, an audio interface over USB, delay, and
Save video.

## What already exists

Most of the work is already in [take-recording-plan.md](take-recording-plan.md):

| Piece | Where | Reused for |
| --- | --- | --- |
| Interface input, voice processing off | `bassInput.ts`, opened by `usePlayAlong.ts` | Recording |
| Samples plus song position markers | `takeRecorder.ts` | Each take |
| A take ends on pause, seek, loop wrap, song end | `usePlayAlong.ts` audio effect | Same rules |
| Bass alone, or with the song on its own `<audio>` | `useTakePlayer.ts` | Playback |
| WAV, lined up with the song at full speed | `wav.ts`, `takeForFile` | Save WAV |
| Interface and timing setup | `PlayAlongSetupDialog.tsx` | First Record |

What's missing: recording without Play Along's scoring, an explicit Record
control, a list of more than 3 takes, whole-take playback with a playhead, and the
sound processing.

## Decisions

- **Record works with Play Along off.** It opens the same input. Play Along off
  means no scoring, marks or coach, just the sound. Play Along on gives you both,
  and scored takes keep their tappable notes.
- **One input, one recorder.** Recording stays inside `usePlayAlong.ts`, which
  already owns the input and the take rules, rather than a second hook opening the
  interface again. It gets a `scoring` switch: off skips the session and the
  pluck matching, and keeps the take.
- **Takes without scored notes are kept.** `makeTake` returns null today when
  nothing was judged. With Record that's normal (playing past the bass part,
  improvising), so a recorded take keeps its audio and an empty note list.
- **Each loop pass is its own take.** The rule that a take never spans a jump
  stays, because playback with the song depends on it. In the list they read
  "Take 4 · pass 2".
- **Play Along's automatic takes stay hidden.** Without Record, Play Along still
  keeps its last 3 takes for the coach and the sound grades, as now. Only takes
  made with Record show in Recordings, and keep up to 10 (about 11.5 MB a minute since they became float,
  20 minutes in all).
- **The raw take is never changed.** Clean bass is applied when the take is played
  or saved. Switching it off gives back exactly what was recorded.
- **No live effects while you play.** The browser adds too much delay to monitor
  through. You hear yourself through the interface's own direct monitoring, as
  now. The panel says so once if the input has no monitoring.
- **The song isn't in the recording.** The bass is recorded clean from the
  interface. "With the song" plays the song alongside it. With a microphone the
  song leaks in, so the first Record with a mic suggests headphones.
- **Recordings replaces the Review take bar.** `TakeReview.tsx` and the Review take
  button merge into the panel, so takes live in one place. Note tapping and the
  sound grades (`SongSoundPanel`) show inside the panel for scored takes.

## Steps

Each step is its own commit with its own tests. Steps 1 to 3 give a working
recorder with raw sound. Step 4 adds Clean bass.

### 1. Recording without scoring

- **`usePlayAlong.ts`:** take `recording` and `scoring` flags. The input opens
  when either Play Along or Record is on. The audio effect runs the recorder
  whenever the input is live, and runs the session only when scoring.
- **`takes.ts`:** `makeTake` keeps an unscored take when it came from Record.
  Add `source: "record" | "play-along"` and a `pass` number.
- **Limits:** Record takes in their own list, 10 at most, oldest dropped, with a
  "your oldest take was removed" notice. Each song part has its own list (saved ones load back, step 5).
- **Tests:** an unscored take is kept with Record and dropped without; a loop of
  3 passes gives 3 takes numbered 1 to 3; Play Along's hidden takes still cap at 3.

### 2. Record button

- **Where:** the playback bar in `AlphaTabPlayer.tsx`, between Loop and the
  Recordings button. Red dot, "Record" from `lg` up, icon only below. The Play
  along button keeps its place.
- **First press, no interface chosen:** opens `PlayAlongSetupDialog` in a
  record-only mode (interface, input channel, Timing > Measure). Recording starts
  when it closes.
- **Press:** opens the input if needed, then starts playback the same way Play
  does, count-in included. Recording begins on `play`, as now.
- **While recording:** the button turns red with a timer, and a "Recording your
  bass and the song" line shows above the score. Seeking or changing parts is
  allowed and ends the take, as the rules say.
- **Stop:** pressing Record again, or Pause, stops the song and ends the take. The
  song ending does too. Record state is off after any of them.
- **Errors:** an unplugged input stops the recording and keeps what was taken.
  Errors use `describeInputError`'s wording.
- **Tests:** the button's states, worked out in a pure function: idle, starting,
  counting in, recording, error.

### 3. Recordings panel

New `components/playAlong/RecordingsPanel.tsx`, opened by the list button with
the take count.

- **Desktop:** a glass panel docked on the right, 360 px, like the Mixer. The
  playback bar narrows to clear it. **Phone:** a sheet over the bottom, up to 64%
  of the height, with a close button.
- **Selected take:** name, bars and speed ("Bars 5–8 · 70%"), a waveform with a
  playhead, Play/Pause, **Your bass / With the song**, and a Song volume slider
  shown in With the song. Delete and Save WAV below.
- **List:** every Record take, newest first. A new take is selected when recording
  stops, and the panel opens if it was closed.
- **`useTakePlayer.ts`:** whole-take Play/Pause with a playhead (`position` exists),
  a settable song level instead of the fixed `SONG_LEVEL`, and changing the level
  while playing.
- **New `waveform.ts`:** peaks for N bars from a take's samples. Pure, cached per
  take.
- **Scored takes:** the note list and sound grades from `TakeReview` and
  `SongSoundPanel` show under the controls, and marks on the score stay tappable
  while the panel is open.
- **Keyboard:** the panel is a labelled region; Escape closes the phone sheet;
  Space plays the selected take only when focus is in the panel, so it never
  fights the player's own Space.
- **Tests:** `waveform.ts`; the take list's order, labels and selection, worked
  out in a pure function.

### 4. Clean bass

One switch that turns a raw DI or mic take into an even, clean bass sound.
Settings are fixed and tuned once against real takes; there are no knobs.

| Stage | Does | Starting values |
| --- | --- | --- |
| High-pass | Removes rumble below the low B | 30 Hz, 12 dB/oct |
| Noise gate | Silences hum and string noise between notes | Opens at -50 dBFS, closes at -56, 5 ms attack, 120 ms release, 50 ms hold |
| Compressor | Evens out loud and soft plucks | -24 dB threshold, 4:1, 10 ms attack, 150 ms release, 6 dB knee |
| EQ | Warmth, less mud, a little clarity | +2 dB shelf at 90 Hz, -3 dB at 350 Hz (Q 1), +2 dB at 2.5 kHz (Q 0.8) |
| Level and limit | Every take comes out at the same level and never clips | Normalized to -14 LUFS (estimated), limiter at -1 dBFS |

- **New `cleanBass.ts` (pure):** the gate, and a loudness measure for the level
  stage. They can't be done well with built-in nodes, and pure code can be tested.
- **New `cleanBassRender.ts`:** renders the take once through high-pass,
  compressor and EQ (`BiquadFilterNode`, `DynamicsCompressorNode`) in an
  `OfflineAudioContext`, then applies the level and limit. The result is cached
  per take. A 1-minute take should render in well under a second; if it doesn't,
  move it to a worker the way `takeAnalysis.worker.ts` works.
- **Switching while playing:** both versions start together on the same clock
  with gains of 1 and 0; the switch crossfades in 30 ms. No restart, no jump.
- **Save WAV:** saves what you hear: cleaned when the switch is on, raw when off.
  The file name says which.
- **Remembered:** the switch is saved in `playAlongSettings.ts`, default on.
- **Tests:** the gate silences hum between notes and keeps a soft note; the level
  stage brings a quiet take and a loud take within 1 dB of each other; the limiter
  never lets a sample past -1 dBFS. The render itself is checked in the browser.
- **Done when:** on real takes, soft and hard plucks sound close in level, hum
  between notes is gone, and nothing pumps or cuts off the start of a note.
- **Speed:** a 13.7 s take renders in under 0.1 s, so a 10-minute one takes about 4 s
  on the main thread. Move it to a worker if long takes are common.

**Stop here and record with the real bass** (about 10 minutes): soft and hard
playing on each string, one take with hum (gain up, no playing for 5 s), and one
with a mic. Tune the starting values on them before calling step 4 done.

### 5. Keep recordings after a reload (built)

A separate on-device database (IndexedDB), per song and part, raw samples only,
with deleting a song deleting its takes. See "What is built" above.

#### Storing recordings: on the device, not the account

Decided on 2026-12-18. Recordings stay in the browser's IndexedDB and are not
uploaded:

- The app's rule is that the player's audio never leaves the device
  ([take-recording-plan.md](take-recording-plan.md), and
  [practice-feedback.md](practice-feedback.md) where uploading takes was skipped
  for the same reason).
- Raw takes are about 11.5 MB a minute (32-bit float mono at 48 kHz; 6 when they were 16-bit), and 10 per part
  adds up across a library. On the device, that costs nothing to store.
- It works signed out and offline.

The cost: they don't follow the user to another device or browser, and clearing
site data deletes them. If syncing is wanted later, add an optional "Sync to my
account" that uploads compressed copies to Supabase Storage (like the
`song-files` bucket) with a small table for each take's details. That changes the
privacy rule, so it is the owner's decision.

## Order and size

| Step | Size | Needs |
| --- | --- | --- |
| 1. Recording without scoring | Medium | |
| 2. Record button | Medium | 1 |
| 3. Recordings panel | Large | 1 |
| 4. Clean bass | Medium | 3 |
| Real bass recordings | You, about 10 minutes | 4 |
| 5. Keep after reload | Small to medium | 3 |

## Risks

- **Splitting `usePlayAlong.ts`'s audio effect.** It's 900 lines and full of timing
  rules. Step 1 only adds a flag around the scoring calls and doesn't move code;
  the existing Play Along tests must pass unchanged.
- **Clean bass that sounds worse.** A gate that clips note starts, or a compressor
  that pumps, is worse than raw. The Your bass / raw switch is always one tap away,
  and step 4 isn't done until it's tuned on real takes.
- **Memory on phones.** 10 takes can reach 120 MB in the worst case. Cap total
  minutes as well as count, and drop the oldest first.
- **Safari.** Not checked for take recording yet. Check Record, playback and the
  offline render there before shipping.

## Not included

- Live effects while playing, or monitoring through the app.
- Recording the song into the file, or a mixdown WAV of bass plus song.
- Editing, trimming, multitrack, or adjustable effect settings.

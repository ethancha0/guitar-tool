# Whole sessions

Record everything from Start to Stop, up to 3 hours, then pick the good moments out of
it. Built on 2026-12-25 in place of steps 5 and 6 ("Always listening", the last 5
minutes) of [recording-studio-plan.md](recording-studio-plan.md): the owner wants to play
for 45 minutes and choose afterwards.

## What it does

1. The menu beside Record has **Record a whole session**. It says what an hour takes
   and what is free. It films too when Record video is on.
2. It goes on through pauses, loops, jumps and speed changes, and beside Play Along.
   **M**, or Mark in the bar above the playback bar, marks what was just played.
   Record is off meanwhile. A session is of one song and ends when its page is left.
3. After Stop, **Find clips** opens `/progress/recordings/session?id=…`: the whole
   sound, dark where they played, with the marks. Pressing a mark picks up to 30 seconds
   before it; dragging picks anything up to 10 minutes. It plays with the song under it.
4. **Save clip** makes a normal, pinned recording. It goes where takes go (the Mac
   folder, if there is one) and opens in the same viewer and editor.
5. Sessions are listed on the Recordings page with their size. Only **Delete** removes
   one, and it asks first. Its clips stay.

## Room

| 45 minutes | about |
| --- | --- |
| Sound (24-bit, 48 kHz) | 390 MB |
| Sound and 720p | 1.8 GB at most |
| Sound and 1080p | 3.8 GB at most |

The computer is busy no more than for a take: the browser compresses the camera as it does
for Record video, and the rest is copying to disk.

## Where things are

| File in `features/sessions/` | What |
| --- | --- |
| `data/session.ts` | What a session is, a part of it as a take, both clocks, finding what was played. Pure |
| `data/sessionRecorder.ts` | Samples, positions and film in; saved pieces out. Pure |
| `data/sessionStore.ts` | The `learn-bass-sessions` database |
| `data/film.ts` | The camera during a session, and cutting a clip's picture from it |
| `data/useSessionRecorder.ts` | Runs it beside the player |
| `data/useSessionPlayer.ts` | Plays any part of it, 8 seconds read at a time |
| `data/saveClip.ts` | A part of it into a recording |
| `components/` | The bar in the player, the session's page, the list |

## Rules

- **It only listens.** `useSessionRecorder` has its own `AudioClock` and its own
  listener on the input. Takes, scoring and playback don't know it is there.
- **A session is saved in pieces of 5 seconds** (sound) and 4 (film), each in one
  transaction with the session's row. So memory stays the same however long it runs, and
  after a crash what was saved opens like any other session, without `endedAt`. Files in
  the Mac folder can't do this: Chrome keeps nothing of one until it is closed.
- **Pieces are Blobs, joined as `new Blob(pieces)`,** which reads none of them. Never read
  a session's sound whole: an hour is 700 MB as float.
- **A clip carries `jumps: true`.** `songPieces` then leaves the song out where it was
  paused, and before it began. Without it (every take) nothing changed: a take ends at a
  pause and the song is laid to both its ends. In the viewer a clip's song is laid out
  beforehand (`laySong`), as an `<audio>` element would lag at each jump.
- **A session over a cut** keeps the cut's times in `markers` and where they are in the song in
  `places`; `takeOf` puts the two together ([song-cuts.md](song-cuts.md#a-cut-in-the-player)).
- **The picture follows the computer's clock, the sound the interface's.** They drift
  apart, by 0.3 s in 45 minutes at 100 ppm, so each piece of sound saves both (`clocks`).
- **A clip's picture is copied, not compressed again,** from the key frame before it, at
  most about 2 s early (`startSec` is negative then). The camera is asked for one every 2 s.
- **A clip's number is looked up in the store,** and `usePlayAlong` looks there too before
  it numbers a take: a session's page is often open beside the player, and the same number
  would replace the other's recording.
- **A lock (`navigator.locks`) says a session is being recorded,** so another tab doesn't
  offer to open or delete it.
- An input that is lost doesn't end the session. The gap is filled with silence, so what
  follows stays in its place. The camera can go and come back; each run is a film of its own.
- A full disk ends it and keeps what was saved.

## Checked

Tests: every sample back across pieces, the gap of an unplugged input, a full disk, a
forgotten session, the song under a clip across pauses, loops and speeds, both clocks,
what counts as playing.

In Chromium with a pretend input and camera: recorded through a pause, a jump and a
slower speed, the song within 5 ms of the element (35 ms when slowed, where the element
itself is off by about 24, see `heardAheadSec`); a clip across a pause and a jump
opened in the viewer and the editor, which saved it as a video; the page reloaded in the middle; input and camera
lost and back; delete gave the room back. A made-up 45-minute session (sound) opened in under
a second and saved a clip in 0.4 s; a 45-minute film in 35 pieces jumped anywhere in
15 ms.

**Not checked:** a real interface and camera, 45 minutes for real, the picture against
the sound by eye, a clip in QuickTime, Safari and phones.

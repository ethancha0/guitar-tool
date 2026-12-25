# The bass synth

The bass you hear under the recording, in Practice mode, and in "Play as written" on a take.

| File | What it does |
| --- | --- |
| `features/player/data/bassString.ts` | Works out the sound of one note. Pure. |
| `features/player/data/bassVoices.ts` | Plays those notes, keeps them, and holds the live tone sliders |
| `features/player/data/synthTone.ts` | The sounds, the sliders, and which way each note is struck |
| `features/player/data/useSynthTone.ts`, `components/SynthToneControls.tsx` | Settings and the controls, in the mixer and in Practice |
| `features/player/data/trackSynth.ts` | Reads the notes and schedules them on the recording |

## How it sounds

Notes are computed from how a string moves, not from recordings, so nothing is downloaded and
there is no sample licence to keep to. Each note has two layers: `body` (the note) and `attack`
(finger noise, pick click, string on fret). They are separate so the Attack slider can change
their balance while a note rings.

- **Auto** follows the tab's instrument: General MIDI 36 and 37 are slap, 34 is pick, the rest fingers.
- **The tab's marks win over the sound picked**: slap, pop, hammer-on, pull-off, slide, muted (x).
  Palm mutes do too, except on the slap sound.
- **Slap with no marks**: thumb on the low strings, pops on the top two.
- **Songsterr imports carry no slap or pop marks.** `gp7.ts` doesn't read any, and whether
  Songsterr's files have them wasn't checked: it refuses automated requests. The instrument
  does come across, which is what Auto uses. Guitar Pro files keep their marks.
- **Simple synth** is the oscillator tone from before 25 December 2026.

The sound is saved per song (`synthSound` in the song's sync settings) because one song is slapped
and the next isn't. The sliders are one taste, shared by every song (`learn-bass.synth-tone`).
Both stay on the device.

## Rules

- Everything a slider touches is a live audio node. Don't bake a slider into the computed notes:
  they would all have to be computed again on every drag.
- Grit drives only what is above 160 Hz. Driving the whole note only made it flatter and quieter.
- Notes are computed ahead, one per idle moment (`prepare`). One takes about 14 ms, up to 40 ms.
- Keep `STRING_LEVEL` near the simple synth's loudness, or saved levels jump.

## How it was tuned

Nobody listened to it while it was built. Each stroke was compared with real single notes from
IDMT-SMT-Bass (two basses, 9 notes each): loudness by pitch band in the first 60 ms and at
200 to 500 ms, punch, and fade. Median pitch-centre of the first 60 ms, real against ours:

| | Real | Ours |
| --- | --- | --- |
| Fingers | 199 Hz | 157 Hz |
| Pick | 293 Hz | 264 Hz |
| Palm muted | 181 Hz | 133 Hz |
| Slap (thumb) | 313 Hz | 392 Hz |
| Pop | 367 Hz | 531 Hz |

Slap and pop are a little brighter than the recordings on purpose: those are straight off the
pickup, and a slap sound usually has treble added. Over a line, the old tone's brightness measured
84 Hz, against 182 for fingers and 660 for slap. The recordings may not be shared (see
[note-model.md](note-model.md)); none of their sound is in the app.

## Tested, and not

- Tests: `bassString.test.ts` (pitch, loudness, order of brightness, fade), `synthTone.test.ts`,
  and marks and instrument in `trackSynth.test.ts`.
- Rendered in Chromium: no clipping with every slider up, and loudness within about 2 dB across Grit.
- Not done: a listen by a bass player, Safari, and speed on an old phone.
- Bends, vibrato and the glide of a slide aren't played. The voice coach's examples
  (`features/coach/data/demo.ts`) still use their own simpler string.

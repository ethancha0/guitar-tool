# Is everything heard together?

Plays a made-up song in the real player, in a real browser, and records what would come out of
the speakers. Then it works out from the sound alone how far the metronome, the synth, the
count-in and a recorded take are from the song. Two minutes, free, no key and no real songs.

```bash
apt-get install -y pulseaudio pulseaudio-utils    # once, Linux only
node scripts/sync-lab/run.mjs
```

It needs Playwright with its Chromium (Claude Code's cloud machines have it) and starts the app
itself. What to add:

- `metronome`, `synth`, `count-in` or `takes`: only those.
- `--slow`: a sound card that is 150 ms behind, like Bluetooth headphones.
- `--url http://localhost:3000`: an app that is running already. Start another checkout's
  `npx next dev` to compare it with this one.
- `--keep <folder>`: also writes what was heard (`.f32`: 48 kHz, two channels of 32-bit floats;
  the left has the song and the app, the right only the app) and what was done when.

Run it after changing `audioClock.ts`, `playbackAudio.ts`, `metronome.ts`, `trackSynth.ts`,
`countIn.ts` or `useTakePlayer.ts`. It ends with an error if something is more than 25 ms out.

## How it can tell

The recording has a 5 ms blip wherever the tab has a note, and the rhythm never repeats, so a few
blips say which moment of the song is being heard. It has them on the left channel only. What the
app adds is on both. The mp3 has a variable bit rate on purpose: browsers then land up to a second
from where they say after a jump, unless the app plays a WAV copy.

## What to expect

Middle of the clicks, ms after the song, Chromium 159:

| | Before (the live version of 2026-12-25) | Now | Now, slow card |
| --- | --- | --- | --- |
| Metronome, after play and three jumps | 17, -23, -162, -52 | 6 to 8 | -8 to -3 |
| Metronome at 75%, 50% | -56, -87 | 1, 5 | -11, -13 |
| Synth, where a note rises fastest | -28, 167 | 15, 17 | 0, 6 |
| The song after its count-in, and at 75% | 273, -87 | 0, 5 | 4, -3 |
| A take with the song, at 100%, 75%, 50% | -368, 233, -334 | 5, 2, 9 | 10, -4, -5 |

A second run can be 10 ms different, and the count-in 20: browsers take 40 to 75 ms to start a
song, and nobody can tell beforehand.

**What it can't tell you:** whether the *map* is right (it makes its own; `align/bench.py` checks
that), how it sounds on a real device, in Safari or in Firefox, or anything about the microphone.
Slowed songs are only right to about 10 ms, because the browser plays some blips twice. "A click as
it starts or jumps" is a known fault (`docs/sync.md`) and isn't judged.

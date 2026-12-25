# The review of the sync rebuild: its own tools

Written to check [docs/sync-handoff.md](../../docs/sync-handoff.md) without leaning on the tools that
came with it. What they found is in [docs/sync-review.md](../../docs/sync-review.md). None of this is
part of the app, and none of it holds a song.

| Tool | Question |
| --- | --- |
| `speaker.py`, `slowed.py` | What do the sync lab's recordings say, read another way? (`run.mjs --keep <folder>`) |
| `own_truth.py`, `reading_error.py` | Is `truth.json` right? From bass pitches and attacks, without the aligner |
| `slakh.py` | How does the aligner do on 20 songs it was never tried on, with right and wrong tabs? |
| `cut_song.py` | With part of the recording missing, are the notes on screen at least the ones played? |
| `decoders.mjs`, `iphone-path.mjs` | Do the aligner and the player hear a file start together? What does `currentTime` mean when the song goes through the audio context? |
| `*.test.ts` | The GitHub job's scripts, Songsterr's repeats: `npx vitest run --config scripts/sync-review/vitest.config.mts` |

Two of the tests in `github-job.test.ts` fail on purpose. They say what should happen, and show red flag 7, which
is still there. The ones with two devices became `features/player/data/twoDevices.test.ts`.

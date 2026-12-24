# The model that hears how a note was played

Trains `public/local-models/bass-technique.json`, read by `features/coach/data/noteModel.ts`.

What it learned from, its weak spots and what to record next, in plain words: `docs/note-model.md`.

**Never commit the recordings or a trained file.** IDMT-SMT-Bass is CC BY-NC-ND 4.0 on
its website: fine to use privately, not to share, nor anything made from it. (The PDF
inside says BY-SA. Follow the stricter one.) This repo is public.

Everything lives in `~/bass-coach-data`, with these scripts copied in:

```
single-notes/data/{PS,ES}/   IDMT-SMT-BASS.zip                 zenodo.org/records/7188892
lines/data/{audio,annotation}/  IDMT-SMT-BASS-SINGLE-TRACKS.zip   zenodo.org/records/7544099
venv/                        Python 3.12: numpy scipy scikit-learn soundfile torch
```

| Step | Command (in `~/bass-coach-data`) |
| --- | --- |
| Prepare | `venv/bin/python prep.py` (7 s) |
| Test on a bass it never heard | `venv/bin/python train.py <1, 2 or 3> <seed> 270`, then `show.py 'out_h*_s1.npz'` and `pick.py` |
| Train on all three | `venv/bin/python train.py 0 1 270` |
| Install | `venv/bin/python export.py net_h0_s1.pt <repo>/public/local-models/bass-technique.json` |
| Score through the app's own code | `lines_json.py`, then `app_lines.mjs` below |

```
BENCH_REPO=<repo> node --no-warnings --experimental-transform-types \
  --import <repo>/scripts/bass-bench/register.mjs <repo>/scripts/bass-model/app_lines.mjs \
  <repo> ~/bass-coach-data/lines/lines.json h1.json
```

Score with the model that held out bass 1 (`export.py net_h1_s1.pt h1.json`): the lines
were played on bass 1, so any other model has heard it. `feat.py` and `noteModel.ts` must
do the same maths; `noteModel.test.ts` checks that with random weights
(`export.py random <out.json> <answers.json>`).

## Results, 22 December 2026 (33,247 weights, 4.5 minutes of training)

| Bass it never heard | Single notes, right out of 7 ways |
| --- | --- |
| Fame | 97.8% |
| Warwick | 93.0% (72% before random tone changes were added to training) |
| Yamaha | 98.2% |

Real lines on the unheard Fame, all 7 ways: 81% of notes. Finger and muted or pick get
mixed up; slaps don't. Through the app's own note detector: **slaps called slaps 94%, up
from 4% with the brightness rule**; other notes wrongly called slaps 0.8%.

All by one player in one studio. Not tried on the owner's bass, a phone or laptop mic, or
bad slaps: the set has only clean ones, so "that was a slap" isn't yet "that was a good one".

## Muting

`venv/bin/python ring_make.py <seed>` writes phrases with notes left ringing to `ring/`;
`ring_score.mjs <repo> ring/ring.json lines/lines.json` (run like `app_lines.mjs`) scores
`features/coach/data/lingering.ts` on them. Results: Muting in `docs/ai-coach.md`.
Bass 3's files for pickup setting 1 are mislabelled by a fret (`pitch_check.py`).

## Tried and dropped, 22 December 2026

On real lines from the unheard bass 1, all 7 ways:

| Recipe | Right |
| --- | --- |
| The one in use, three random starts | 80.9%, 83.1%, 84.1% |
| Plus pitch shifts and distortion (`V2=1`) | 84.0%, 80.2% |
| Three models averaged | 83.8% |

No gain beyond luck, so the single small model stays. More *kinds* of bass would help;
more training on the same three won't.

## Fret buzz: trained on a simulated string, not switched on

No open recordings of buzz were found, so `string_sim.py` solves a string over real frets
and lets it rattle. `train_buzz.py <held-out bass> <seed> <seconds>` adds that rattle to
real notes; `buzz_trap.py <held-out bass>` is the test that matters.

- **First try scored 100% and was worthless.** It also called a simulated string that never
  touches a fret "buzz", 94 to 98% of the time: it had learned "simulated", not "rattle".
- **Second try** learned from those as well. On three unheard basses: rattle found 91 to
  98%, the no-rattle trap called buzz 0 to 6%, clean real notes called buzz 0%. The rule in the
  app misses most quiet buzz (0 to 24%, against 92 to 98%).
- Slaps, pops, dead notes and harmonics are called buzz 4 to 11% of the time.

**Simulated buzz only. Don't let the coach say it until it's checked on real buzz.**
Make the strings with `string_sim.py` first (`buzz/pairs_*.npz`).

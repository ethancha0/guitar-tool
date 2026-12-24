# The note model: what it knows, and what to record

A small trained model that hears *how* one note was played: finger, muted, pick, slap, pop, dead
or harmonic. Written 24 December 2026 from reading the code. **Nothing was retrained or measured
again:** neither the recordings nor the trained file are in the repository, so every score here is
copied from `scripts/bass-model/README.md` (22 December).

## In short

- **It does one job today.** When the tab says "slap" or "pop", it answers whether that note was one.
  It never judges finger, muted, pick, dead or harmonic notes, wrong notes, timing or buzz.
- **It has never been tested on your bass.** All it knows is one player, three basses, one studio.
- **It only runs on a copy of the app that has the trained file**, `public/local-models/bass-technique.json`.
  That file is left out of git because of the recordings' licence, so an app built from the
  repository (Vercel) doesn't have it.
- **The best next step is a recording for testing, not training.** About 10 minutes of playing; the list is below.

## What it is

| | |
| --- | --- |
| Listens to | 15 ms before the pluck to 235 ms after |
| Sees | loudness in 40 pitch bands (30 Hz to 10 kHz) over 43 steps, the loudest set to 1 and 80 dB under it to -1 |
| Size | three small convolution layers and one output layer, 33,247 numbers |
| Answers | seven shares that add up to 1. Slap + pop of 0.5 or more counts as "slapped" (`TECH.slapSure`) |
| Runs | in the browser (`features/coach/data/noteModel.ts`), only on notes written as slap or pop (`analyzeTake.ts`) |

Loudness is taken out on purpose, so it can't tell a weak note from a strong one. Other code does that.

## What it was trained on

- **IDMT-SMT-Bass**, single notes: three basses (Fame, Warwick, Yamaha), three pickup settings each,
  one player, one studio, straight into the interface. Prepared by `prep.py`, 1.1 s per note.
- Seven kinds, each drawn equally often, however many recordings it has. Dead notes and harmonics are
  their own kind however they were plucked. Bends and vibrato count as their plucking kind.
- **Changed at random while training** (`train.py`), so it can't lean on one tone: the note before still
  ringing (60%), the next note coming in or this one stopped early (60%), bass and treble tilts,
  a random tone curve of around 12 dB, a missing band, hiss, and the pluck's time moved by about 6 ms.
- 4.5 minutes of training. The installed file learned from **all three** basses.

The licence (CC BY-NC-ND) forbids sharing the recordings or anything made from them. A model trained
only on your own recordings would have no such limit and could ship with the app.

## How it was scored

| Test | Result | What it means |
| --- | --- | --- |
| Single notes, one bass left out of training | Fame 97.8%, Warwick 93.0%, Yamaha 98.2% | Right out of 7 kinds, on a bass it never heard |
| Real lines (IDMT single tracks) on the left-out Fame | 81% of notes | Finger, muted and pick get mixed up |
| The same lines through the app's own note detector | 94% of slaps called slaps; 0.8% of other notes called slaps | The one that matters: it's the job it does |
| The simple brightness rule, same lines | 4% of slaps called slaps | Without the file the app uses this only to recognise a slap, never to fault one |

`noteModel.test.ts` checks that the browser does the same maths as Python, with random weights. It
says nothing about how well it hears.

## Weak spots

**In the scores**

1. **The installed file has no score.** The scores come from three models that each left a bass out.
   The one in use heard all three, so there was no bass left to test it on. It's probably at
   least as good, but nobody has measured it.
2. **The "never heard" basses did help choose the recipe.** The random tone change was kept because it took
   the Warwick from 72% to 93%. Expect less on a bass that had no say.
3. **Same player, room and equipment throughout**, so "a bass it never heard" is still hands it has heard.
4. **94% is of the slaps the note detector found.** Slaps it missed aren't counted, and the README
   doesn't say how many there were, or how many slaps the test had.
5. **Luck is a point or two.** Three random starts gave 80.9, 83.1 and 84.1% on the lines. The
   per-bass scores are one start each. Training stops by the clock, so a faster computer
   trains a different model.

**In what it can hear**

6. **Only good slaps.** A thumb left on the string, a soft slap or a clank isn't in the set. "That was a
   slap" doesn't mean "that was a good slap", and a poor slap may be called anything.
7. **Always a clean, direct signal.** Clipping, an amp, a phone or laptop mic, and Clean bass are
   untested. Some of your clips from 23 December were clipped.
8. **Fast notes.** It needs 235 ms. At 100 bpm a sixteenth is 150 ms, so the next note is in the picture.
   Training copied that, but no score is split by speed.
9. **Other basses:** five strings, fretless, flat strings, down-tuned. Untested.
10. **"How sure" isn't a real chance.** All seven kinds were made equally common, which they aren't in music.
    0.5 is only a cut-off that worked on those lines.

**Buzz is a separate experiment and isn't in the app.** `train_buzz.py` learned from rattle computed by a
simulated string. It scored 91 to 98%, on simulated buzz only. The first version scored 100% by
learning "simulated" instead of "buzz". What the app uses is a rule about the pitch (`fretBuzz.ts`),
which found 23 of 44 buzzing notes on your bass.

## What to record

**Setup, the same for every file:** your bass straight into the interface, Clean bass off, saved as
WAV, played at your normal strength. Turn the input down until your hardest slap stays well under
the red, then don't touch it again. Keep the files **outside the repository** (it's public), in `~/bass-clips`.

**The pattern:** click at 60, one note every two beats, let it ring about a second, then stop it.
Strings in order E, A, D, G; on each, frets 0, 3, 5, 7, 12. That's 20 notes. Play it twice per
file: 40 notes, 80 seconds. Say nothing while recording. If you fluff a note, carry on and write down which.

**First: the test (about 10 minutes of playing).** Never train on these.

| # | File | How |
| --- | --- | --- |
| 1 | `finger.wav` | The pattern, plain fingers |
| 2 | `slap.wav` | The pattern, thumb, your best clean slaps |
| 3 | `pop.wav` | D and G strings only, frets 3, 5, 7, 9, 12, four times |
| 4 | `slap-stuck.wav` | The pattern, pushing the thumb into the string and leaving it there |
| 5 | `slap-soft.wav` | The pattern, thumb too gentle, no snap |
| 6 | `fretted-clean.wav` | Frets 1 to 10 on every string, pressed properly |
| 7 | `buzz.wav` | The same 40 notes, pressed too lightly or too far behind the fret, **so that you hear every one buzz** |
| 8 | `line-slap.wav`, `line-finger.wav` | One line you know with slaps and pops, and one with fingers, each at a slow and a normal tempo. Send the tab with it |

If you only have five minutes: 1, 2, 6 and 7. They answer "does it know my slaps from my plucks" and
give the first marked buzz, which is what's missing most.

Write down the pickup setting, the strings, and any note that didn't go as planned.
With 40 notes, a score of 90% is good to about 9 points either way; 100 notes make it about 6.

**Later, for training:** the same files on **another day**, with other tone and pickup settings, plus:

| File | How |
| --- | --- |
| `muted.wav` | The pattern, palm resting on the strings |
| `dead.wav` | The pattern, fretting hand only touching the string: a thud, no note |
| `harmonic.wav` | Frets 5, 7 and 12 on every string, three times |
| `pick.wav` | The pattern, only if you use one |

A second bass, or a friend playing yours, is worth more than another hour of the same: every weak
spot above is about *variety*, and training longer on the same three basses was tried and gained nothing.

**What happens with them**

1. The test files go through the app's own detector and the model as it is
   (as `app_lines.mjs` does for the studio lines). That gives the first real numbers for your bass.
2. If slaps are found at least 9 times in 10 and plucks are called slaps at most 1 time in 50, leave it alone.
3. If not, add the training-day files as a fourth bass and train again. The test-day files decide
   whether it got better.
4. `buzz.wav` and `fretted-clean.wav` go through `scripts/bass-clips` first. If the simulated buzz model does
   well on them it can be considered; until then it stays out.

Still to be written for this: a script that cuts these files into notes, with the kind taken from the
file name, in the form `prep.py` makes.

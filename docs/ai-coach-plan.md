# Making the voice coach the best there is

Written 22 December 2026. Where `/coach` is going and why. How it works today:
[ai-coach.md](ai-coach.md). Known holes: [ai-coach-audit.md](ai-coach-audit.md).

## What "best" means here

Nobody can prove no better coach exists, so these are the tests it has to pass.
Until a row is measured, don't claim it.

| Test | Bar | Now |
| --- | --- | --- |
| Last note to the coach's voice | under 1 s | 1.2 to 2.7 s to the first words with real Claude, plus the voice |
| Question to the coach's voice | under 1.2 s | words in 1.2 to 1.6 s with real Claude, plus the voice |
| Right notes named, real bass | 98% | 52 of 52 single notes, frets 0 to 12, one raw clip (23 Dec). Not measured in fast lines or slaps |
| Biggest problem picked the same as a bass teacher | 85% of takes | not measured |
| Finger and fret read from the camera | 90%, and silent when unsure | not measured; switched off since 23 Dec |
| Players better at the same exercise a week later | clearly more than with a plain metronome | not measured |

Yardstick for the camera: a 2025 bass research system with a fixed front camera got
81% of notes right **from the sound**, and 77% of finger positions on seven videos where
the bass was held still. So it says little about a moving bass. It had to guess what was played. We
set the exercise, so we know what to look for, and that is our biggest advantage.

## The main decision: we measure, Claude teaches

Don't hand the sound to a general AI model and ask how it was. On MuSP-Bench (August
2026, classical music) models did poorly when they listened to a performance: 14% on the
questions about it. (This file used to set that against 66% for reading the notes as text.
That was a different model; the same one is reported at 16%, so reading alone doesn't help
much either. The paper couldn't be re-read to check on 23 Dec.) What does hold: our
measurements can also be tested, and don't change from one day to the next.

So: small models of our own on the player's machine turn sound and video into facts.
Claude turns facts into teaching.

## Five things to build

### 1. A voice that feels like a person
- One open connection for the whole session, so the tone carries across sentences.
  Try **Cartesia Sonic** first: its documentation has shared context between
  sentences, a real cancel message, word timings, and short-lived browser keys.
  ElevenLabs Flash is the other one to try; it measured faster in two published
  tests, but its docs show no cancel. Pick by ear and by our own timer.
- Keep GPT-Live only if one real session shows it speaks after a take (audit item 5).
- Needs: a Cartesia key, and an ElevenLabs one to compare.

### 2. It shows you, and plays you back (built 22 Dec 2026)
The thing apps don't do and every teacher does.
- `play_example`: the coach plays the line on the app's own bass sound, slowly, with
  the tab moving. "Listen first."
- `replay`: it plays *your* take from the buffer, the exact spot: "Hear that? Bar two,
  third note." Then the right version straight after. Audio never leaves the machine.
- Needs: nothing new. `TrackSynth` and the 75 s buffer are already here.

### 3. Better ears
- Now: use what exists. Note length, evenness, and change since the last take.
- Then a small trained model for what rules do badly: finger, pick, slap, pop, mute,
  dead note, buzz, string noise. Trained in Python, run in the browser (ONNX).
- **First version built 22 Dec 2026** from IDMT-SMT-Bass (5,306 recordings, three
  basses). Through the app's own detector, on real lines from a bass it never heard, it
  calls 94% of slaps slaps; the old rule managed 4%. Other notes wrongly called slaps:
  0.8%. Results and how to retrain: `scripts/bass-model/README.md`.
- Used only for slap and pop exercises so far. It also knows muted, dead, pick and
  harmonic, good enough to use next: dead notes 79% found with 0.1% false alarms.
- **Nothing from that set may be shared.** Its website says CC BY-NC-ND 4.0: private,
  non-commercial use only (the owner says the app is for personal use). This GitHub repo
  is public, so the recordings and the trained file stay out of git and out of any
  public deployment. If the app is ever opened to others, retrain without it.
- The set has only *clean* notes. Buzz, clank, a missed slap and a half-pressed note need
  about 10 minutes of the owner's own bass, played wrong on purpose.
- Swapping the pitch detector isn't worth it yet. SwiftF0 and fnaught are small enough
  for the browser but start at 46.9 Hz, and low E is 41.2 Hz.
- Laptop mic: ignore the bass while the coach talks, and tell speech from bass by how
  steady the pitch is. Until that works, the interface is required.

### 4. Real eyes
- **Find the frets by itself.** The neck dots plus the fixed spacing of frets place
  every fret; the bass paper did it with plain image processing. Repeat it as the bass
  moves. This replaces the two-point calibration, the weakest part today.
- Judge both hands: plucking-hand wrist and alternating fingers as well as fretting.
- Keep stills from *during* the take, cropped to the hand, and give Claude a
  `look_at_camera` tool so it decides when to look.
- Optional: a phone as a second camera, close to the hand.
- Check against 200 hand-labelled stills before the coach may mention a finger.

### 5. A teacher's memory and plan
- First session: level, goal, favourite songs, then three short tests.
- Each session: one line on last time, a warm-up, one skill, then a song that uses it.
- Bring old weak spots back after a day, three days, a week.
- Save feedback for the end of a take. The research we found is mixed but leans one
  way: help during playing improves that attempt more than what's kept later.

## Order

| Stage | What | Needs from the owner | Status |
| --- | --- | --- | --- |
| 0 | Early speech, kept count-ins, no lost turns, caching, lag timer | nothing | **Built 22 Dec 2026** |
| 1 | Example, replay, compare takes, simple screen, stills from the take, note length, last lesson | nothing | **Built 22 Dec 2026.** Left: look tool |
| 2 | The new voice, chosen by a side-by-side test | keys | |
| 3 | Lesson plan and memory | level and goals | **Songs built 23 Dec 2026:** goal, plan, progress per bar, notes. Left: spacing old weak spots, plans without a song |
| 4 | Automatic frets, both hands, labelled test stills | a few videos of playing | |
| 5 | Trained sound model, then tuned on the owner's bass | 10 minutes of recordings | **First version built 22 Dec 2026** (slap and pop) |
| 6 | A bass teacher scores 50 takes without seeing the coach's answer | a teacher | |

Stages 1 to 3 change how it feels. Stages 4 to 6 are what make it hard to copy.
No other programming language is needed in the app: Python only for training.

## The core, in one picture

```
bass  -> note detector -> right note? on time?        \
      -> small sound model -> slapped, popped, muted?  |
      -> lingering check -> what's still ringing?      |-> facts -> Claude Sonnet 5.6 -> one
camera -> Google's hand tracker -> finger positions    |            short sentence -> voice
      -> a few stills of your hands -> Claude Opus    /             + show / replay / next
```

Our model listens; it doesn't watch. The camera side is Google's tracker plus Claude
looking at stills.

## Every way we know to make it better

Best first. The top one matters more than all the others together.

1. **The owner's own playing, mistakes included.** About 10 minutes: clean notes, fret
   buzz, half-pressed notes, strings left ringing, missed slaps, bad slaps, each kind in
   its own clip. Every score so far is from other people's clean basses.
2. **Video of the owner playing**, both hands in view, to test the hand checks and find
   frets automatically (audit 22). The hand limits are still guesses.
3. **Turn on the natural voice** (audit 1), then compare voices by ear.
4. **Buzz model:** trained, waiting for real buzz to test on. See `scripts/bass-model/README.md`.
5. **Dead notes from the sound model:** 93% found, 0.4% false on one unheard bass.
6. **Say the obvious verdict at once** (audit 10) and let Claude work out what's next.
7. **Bring old weak spots back** after a day, three days, a week.
8. **A second opinion after the lesson:** MuScriptor, an open 2026 transcription model
   (non-commercial), could re-check a recording offline.
9. **A bass teacher marks 50 takes** without seeing the coach's answer.

**Which Claude.** Sonnet 5.6 for talking: tested, faster, follows the rules better, same
price. Try Opus 5.6 for hand pictures once there are real ones. A bigger context window
wouldn't help: a lesson is short, and trimmed history keeps it fast.

## Data on bad playing: what's out there

Searched 22 December 2026. **No open set found has beginner mistakes on bass labelled**, and
no open model for bass technique either. So we make our own (the first item above).

| Set | Use to us |
| --- | --- |
| [Guitar-TECHS](https://zenodo.org/records/14963133), [EG-IPT](https://zenodo.org/records/15205644), [AG-PT-set](https://zenodo.org/records/10159492) | Guitar techniques, played well, CC BY. Practice material for a bigger model |
| [CROCUS](https://zenodo.org/records/17147925) | Teachers' written comments on 84 guitar performances, in Japanese. Good for checking that Claude notices what teachers notice; its page says no changed copies |
| Synthetic mistakes | What recent error-detection papers (Polytune, LadderSym) did too. Our ringing and buzz sets work this way |

## Rivals

Yousician is the main one that covers bass: it listens for pitch and timing as you
play. None of the products found had a talking coach that also watches your hands.
That search was short and mostly vendor pages, so check again before saying it publicly.

## Sources

[MuSP-Bench](https://arxiv.org/html/2608.28212v3) ·
[Bass fingering from video, UIST 2025](https://ixlab.cau.ac.kr/papers/bassguitar-uist25poster.pdf) ·
[IDMT-SMT-Bass](https://idmt.fraunhofer.de/en/publications/datasets/bass.html) ·
[SwiftF0](https://arxiv.org/abs/2508.18440) · [fnaught](https://huggingface.co/mnaoizyyy/fnaught) ·
[Cartesia](https://docs.cartesia.ai/api-reference/tts/websocket) ·
[ElevenLabs](https://elevenlabs.io/docs/api-reference/text-to-speech/v-1-text-to-speech-voice-id-stream-input) ·
[Voice speed: Cekura](https://www.cekura.ai/blogs/elevenlabs-vs-cartesia), [Coval](https://www.coval.ai/blog/benchmarks) ·
[Feedback timing](https://www.vocology.utah.edu/_resources/documents/taking_a_beat_maxfield.pdf), [review](https://pmc.ncbi.nlm.nih.gov/articles/PMC5486555) ·
[Yousician bass](https://yousician.com/bass)

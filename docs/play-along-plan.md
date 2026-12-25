# Play along: fix and feature plan

From the audit on 2026-12-14. Phases run in order: scoring has to be trustworthy
before new features are worth adding. Each numbered item is its own commit with
its own tests.

**Evidence so far:** synthetic bass signals, scoring simulations, and the
`monster` fixture in the browser. Nothing has been tested with a real bass yet;
step 1.1 changes that.

**Status:** phase 1 is built, with tests, and on `main`. It was checked in the
browser with a simulated bass. Still open: the real recording in 1.1, and the
check with the bass at the end of the phase.

Built differently from the plan below:

- **1.1:** the floor now rises only after 1.5 s without a pluck, up to 0.006.
  Quick re-plucks are spotted by the sharpness of the attack, not its loudness,
  which had made a ringing low B read as many plucks. Soft, fully connected
  notes 0.15 s apart are still only about half to three quarters heard.
- **1.1, replaced (Dec 2026):** the detector was rewritten and no longer has a
  loudness floor or gate, so 1.1's plan below is history. How it works now and
  how well: [ai-coach.md](ai-coach.md#the-ears-how-good-they-are).
- **1.5:** two more false misses turned up and are fixed: each pass counted the
  note just before the loop, and the first note of the bar after it.
- **2.1b and 2.2 (Dec 2026), built:** the synth follows a settled `AudioClock`
  (`TrackSynth.attach`). In the player, two songs: within 3 ms once settled. A
  loop's first note was 0-3 ms off in the middle case and 40 ms at worst nine
  times in ten; it was missing on 4 of 60 wraps, on a test machine that reports
  jumps up to 0.17 s late. That went by scheduled times. At the speakers it was still
  the output's delay late, 30-40 ms in Chromium, which it now starts early by.

## Phase 1: make scoring trustworthy

### 1.1 Hear connected notes

- **Problem:** the noise-floor estimate rises toward the level of the playing,
  and the gate is four times that estimate, so plucks stop registering when
  notes ring into each other. Heard 12-30 of 40 with 30 ms gaps between notes.
- **Where:** `pluckDetector.ts`, the `this.floor` update in `onHop`.
- **Fix:** cap how far the floor can rise. A cap of 0.003 heard 40 of 40 in the
  same test. Very fast, fully connected notes (0.15 s apart, 10 ms gap, soft
  attack) still only reached 21-25 of 40, so look at the onset ratio after this.
- **Real signal:** record about 30 s through the interface (ringing eighths,
  muted eighths, a quiet passage, silence) and keep it as a test fixture. Choose
  the cap from that recording; 0.003 is only a starting point.
- **Done when:** every pluck in the 30 ms gap cases is heard, the real clip's
  plucks are found with no false ones in silence, and existing tests pass.

### 1.2 Stop one stray pluck shifting the rest

- **Problem:** a pluck takes the nearest *unjudged* note, and that verdict is
  final. One stray claims the next note, whose real pluck then claims the one
  after, and so on: 52 "early" notes from one stray on the default settings.
- **Where:** `playAlongSession.ts`, `pluck()`.
- **Fix:** each note owns only the time up to halfway to its neighbours, and the
  closest pluck inside that span wins, even if an earlier one was already
  counted. Extras are ignored. Simulated across four timing windows and three
  note speeds: one stray costs nothing, one skipped note costs one miss.
- **Watch for:**
  - A verdict can now improve after it is shown, so early ones stay provisional
    until the span closes. Marks can update live; the stop-early monitor should
    only see final verdicts.
  - With an unmeasured input delay longer than half the gap between notes, plucks
    land on the wrong note. Prompt for **Timing > Measure** when none is saved.
  - In "Timing and notes" mode, a right note should still beat a closer wrong one.
- **Done when:** the simulations above are unit tests and pass.

### 1.3 Account for muted "x" notes

- **Problem:** dead notes are dropped during extraction, so playing one as
  written looks like a stray pluck.
- **Where:** `extractTrackTab` in `trackSynth.ts`, then `usePlayAlong.ts`.
- **Fix:** keep them, flagged as dead. Score them on timing only, in both modes,
  and give the synth a short muted thud. Check that Practice mode's chart, which
  may share this extraction, does not change by accident.
- **Done when:** a bar of alternating notes and x's scores fully when played right.

### 1.4 Follow swing

- **Problem:** extraction uses the written position, so scoring and the synth
  play swing songs straight.
- **Where:** `extractTrackTab` in `trackSynth.ts`.
- **Fix:** use the start times in alphaTab's `tickLookup`, which already include
  swing. Confirmed on a triplet-eighth example: the offbeat moves from tick 480
  to 640. Use swung lengths as well.
- **Done when:** a swing test passes and straight songs are unchanged.

### 1.5 Finish loop passes when count-in is on

- **Problem:** the count-in pauses the recording before the loop rewinds, and
  the wrap check requires it to be playing. The pass is treated as a manual seek,
  so there is no "Last pass", speed-up, loop tip or delayed stop.
- **Where:** `onSeeked` in `usePlayAlong.ts`; `playerFinishedRef` in
  `AlphaTabPlayer.tsx`.
- **Fix:** have the player tell the hook that a loop wrapped, instead of guessing
  from the seek. Also drop plucks from before the wrap that are reported after
  it, which can currently claim the loop's first note.
- **Done when:** loop passes are recorded the same way with count-in on and off.

**Check with the bass before phase 2:** play one section ringing, muted, and
looped with count-in. Misses should match what you actually missed.

## Phase 2: smooth out playback

| Item | Fix | Done when |
| --- | --- | --- |
| 2.1 Loop hiccup: about 45 ms per wrap at 100%, 80 ms at 70% | Start the rewind early by the measured overshoot and seek time | Under 15 ms on average. If seeking can't get there, decide whether to loop from decoded audio |
| 2.1b Synth plays about 50 ms ahead of the recording | `TrackSynth` still anchors on the position read when playback starts. Use a settled `AudioClock` anchor, as scoring now does (see take-recording-plan.md) | Synth and recording within 10 ms after 20 starts and seeks |
| 2.2 First loop note cut or missing on the synth | Don't skip notes that started within the last ~50 ms when re-anchoring, and ignore repeat events that barely move the clock | The first note sounds on 20 of 20 wraps |
| 2.3 Tied notes end early | Extend the first note to the end of its tie | A note tied across a bar sounds full length |
| 2.4 Speed stops at 100% | Let the + button and key reach 200%; `percentToSpeed` caps at 100 by default | + goes from 100% to 105% |
| 2.5 Opens on the wrong track | Use `pickBassTrackIndex` when no track was saved for the song | A new import opens on the bass |
| 2.6 Lint doesn't run | Move `.eslintrc.json` to an `eslint.config` file and update the script | `npm run lint` finishes |

## Phase 3: features

1. **Synth tones.** Built 25 December 2026, see [bass-synth.md](bass-synth.md).
   The octave-up switch isn't.
2. **Metronome during the song.** Clicks follow the sync map, so they track the
   recording's real tempo. `scheduleClicks` already exists for the sync debug
   page. Needs its own volume and an accented first beat.
3. **Turn down the recording's bass.** A low-cut filter on the recording. It also
   thins the kick drum. The recording must be routed through Web Audio, as iOS
   already does, so check that this doesn't change the measured input delay.
4. **Saved practice spots.** Remember speed and named loops per song.
5. **Pitch shift.** Move the recording, synth and expected notes by semitones.
   Last because it is the largest: the browser can't shift pitch on its own, so
   it needs an audio library, and the delay that adds must be corrected for.

## Not covered

- Alignment quality on new songs. See `sync-audit-3.md` for the last measurements.
- Bends, slides and vibrato on the synth.

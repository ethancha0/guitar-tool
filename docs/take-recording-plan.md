# Take recording and sound feedback: plan

Written 2026-12-14. Record your bass while you play along, hear any note back,
and give the coach measurements of how it sounded.

**Status:** steps 1 and 2 are built (2026-12-15). Steps 3 and 4 were built on
2026-12-17 as part of [practice-feedback.md](practice-feedback.md), differently
from the plan below; see that file. Still to do: the real bass recordings, and
tuning the thresholds against them. Steps 5 and 6 are not built.

Where 3 and 4 differ from this plan:

- Volume is compared with the take's median note, not per string.
- Each note gets a green / yellow / red grade, drawn in the Target boxes view.
  Tapping a note there replaces the "3 standout notes" links on the coach card.
- The coach waits up to 2.5 s for the numbers instead of giving up after 300 ms,
  because a take is only handed over 1 s after stopping.
- Overload is "any sample at full scale", reported first as a gain tip.

## What is built

| File (`features/player/data/playAlong/`) | Job |
| --- | --- |
| `takeRecorder.ts` | Keeps the samples and links them to the song |
| `takes.ts` | Joins a recording with its note results, and picks the moment to play for a note |
| `useTakePlayer.ts` | Plays takes back |
| `wav.ts` | Writes WAV files |
| `../../components/playAlong/TakeReview.tsx` | The review bar |

Rules the code depends on:

- **One clock.** Takes use the same position measurements as the scoring
  (`AudioClock`'s `onAnchor`). A second way of measuring would drift from the marks.
- **A position read when playback starts is wrong.** Chromium reports "playing"
  30-80 ms before the sound moves, by a different amount each time. `AudioClock` with
  `settle: true` measures again 0.15-0.35 s later. Scoring, calibration and Review take
  must all use it, or they disagree. Delays saved with the old clock included that error,
  so they are dropped (`latencyClock` in `playAlongSettings.ts`) and measured again.
- **Go by what is heard.** A sound started on the audio context comes out later than the
  recording does, by the output's delay, and Chromium plays a slowed song a little past
  the position it reports. `AudioClock`'s position is what is heard. `forSounds()` gives
  it for scheduling something along with the song, as `useTakePlayer` does with a take.
- **What you play at song position M is in the samples one input delay later.** The
  delay is saved with the take, so measuring it again later doesn't shift old takes.
- **A take ends on `seeking`, not `seeked`,** so a jump never lands inside one.
- **Results are copied when a take ends,** because the next loop pass clears them.
- **A take is handed over 1 s after playback stops,** to catch the delay and the last
  note ringing. It also has 0.5 s from before the start, for an early first note.
- **Review never touches the player's `<audio>` element.** That would move the score
  and start scoring.
- A slowed-down take can't line up with the song, so its WAV is saved as played.

Checked in the browser with a simulated bass that follows the song's sound: plays,
loops with and without a count-in, and 70% speed all put the bass within about 15 ms of
the song in "With the song"; the WAV was checked at full speed. Before the clock fix it was 37 ms off.
That went by the position the browser reports. At a virtual sound card (December 2026),
made-up takes come 8-9 ms after the song at full speed and 1-3 ms at 75%, and 18 ms before
it at 50%. Until then they came 41, 60 and 63 ms after it.
**Not checked:** a real bass, Safari, or a WAV opened in GarageBand.

Differs from the plan below: closing Play Along keeps the takes, and only a new song
or part clears them. They are lost on reload (step 6).

## How it works

1. Play Along keeps your bass audio as you play. It already receives every
   sample to detect plucks, then throws them away.
2. When you stop, **Review take** opens. Tap a marked note to hear that moment.
3. The app measures each note: how hard, how long, how clean.
4. Those numbers join the report the coach already gets.

Claude's API takes text and images, not sound, so the app does the listening and
Claude does the explaining. **The audio never leaves your device**; only numbers
are sent.

## Steps

Each step is its own commit with its own tests. Steps 1 and 2 are useful without
the rest.

### 1. Keep the take

- **New `takeRecorder.ts`** (no browser code, so it can be tested): collects the
  samples as 16-bit mono, about 6 MB a minute. If the input skips, it fills the
  gap with silence so later notes stay in place.
- **Link sound to song:** each time playback starts, seeks or changes speed, save
  a marker with the audio clock time, song position and speed. From those, any
  note can be found in the take, after subtracting the measured input delay.
- **`bassInput.ts`:** add an `onSamples` listener next to `onPluck`.
- **`usePlayAlong.ts`:** start a take on play. End it on pause, stop, song end,
  a manual seek, or a loop wrap. Save a copy of the note results with it, because the
  live marks are cleared when a new loop pass starts.
- **Limits:** keep the last 3 takes in memory, and stop recording at 10 minutes.
- **Done when:** in a test with clicks at known times, every click is found within
  5 ms, including at 70% speed, after a speed change, and on each loop pass.

### 2. Review take

- **Where:** a **Review take** button on the Play Along strip. It also appears
  after an ordinary pause, when no coach card shows.
- **Tap a note** to hear from 0.3 s before it to 0.5 s after. A missed note plays
  the moment it was due, which shows whether you skipped it or the app failed to
  hear it.
- **Compare:** switch between your bass, your bass with the song, and the written
  note on the synth.
- **Song playback uses its own `<audio>` element.** Using the player's would start
  scoring again.
- **Scoring stays off during review**, or the input would hear the playback.
- **Marks become tappable only in review.** They ignore clicks today so you can
  drag a loop on the score, and that must keep working.
- **Download WAV:** a full-speed take is padded to start at 0:00 of the song, so
  it lines up with the same recording in GarageBand.
- **Done when:** you can tap any marked note and hear the right moment, with
  count-in on and off, and the WAV lines up in GarageBand.

**Stop here and record with the real bass.** We need:

| Clip | Length | Used for |
| --- | --- | --- |
| The section where bars 9, 11, 13 and 17 were marked missed | 1 take | Finding out whether those misses are real |
| Ringing eighths, muted eighths, quiet playing, silence | 30 s | The real-bass test still open in `play-along-plan.md`, 1.1 |
| The same line soft, normal and hard | 3 × 15 s | Step 3 |
| Clean notes, then the same notes buzzing on purpose, on each string | 2 × 30 s | Step 5 |

If the first two show a detection bug, fix it before step 3. Sound feedback on
wrongly matched notes would be wrong too.

### 3. Measure each note

New `takeAnalysis.ts`: takes the samples, notes and results, returns numbers.

| Measure | How | What you'd see |
| --- | --- | --- |
| **Strength** | Loudness just after the pluck, compared with your other notes on that string | "Bars 5-6 are much louder than the rest" |
| **Evenness** | How much strength varies over the take | "Your eighths alternate loud and soft" |
| **Length** | When the note fades or the next starts, against its written length at that speed | "You cut the long notes short" |
| **Overload** | Samples at the maximum level | "Turn your interface's gain down" |

- **"Too hard" is relative.** Gain changes the level, so the app compares notes
  within one take and never scores absolute loudness.
- **Skip what can't be measured:** missed notes, notes too close together, and
  muted notes' length. With fewer than 8 usable notes, report nothing.
- **Microphones:** the song leaks in and spoils these numbers. If the level
  between notes is within 20 dB of the notes, hide strength and length and say why.
- **Done when:** soft, normal and hard passages in the real clips are told apart,
  and even playing isn't called uneven.

### 4. Tell the coach

- **`report.ts`:** add an optional `sound` section (overall numbers and at most 12
  standout notes) and check it on the server like the rest of the report.
- **`coach.ts`:** add a "touch" focus with local tips, so it works without Claude.
  Wrong notes, misses and timing still come first.
- **`prompts.ts`:** explain the numbers, and that they are measurements, not
  something Claude heard. Update the tip and the chat.
- **Timing:** measure before the coach is asked. If it takes over 300 ms, send the
  report without `sound`.
- **Note links:** the coach card lists up to 3 standout notes you can tap to hear.
  The app picks them, not Claude.
- **Done when:** an uneven take gets a tip naming the right bars, an even take gets
  no sound complaint, and reports without `sound` still work.

### 5. Fret buzz (experiment)

- **Idea:** buzz adds high-pitched rattle that lasts after the pluck. Compare each
  note with your own clean notes on the same string.
- **Risk:** hard plucks, slap, new strings and a bright tone look similar. This may
  not work well enough to ship.
- **Test:** tune it on half of the buzz clips and check it on the other half.
- **Ship only if** at least 9 of 10 flagged notes really buzz. Label it "possible
  buzz" with a tap to hear it. Otherwise, drop it.

### 6. Save takes (optional)

Keep chosen takes after a reload, per song, to compare this week with last week.
Use a separate on-device database, since changing the existing one could lock out
open tabs. Deleting a song must delete its takes.

## Order and size

| Step | Size | Needs |
| --- | --- | --- |
| 1. Keep the take | Medium | |
| 2. Review take | Large | 1 |
| Real bass recordings | You, about 15 minutes | 2 |
| 3. Measure each note | Medium | Recordings |
| 4. Tell the coach | Medium | 3 |
| 5. Fret buzz | Uncertain | Recordings |
| 6. Save takes | Small | 2 |

## Biggest risks

- **Wrong moment plays back.** Everything depends on the link between sound and
  song, so step 1 tests it first. A wrong input delay shifts every note equally:
  ask for **Timing > Measure** when none is saved.
- **Slow phones.** Recording adds work while you play. Check on an older phone that
  the score still scrolls smoothly and no plucks are lost.
- **Bad advice.** A wrong "you plucked too hard" is worse than none, so every sound
  comment can be checked by tapping the note.

## Not included

- Sending audio to Claude or any other service.
- Judging overall tone, or telling which finger you used.
- Multitrack recording or editing. GarageBand stays the tool for the final cover.

# Practice feedback: metronome, drills, sound grades, progress

Built from the "Fretly practice feedback and metronome plan" (2026-12-17). The
plan has seven milestones; 1–6 are built here. Milestone 7 (grading takes
recorded without the click, against a reference cover) is not.

Much of the plan already existed as Play Along: timing per note, takes, the
coach. This work reuses those pieces instead of building a second pipeline. Read
[play-along-plan.md](play-along-plan.md) and
[take-recording-plan.md](take-recording-plan.md) first.

## 1. Metronome during the song

| File | Job |
| --- | --- |
| `features/player/data/metronome.ts` | Click grid from the score's beats, the BPM the player hears, and `SongMetronome`, which schedules the clicks |
| `features/player/data/clickTrack.ts` | `scheduleClick`: one tick. Accent on beat 1, a softer and lower "offbeat" tick for 8ths |
| `features/player/components/Mixer.tsx` | Metronome switch, 8th-note switch, click volume, and the BPM next to Speed |
| `features/library/data/songStore.ts` | `getMetronome` / `setMetronome`, saved globally like the count-in |

Rules the code depends on:

- **Beats come from the score, time from the recording.** `buildClickGrid` uses
  `BarTimeline.beatSec`; `SongMetronome` maps each beat through the sync map, so
  the clicks follow the band's real tempo, like the cursor and the synth.
- **Position from a settled `AudioClock`**, the one scoring and the synth use. A
  position read as playback starts runs 50 ms or more ahead. Clicks are scheduled from
  its `forSounds()`, because they take the output's delay to come out and the recording
  doesn't. Without that they came 36-57 ms late at the speakers.
- **Scheduled on the audio clock, topped up by a timer.** The timer never decides
  when a click sounds. The queue runs 1 s ahead so a throttled background tab still
  clicks, and every seek, pause, speed change or refined position cancels the queue
  and builds it again.
- **No clicks past the end of a loop.** The rewind comes a moment after the loop
  end, so the player would hear a stray click from the next bar.
- **The count-in is separate** (`countIn.ts`). With both on, the count-in plays,
  then the song starts and the metronome carries on from beat 1. The song is started
  60 ms before that beat (`SONG_START_SEC`), which is what it takes to be heard.
- **What counts as a click** is decided by `meterOf` in `counting.ts`, which the
  counting line uses too, so what you read is what you hear. The click is the
  time signature's bottom number (a quarter in 4/4, a half in 2/2), except in
  6/8, 9/8 and 12/8: there it is every third 8th, and "8th notes too" adds the
  two in between ("1 & a 2 & a"). Six equal clicks in 6/8 fight the feel.
- **Swing:** when the score marks a triplet feel on 8ths (alphaTab's
  `tripletFeel`, read in `scoreTimeline.ts`), the "and" click falls two-thirds
  of the way through the beat instead of halfway (`andAtFromTripletFeel`). A
  file without that marking is clicked straight; YouTube imports usually lack it.
- **"% of song speed"** is the existing Speed slider. The BPM shown beside it is
  the recording's tempo at the playhead times the speed (`heardBpm`), so it is what
  the player hears, not the tab's written tempo.

Not done: the BPM beside Speed counts every beat in `beatSec`, so in 6/8 it
reads in 8ths, three times the click rate. A metronome without a recording (tab-only songs have no clock to follow).
Drills have their own click; see below.

**Microphones:** with a mic rather than an interface, the click leaks into the
input. Play Along was built for an interface; headphones avoid it.

Tested: `metronome.test.ts` (grid, accents, 8ths, 6/8, swing, a time-signature
change, BPM through a map and at a speed). Not tested: the scheduler against a
real `<audio>` element, or a real swung or 6/8 song (none in the library yet).

### Reading the rhythm: stems under the tab and the counting line

So a beginner can tell when to pluck, when to wait, and when two notes share a
click.

| File | Job |
| --- | --- |
| `features/player/components/AlphaTabPlayer.tsx` | `notation.rhythmMode: ShowWithBars`, and room under each line (`SYSTEM_PADDING_WITH_COUNTS`) |
| `features/player/data/counting.ts` | `meterOf`, `countSlots` (the labels), `placeTicks` (x positions), `thinCrowded` |
| `features/player/components/CountingOverlay.tsx` | Reads alphaTab's layout and draws the counts |
| `features/player/components/Mixer.tsx`, `songStore.ts` | "Count under the tab" switch, `learn-bass.show-counts`, on by default |

- **Stems and beams under the tab, always.** alphaTab's default ("Automatic")
  hides them whenever the file has a standard staff, even when tab-only hides
  that staff, so tab-only showed rests but no note lengths. "ShowWithBars"
  joins the notes that share a beat, so two 8ths under one click read as a
  pair. "ShowWithBeams" was tried: it flagged every 8th on its own.
- **The counting line** sits under each line of music: "1 & 2 & 3 & 4 &", bold
  where a note is plucked and faint elsewhere, so the gaps read as "wait". A
  16th adds "e" or "a", a triplet "trip" and "let" (and drops that beat's "&"),
  but only where a note is. Tied notes and grace notes are not plucks.
- **Positions come from alphaTab's bounds lookup** (`core.includeNoteBounds`,
  already on for play-along marks). Each drawn beat, rests included, pins its
  tick to an x; counts between are interpolated, and the bar's right edge pins
  the end. A bar of rests is spread evenly, since alphaTab bunches rests.
  `BarBounds.bar` is unset in alphaTab 1.8, so the bar comes from a beat.
- **Crowding:** alphaTab gives rests little room. A faint "&" closer than about
  one character to a neighbour is dropped; beat numbers and plucks never are.
- The counts are an HTML overlay, so they don't print.

Tested: `counting.test.ts`. Checked in the browser on "tada kimi ni hare" in
both views (bars with rests, ties, syncopation, 8th runs, whole-bar rests). Not
checked: a 6/8 or swung song, phones, the light theme.

## 2. Drills

Four short exercises on the open A string, each one aimed at one check.

| Drill | What it trains | Graded on |
| --- | --- | --- |
| Even 8ths | Steady, even plucks | Timing, volume |
| Long, then short | Letting notes ring, then stopping them | Timing, length |
| Finger check | Index and middle finger at the same strength | Timing, volume, plus the gap between fingers |
| The shift | Landing a jump up the neck on time | Timing |

| File | Job |
| --- | --- |
| `features/drills/data/drills.ts` | The drills, `buildDrill(id, bpm)`, and `makeDrillAudio`: the click track as a WAV |
| `features/drills/data/useDrillInput.ts` | The bass input, with Play Along's saved device, gain and delay |
| `features/drills/data/useDrillRun.ts` | One run: count-in, playing, grading, result |
| `features/drills/data/drillResult.ts` | Finger gap and the per-check summary lines |
| `features/drills/components/DrillStage.tsx` | The page: BPM stepper, live view, results, progress |
| `app/drills/`, `app/drills/[drillId]/` | Routes |

Rules the code depends on:

- **A drill is a song with a click for a backing track.** `makeDrillAudio` renders
  0.6 s of silence, one bar of count-in, the drill's clicks and a 1.5 s tail into
  a WAV, and plays it through an `<audio>` element. That is the path songs use, so
  the saved input delay, the settled `AudioClock`, `PlayAlongSession` and
  `TakeRecorder` all apply unchanged. A separate Web Audio click would need its
  own delay calibration.
- **Timing uses Play Along's "normal" window** and plucks only (no pitch), since
  every note is the open A anyway.
- **BPM is kept per drill** (`learn-bass.drill-bpm`), 40–200, in 5 BPM steps.
  `?bpm=` in the URL overrides it, which is how "Go up to N BPM" works.
- **"Go up to N BPM"** shows when every note was played and at least 90% are
  green. It is an offer, never automatic.
- **A drill never suggests another drill.** Inside a drill the tip talks about
  the drill itself.

## 3. Sound grades and the Target boxes view

`features/player/data/playAlong/takeAnalysis.ts` measures each note in a take.
It is pure and tested with synthetic plucks. `takeAnalysis.worker.ts` runs it off
the main thread; `analyzeTakeAsync.ts` falls back to the main thread when a
worker can't start.

How a take is measured:

1. Band-pass 40–400 Hz (bass fundamentals; drops hum and pick noise), then an
   RMS level every 5 ms, in dB.
2. **Timing:** the pluck's offset from Play Along's own match. Within ±30 ms is
   green, over 60 ms red, between is yellow.
3. **Volume:** the highest level 10–130 ms after the pluck, against the median
   of all notes in the take. Within 3 dB either way is green, more than 8 dB
   under is red, anything else (including much louder) is yellow.
4. **Length:** the note ends once it stays 10 dB below its peak for 20 ms, or the
   next note starts. Compared with the written length at the speed played:
   0.7–1.25 of it is green, under 0.4 or over 1.6 is red. Notes written longer
   than 1.2 s are judged as 1.2 s, because a plucked string fades by itself. The
   last note of a take has nothing after it, so ringing on is fine.
5. A note's grade is its worst check. `greenPct` is the share of green notes.

When sound is not graded (only timing is):

- fewer than 8 notes with a pluck, or
- the notes stand less than 20 dB above the quietest 2% of the take. That
  usually means a microphone hearing the song or the click. The panel says why.

Samples at full scale count as clipped. Any clipping gives the "turn the gain
down" tip before anything else, because it spoils the volume numbers.

`TargetBoxes.tsx` draws the take: the level as a line, and a box for each note.
The box's left edge is when it was due, its width the written length, its height
the take's typical level. A dot marks where the pluck landed. Green, yellow and
red come from the grade (`--mark-mint`, `--mark-yellow`, `--mark-pink`), with
the grade also written out for the tapped note, so color is never the only cue.
Ctrl/⌘-scroll or pinch zooms, scroll or drag pans, and it follows the playhead
while a take plays. "Show the take before" overlays the previous take's line,
dashed.

It appears in two places: the drill results, and `SongSoundPanel.tsx` under
Review take in the player.

Rules:

- **"Too loud" and "too soft" are relative to the take.** Gain changes the
  level, so the app never scores absolute loudness.
- **The thresholds are first guesses.** They have been checked on synthetic
  plucks only, not a real bass. Tune them in `ANALYSIS` against real takes before
  trusting a borderline grade.

## 4. Songs

Every take in Play Along is measured once Review take has it, about 1 s after
stopping (`useTakeAnalyses.ts`). Each take is paired with the attempt that ended
within 0.75 s of it (`ATTEMPT_PAIR_SEC` in `usePlayAlong.ts`), so the coach card
gets the sound of the stretch it is talking about. Takes with at least 8 notes
are saved as a session.

## 5. Sessions and progress

| File | Job |
| --- | --- |
| `features/progress/data/practiceSessions.ts` | A session's shape, saving, reading, and `usePracticeSessions` |
| `features/progress/components/ProgressChart.tsx` | Notes good % and BPM over time, with a table view |
| `features/progress/components/ProgressOverview.tsx` | `/progress`: the practice heatmap ([practice-history.md](practice-history.md)), then one chart per drill and song |
| `supabase/schema.sql` | The `practice_sessions` table |

- **The device copy always counts.** Sessions go to localStorage (up to 400),
  and to Supabase too when signed in. Reading merges both by id. A failed account
  read or write only logs a warning once: the table may not exist yet. **Run the
  `practice_sessions` part of `supabase/schema.sql` in the Supabase SQL editor**
  before sessions sync between devices.
- **`song_id` is text with no foreign key.** `songs.id` is text, and bundled
  songs have no row.
- **No audio is uploaded.** The plan asked for takes in Supabase Storage; that
  breaks the rule that audio never leaves the device, so `audio_path` is always
  null. Changing that is the owner's decision.
- Deleting a song deletes its sessions (`deleteSong.ts`).
- The chart is two small charts stacked, not one with two y-axes: % and BPM have
  different scales. Hover shows the session; "Show as table" lists them.

## 6. Coaching

See [coach.md](coach.md). In short: `soundTip.ts` turns an analysis into one
topic and a two-sentence local tip, the coach gains a "touch" focus with a "Try
<drill>" button, and the report carries the sound numbers and the last sessions.

Tested: `takeAnalysis.test.ts`, `drills.test.ts`, `practiceSessions.test.ts`,
`soundCoach.test.ts`. Not tested: any of it with a real bass, on Safari, or on
a slow phone; the drill WAV against a real interface's delay.

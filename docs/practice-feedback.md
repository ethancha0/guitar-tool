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
- **Position from a settled `AudioClock`**, the one scoring uses. The synth still
  anchors on the position read at play, which runs ~50 ms ahead (open bug 2.1b in
  play-along-plan.md). The metronome must not copy that.
- **Scheduled on the audio clock, topped up by a timer.** The timer never decides
  when a click sounds. The queue runs 1 s ahead so a throttled background tab still
  clicks, and every seek, pause, speed change or refined position cancels the queue
  and builds it again.
- **No clicks past the end of a loop.** The rewind comes a moment after the loop
  end, so the player would hear a stray click from the next bar.
- **The count-in is separate** (`countIn.ts`). With both on, the count-in plays,
  then the song starts and the metronome carries on from beat 1.
- **"% of song speed"** is the existing Speed slider. The BPM shown beside it is
  the recording's tempo at the playhead times the speed (`heardBpm`), so it is what
  the player hears, not the tab's written tempo.

Not done: a metronome without a recording (tab-only songs have no clock to follow).
Drills have their own click; see below.

**Microphones:** with a mic rather than an interface, the click leaks into the
input. Play Along was built for an interface; headphones avoid it.

Tested: `metronome.test.ts` (grid, accents, 8ths, BPM through a map and at a
speed). Not tested: the scheduler against a real `<audio>` element.

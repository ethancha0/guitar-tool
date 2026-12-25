# Review of the sync rebuild

An independent check of [sync-handoff.md](sync-handoff.md), by a chat that didn't build it.
2026-12-25, on `2cf7f55`. The tools are in [scripts/sync-review](../scripts/sync-review/README.md).

**Red flags 1 to 5 were fixed afterwards, on the branch of this review.** What is said about them below
is how they were found.

**In short:** the lining up and the playback are as good as claimed, also on two real songs and 20
made ones that nobody tuned it on. Claim 6 is wrong: with a song open on two devices, places set by
hand get lost. The gap between right and wrong songs is thinner than claimed. Nothing I found is a
reason to stay on `main`, which is far worse at the speaker.

## The claims

| | Verdict | My numbers |
| --- | --- | --- |
| 1 Seven songs line up | **Holds** | `bench.py` gave the same table: medians 1.1-4.4 ms, 90% within 3-9. Two songs it never saw: A 2.4 and 6 ms, B 3.3 and 8 ms (against a line that `bench.py` fitted itself, checked as in 2) |
| 2 The truth is right | **Holds** | Bass pitches in the raw recording pick the same beat as `truth.json` in all seven. Attacks piled on the beats put it within 4 ms (6 for the two new songs), and as steady through each song. madmom: within 6 |
| 3 Damaged songs line up, wrong ones are refused | **Partly** | All wrong songs refused: 9 of 9 real pairs, 40 of 40 from BabySlakh. But wrong songs match up to **0.133**, not 0.111, and the limit is 0.14. Recordings with a part cut out are not all lined up: see below |
| 4 Playback at the speaker | **Holds on average**, one miss | Clicks 6-10 ms, takes 0-9, synth 10-16, also with the computer busy. 16 count-ins: 26 early to 5 late, one outside the 20 claimed. With a slow card 9 and 16 late. When slowed, single notes scatter more than the average says (below) |
| 5 `main` is 20 to 370 ms out | **Holds** | Clicks 13 to 165, synth 36 and 51, count-in 246, takes 234 to 364 |
| 6 Nothing set by hand gets lost | **Wrong** | Two devices with the song open: the second edit wipes the first (red flag 1). The rest holds: aligned again once, and a failed run leaves the map |
| 7 Songsterr's repeats, endings, grace notes | **Holds as far as it can be seen** | 400 made-up tabs with random repeats and endings: all played in the right order. 150 with triplets, dots and grace notes: every written note on time. Whether Songsterr's own data means what the code takes it to mean is not checked |
| 8 YouTube imports work again | **Not confirmed** | With the real yt-dlp 2026.12.12 the worker starts, and searching real YouTube works in 2 s. The download was refused as a robot, and the worker said so correctly. Its self-update couldn't reach GitHub's API from here. It then kept the old version and carried on, as it should |
| 9 The docs say what the code does | **Mostly** | Of ten statements, eight held. Two didn't, and I corrected them: "a new run never loses them" (6), and the 0.111 (3). I also added the new faults to `sync.md` |

The app's own checks: 1,435 vitest tests, the types and the 7 aligner tests all pass.

### More on claim 3

- **20 other songs** (BabySlakh, with a drifting tempo, a tenth of the notes missing and a tenth at a
  wrong pitch): all 40 tabs accepted, whole band and bass alone. Medians 2-11 ms with the band, 3-25
  with the bass alone. One bass-only tab had 11% of its beats half a beat out, without a warning. The
  lowest match of a right tab was 0.26. These are sampled instruments, so easier than real singing.
- **The two new songs, damaged:** intro, ending, speed and key changes all lined up within 8 ms.
- **Cut to TV size:** of nine songs, two refused (Nemo, If I Don't Text You First), four right to
  within 2.4% of the beats, two partly in another place with a warning (Grammy 41% of the beats,
  DISTANCE 18%), and one, song A, wholly in another place **without** one.
  In song A that does little harm: the notes shown fit the sound as well as the right ones would
  (pitch score 1.55 against 1.59), because the song is a loop. What is wrong is the bar number.
  In Grammy they fit less well (1.35 against 1.73). `sync.md` lists this fault. The claim leaves it out.

### More on claim 4

I read the lab's recordings a second way: each sound of the app against the nearest blip in the same
recording, without working out where the song is. At full speed that agrees with the lab to 1 ms.

Slowed down, the browser smears each blip: 16 ms long at half speed instead of 5. The lab goes by the
average, and that is right (centre 0 ms at 50%). Against the first sound of each blip, a click is 15 ms
late at 75% and 27 at 50%. Only another way of slowing the song down can mend it.

## Not checked, and why

- **A YouTube download, the worker's image, its update:** YouTube refuses this machine, and I built no
  image. One import after the deploy settles it.
- **Songsterr itself:** the handoff's rule against asking it from a cloud machine.
- **Safari, Firefox, an iPhone, real speakers, Bluetooth:** only Chromium here.
- **The job on GitHub:** it only runs from `main`. I ran its failure script against a stand-in.
- **The "at bass notes" scores** in `sync.md`: the marks they rest on aren't in the repo.
- **The older takes** (suspicion 10).

## Red flags, worst first

1 to 5 are fixed. Number 2 didn't happen on a real iPhone yet: a fault there kept songs off the audio
context, until `acaa976` on `main` mended it. Without the fix it would have started with that. Of 7, the last part is fixed too: setting a place no
longer wipes a failure.

| | What goes wrong | How often | Seen? | Smallest fix |
| --- | --- | --- | --- | --- |
| 1 | **Places set by hand are lost.** Phone and laptop both have the song open. You line up a place on the laptop, then one on the phone. The phone saves its whole copy, so the laptop's place is gone, on the laptop too once it is opened again. A newer map is put back to the old one in the same way | Whenever one device still has the song open from before | Yes, in a test with the real stores | `pushSyncMap`: always read the account first, not only while a run is out, keep the newer map, and merge the places. Removing a place needs a mark of its own |
| 2 | **Scoring on an iPhone after calibration is late by the output's delay.** The song goes through the audio context there, the calibration's clicks don't | Every calibrated iPhone, if Safari does as Chromium | In Chromium on that path: the song is heard 34 ms behind `currentTime`, 154 with a slow card. Straight: 22 and 6. Not on an iPhone | Send the calibration's clicks the same way as the song. Those who calibrated have to do it again |
| 3 | **A wrong old map stays, and nobody is told.** If the new aligner refuses a song that has a map, the old map goes on being used and the player shows nothing (`AlignmentStatus.tsx` only shows the reason when there is no map) | Songs that `main` lined up wrongly. Audit 4 found it let 2 of 13 wrong songs through | Read in the code | Show the refusal next to the map, with "line it up by hand" |
| 4 | **The match limit is close.** Wrong songs reach 0.133 (full band 0.129), the limit is 0.14 | None got through in 49 | Yes | Raise it to 0.16. The handoff's right songs start at 0.189, mine at 0.26. A cut recording at 0.139 is refused already |
| 5 | **A refused song is tried again on each new device,** and holds the player for up to 10 minutes there | Once for each device and refused song | Yes, in a test | Write the aligner's version into `lastRun`, and believe it |
| 6 | **The count-in leans early,** 9 ms in the middle here. The 60 ms is a guess about one machine | Every count-in. On another computer it may be more | Yes, here only | See improvement 1. Changing the number only moves the guess |
| 7 | **The failure script can write over a newer row.** It reads, then writes everything without checking the tab. A place set in between is lost, or an old tab's map lands on the new tab. Setting a place can also wipe a failure before the app has read it, and it then waits 20 minutes | Rare: a fraction of a second, or up to 10 s for the last | Yes, in a test | Filter the write by `tab_path`, as `align-song.mjs` does |
| 8 | **The job's own limits add up to more than its 20 minutes** (38), so a slow install can still end it without a report | Rare | Read in the workflow | Lower the limits of the installs, or raise the job's, and the app's wait with it |

**Suspicions of the handoff that I can settle.** Its number 6, two decoders: in Chromium the aligner and
the player agree to within 0.5 ms on nine kinds of file, also an mp3 without its info frame, where both
are 25 ms late together. Its number 7 is red flag 2. Its number 9, the first click after a jump: 30 to 83 ms out.

**Flaws in the handoff's own checks.** `alignmentRuns.test.ts` never has two devices open at once, which
is how claim 6 passed. `stress.py` calls a loop shown one round off "in the wrong place", and doesn't say
whether the notes are right. `bench.py` hides nothing I could find.

## Room for improvement

| | What the player gains | What it costs | How to tell that it worked |
| --- | --- | --- | --- |
| 1 Play the song through the audio context, decoded | Count-ins, jumps and the first beat of each loop exact, instead of up to 83 ms out. No guesses per machine | The largest: a time stretcher that sounds good, memory on phones, playing with the phone locked. Try it at full speed first, where no stretcher is needed | The lab's "a click as it starts or jumps" under 10 ms |
| 2 Fix red flags 1 to 5 (done) and 7 | Work by hand is safe, and bad maps are admitted | Small: a few dozen lines, no change to the aligner's sums. The new limit needs a new `ALIGNER_VERSION` only if it comes after the merge | `twoDevices.test.ts` passes, and the two failing tests in `scripts/sync-review` |
| 3 Measure on your own laptop and phone | Shows if the numbers hold outside this cloud machine | An hour with you there: a page that plays clicks and records them through the microphone | Its numbers next to the lab's |
| 4 A warning when a cut recording may show another time round | No confusion about bar numbers on TV sizes | Small to make, but it must not cry wolf: marking weak bars failed before | song A cut to TV size warns, the whole songs don't |
| 5 Line up a repeat the tab lacks | Live and extended versions | Medium, in the aligner's hardest part | A new case in `stress.py` |

## What I would do

Merge, deploy the worker, and import one song from YouTube and one
from Songsterr. Red flags 6 to 8 can wait. Improvement 1 is worth a trial of its own.

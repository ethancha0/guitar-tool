# Handoff: check the new sync and import system

For a Claude Code chat that hasn't worked on this. "You" is that chat, "the owner" the person
whose app this is, and "I" the chat that built it. Written 2026-12-25.

**Your job:** find out if what is claimed here is true, what I missed, and what could be
better. Report before you change the app. I have been wrong about this system more than once
([how](#how-i-was-wrong-before)), so don't lean on my conclusions or only on my tools.

**The system in a paragraph.** Fretly shows a bass tab that follows a recording. An aligner
(Python, on GitHub Actions) renders the tab, compares it with the recording and writes a map
from tab time to recording time. The player moves the cursor along that map and plays clicks,
a synth, a count-in and recorded takes with the song. Tabs come from Songsterr or a file,
recordings from YouTube or a file. The branch `claude/focused-cori-nf2lbk` rebuilds most of
that: over 40 commits on top of `main`, about 4,300 new lines of code and 4,700 of tests and
tools. It isn't merged.

Read first: [sync.md](sync.md) (the state, in 130 lines), then the parts you need of
[sync-system.md](sync-system.md) (how it works). [Audit 4](sync-audit-4.md) has the
measurements that started it, and the [fix plan](sync-fix-plan.md#progress) what came of each
fix.

## Rules

- **The repo is public.** Songs, tabs and anything about the owner stay out of it, out of
  commits and out of requests to other sites. `align/fixtures/` is ignored by git: keep them
  there.
- **Don't ask Songsterr anything from a cloud machine.** It refuses those, and its rules only
  allow the search. The owner knows, and decided to keep the download (2026-12-25).
- **YouTube takes cloud machines for robots.** Don't try to get around that.
- **Start your own branch from this one.** Don't push to this one or to `main`. No pull
  request, merge or deploy without the owner's yes in your chat.
- **You don't need to ask** before you install tools, write and run your own tests, or push your
  own branch.
- Leave the 19 files that end in " 2.ts" or " 3.ts" alone. They were there before.

## Set up

```bash
git fetch origin claude/focused-cori-nf2lbk && git checkout -b sync-review FETCH_HEAD
```

```bash
YOUTUBE_DL_SKIP_DOWNLOAD=true npm ci
```

```bash
apt-get update && apt-get install -y --no-install-recommends fluidsynth fluid-soundfont-gm pulseaudio pulseaudio-utils
```

```bash
python3.11 -m venv align/.venv && align/.venv/bin/pip install -q -r align/requirements.txt
```

The aligner needs `ALIGN_SOUNDFONT=/usr/share/sounds/sf2/FluidR3_GM.sf2` in its environment.

**The songs.** Ask the owner for the seven recordings with their tabs. Without them you can
still do everything that makes its own music. Put each pair in a folder as `recording.mp3` and
`score.gp` (or `.gp5`), then write where the beats truly are:

```bash
node -e '
const truth = { mirror: [1.286, 0], tracing: [0.0937, 0], kickback: [0.324, 4902], nemo: [1.509, 0],
  brb: [0.045, 0], distance: [0.41, 0], tiffday: [0.169, 980] };
for (const [name, [offsetSec, tempoPpm]] of Object.entries(truth)) {
  fs.mkdirSync(`align/fixtures/${name}`, { recursive: true });
  fs.writeFileSync(`align/fixtures/${name}/truth.json`, JSON.stringify({ offsetSec, tempoPpm }));
}'
```

`tracing` is あの夢をなぞって, `brb` is Grammy, and `tiffday` is If I Don't Text You First.
The tabs of `nemo`, `brb`, `distance` and `tiffday` were made by an AI and have only a bass.

I ran all of this in a fresh clone: it works, and gives the numbers below.

## The claims, and how to check them

| | Claim | My way to check it | A better way, if you can |
| --- | --- | --- | --- |
| 1 | The seven songs line up: beats 1.1-4.4 ms out (median), 90% within 3.0-9.4 | `align/.venv/bin/python align/bench.py align/fixtures/*` (6 minutes). The table is in [sync.md](sync.md#how-good-it-is) | See 2 |
| 2 | The truth that 1 is measured against is right. **Everything rests on this one** | I separated drums and bass with HDemucs, looked for the straight line that puts the tab's beats on the most attacks, and checked the bass's pitches along it. madmom, a beat tracker by others, then gave the same beats within 6 ms: `align/check_truth.py` (4 minutes, and it says how to install it) | Your own marks in the waveform, or clicks on the true beats that the owner listens to. The bass's pitches again: they alone rule out a truth that is a whole beat or bar out |
| 3 | Damaged recordings of the right song are lined up, wrong songs refused | `align/stress.py align/fixtures/*` (20 minutes, or 6 for two songs). Right maps match 0.189 or more, wrong ones 0.111 or less, the limit is 0.14 | Songs I never saw. 20 songs with MIDI (BabySlakh) should be on Zenodo |
| 4 | At the speaker, clicks and takes are within 10 ms of the song, and the synth within 15. Slowed songs and beat 1 after a count-in within 20 | `node scripts/sync-lab/run.mjs`, also with `--slow` (2 minutes each) | Record the sound yourself, on a real computer or phone |
| 5 | On `main` most of them are 20 to 370 ms out | The lab against `main`, as below | |
| 6 | Songs aligned by an older version are lined up again once, refused ones too. Nothing a person set by hand gets lost, and a failed run leaves the old map | `alignmentQueue.test.ts`, `alignmentRuns.test.ts` | Read `recoverAlignment`, `align-song.mjs` and `align-report.mjs`, and look for an order of events that breaks it: two devices, two tabs, a new tab for the song while a run is out |
| 7 | Tabs from Songsterr keep repeats, endings and grace notes | `lib/songsterr/gp7.test.ts` | Compare one import with the same song on Songsterr's page, by eye |
| 8 | YouTube imports work again once the worker is deployed | Tests with stand-ins only | Read the worker as if you had to run it |
| 9 | [sync.md](sync.md) and [sync-system.md](sync-system.md) say what the code does | | Pick ten sentences and try to prove them wrong |

To run `main` next to it, in a second terminal or in the background:

```bash
git worktree add ../fretly-main origin/main && cp -al node_modules ../fretly-main/ && cd ../fretly-main && npx next dev -p 3112
```

Then `node scripts/sync-lab/run.mjs --url http://localhost:3112` in the first folder.

`npx vitest run` (1,435 tests, half a minute) and `npx tsc --noEmit -p .` should be clean, and
`align/.venv/bin/python -m unittest discover -s align` too (2 minutes).

## What nobody has checked

- **Songsterr itself,** from any browser. That a browser may read its answers is only known
  from the notes of the open-source downloader that works this way.
- **A YouTube download,** the worker's image, and the worker updating itself.
- **The new GitHub job on GitHub.** Its script ran against a stand-in account.
- **Safari, Firefox, iPhones, real speakers, real Bluetooth.** Everything about playback was
  measured in Chromium 159 on a cloud machine without a sound card or graphics.
- **Live songs, a strong shuffle, slapping, a real TV-size recording.**
- **My marks for the bass notes,** by ear or by anyone else. The "at bass notes" scores rest on
  them, and `check_truth.py` says nothing about them.

## Where I would look first

Form your own view before you read this. It is what I trust least, worst first.

1. **Fixed numbers that were measured on one machine.** The count-in starts the song 60 ms
   early (`SONG_START_SEC`), a slowed song is taken to be 24 ms ahead (`SLOWED_AHEAD_SEC`, for
   anything that calls itself Chrome), and the first start is taken to need 20 ms
   (`START_LAG_GUESS_SEC`). A real laptop may well start faster, and then the count-in brings
   the song in early. Going by the last start instead was worse here: 26 ms late once, 38 early
   the next time.
2. **`AlphaTabPlayer.tsx`,** 2,700 lines without a test. The last fault I found was in there,
   after two audits had missed it. Look at every place where a time from one clock meets one
   from another.
3. **The limits for refusing a song** come from seven real songs. A right song under 0.14 gets
   no map, and a wrong one over 0.17 gets one without a warning. One bad map did get through: a
   made-up live band whose tempo wanders by 5%, with 28% of its beats half a beat out.
4. **After the merge every song is lined up again** when it is first opened, by a job that has
   changed and never ran on GitHub. A song should keep the map it has if that fails. Check it
   for every way it can fail.
5. **The WAV copy.** About 10 MB for a minute of music, and twice that again while it is made.
   Fine on a computer. On a phone I don't know.
6. **Two decoders.** The aligner gets the mp3 through ffmpeg, the player through the browser.
   Both have to drop the silence that every mp3 starts with. Chromium does, to within 4 ms. If
   Safari or Firefox doesn't, everything there is 25-50 ms out. I only suspect this.
7. **Calibration on an iPhone.** There the song goes through the audio context, but the
   calibration's clicks don't. A saved delay may lack the output's part.
8. **The worker installs a new yt-dlp by itself** every day, without anyone looking at it, on a
   machine with 512 MB. A bad release breaks imports until the next one.
9. **The first beat of every loop.** The browser takes 0 to 120 ms to sound after a jump, and
   the click that belongs there can be 110 ms out. The lab shows it as a known fault.
10. **Older takes.** Two of 13 played 0.37 s beside the song in my test. They were recorded to
    the mp3 itself, whose jumps are off, so I don't think it can be mended. Check that.

## How I was wrong before

- Audit 4 compared playback with the position the browser reports, and found it exact. At the
  speaker, clicks, synth and takes came 36-64 ms late.
- I tested the count-in into a slowed song at bar 7 and found it right. It was off by a third
  of a beat at bar 21: at 75%, only every third beat hid the fault. **Test at odd places.**
- An early check in the aligner looked like a safeguard. It was what refused good recordings.
- The lab first timed the synth by the wrong part of its sound, and gave 167 ms where other
  runs gave 20 to 65. It only came out because I ran it again for this handoff.
- Several numbers I had worked out in my head turned out wrong when measured.

## Not tried, and might be worth it

- **Play the song through the audio context** instead of an `<audio>` element: decoded, with a
  time stretcher of our own for slowing down. Starts, jumps and loops would be exact to the
  sample, and the WAV copy, `forSounds`, the slowed lead and the count-in's 60 ms could all go.
  It needs a stretcher that sounds good, memory, and an answer for a locked phone.
- **A delay setting for each device,** or a short tapping test, for Bluetooth.
- **Starting the synth 6 ms earlier,** which is how long its limiter holds the sound back. It is
  half of what the synth is late, and too little to hear.
- **Swing for each section** of a song, and triplets.
- **A recording that plays a part once more than the tab does.** Up to a fifth of the beats show
  the wrong time round.
- **More real songs** for the limits, and a way for the owner to add one without a terminal.
- **Taking `AlphaTabPlayer.tsx` apart,** so that its timing can be tested.

## What to hand back

A file `docs/sync-review.md` on your own branch, and the short version in the chat:

1. **The claims:** each one confirmed, wrong, or not checked, with your own numbers and how you
   got them.
2. **Red flags,** worst for the player first: what goes wrong, how often, whether you saw it or
   only suspect it, and the smallest fix.
3. **Improvements:** what the player gains, what it costs, and how to tell that it worked.

Keep what you measured apart from what you think. If a check of mine is flawed, say how.

## For the owner: starting it

Open a new Claude Code chat on this repo, attach the seven songs with their tabs, and paste:

```text
Check another Claude chat's work on this repo, independently. Fetch the branch claude/focused-cori-nf2lbk, start your own branch from it, and read docs/sync-handoff.md there. It says what was claimed, how to check it and what to watch out for.

I've attached the seven songs with their tabs. Put them where the handoff says, and never commit them.

Don't take the claims or the tools on trust. Where you can, measure in your own way. Go through every claim before you stop, and say which ones you couldn't check and why. Then report: what holds, what doesn't, red flags, and room for improvement, each with what it would gain and what it would cost.

You can install tools, write and run your own tests, and push your own branch without asking me. Don't change the app's code, push to claude/focused-cori-nf2lbk or main, open a pull request, merge or deploy until I say so.
```

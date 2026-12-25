# Bass tabs and difficulty versions with AI: research and plan (December 2026)

Two questions. Can the app make easy, medium, hard and solo versions of a song that already has a
tab? And can it write the tab itself, from the recording, when there is none?

**Part 1 is being built** (`features/versions`, `lib/versions`); nothing of it shows in the app yet.
Part 2 is not started. The numbers come from trying it on real recordings. The test scripts are
not in the repo; the method and settings are at the end.

## Short answer

1. **Versions of an existing tab: yes, build this first.** Claude writes them, code checks every
   bar. It needs no audio work, and the app can already show and play them as extra parts.
2. **A tab from a recording: yes, as a draft to correct.** Programs find the notes, then Claude
   repairs the draft. On three whole songs 95%, 86% and 70% of the notes came out right. On the last
   two, most bars still had a mistake. Before building this, try [MuScriptor][mus], which may find
   the notes better than our own programs.
3. **Claude does not listen.** Its [API][claude] takes text, images and documents, not audio. It
   tidies and arranges notes that other programs heard.

## 1. Versions of an existing tab

### How

1. Read the bass part into bars of `[slot, string, fret, length]`, 16 slots to a bar. Claude gets
   and returns this form.
2. Ask for one section at a time, 16 to 25 bars. A whole song in one go went wrong (see Tests).
   A section that comes back in the song can be reused.
3. Check every answer in code: number of bars, no overlaps (across the bar line too), the limits
   below, hand speed. Send failures back once, then fall back to the original bar.
4. Rate the original first, and only offer versions that differ from it. One test song was already
   medium, so its medium version came back as the original. Songsterr rates its tracks from 1 to 5;
   tabs from a file are all saved as `intermediate` today, so rate those from their notes.

| Version | Notes in a bar | Notes start on | Frets | In words |
| --- | --- | --- | --- | --- |
| Easy | up to 4 | beats | 0 to 5 | Mostly the root of each chord. Keep the stops. |
| Medium | up to 8 | eighths | 0 to 9 | The original's rhythm and best-known moves, without what is awkward |
| Hard | up to 14 | sixteenths | 0 to 14 | The original's groove plus fills, octaves and approach notes |
| Solo | up to 14 | sixteenths | 0 to 20 | A melody with phrases and rests over the same chords |

**Fast songs.** These limits count notes in a bar. At 194 bpm, eighths already come 6.5 a second, so
Medium also needs a limit per second. Not tried yet.

**Hand speed.** Four frets fit under the hand. Past that, allow 25 frets a second, counted from the
start of one note to the start of the next. An open string in between frees the hand. In the two
human tabs checked, 99% of the moves stay under 33 and 13 frets a second.

**What the prompt needs.** State the hand speed as frets per slot at this song's tempo. Allow notes
held over the bar line. Don't demand a note on beat 1, because rock pushes it. Limit sixteenth runs
to 4 notes when the tempo makes them faster than 9 a second. Chord names help little: Claude reads
the harmony from the bass line.

**Easy without Claude.** Plain rules also work: take the note the original plays on each beat and
move it into the first five frets. It is free and instant. It loses the stops, which Claude keeps.

### Where it goes in the app

- **The Claude call exists already.** `structuredCall` in `lib/coach/claude.ts` asks for strict JSON
  and reports what was used, so `recordUsage` can add it to the coach's meter. The key is the
  coach's `ANTHROPIC_API_KEY`. Its `guard` only says yes or no, so do step 3 on the reply
  afterwards, where the reasons can go back to Claude. Keep `requireUser` in front of the route.
- **One request took 32 to 76 seconds** for 16 to 25 bars and two to four versions. Set the timeout
  for that, and ask for sections at the same time.
- Versions are extra tracks, so the Part menu, the score, counting and playback work as they are.
  Tried in the browser with the original and four versions.
- **Keep the original file as it is** and store the versions beside it. `align/gp-to-midi.mjs` plays
  every track as the reference for syncing, so extra bass tracks would spoil it.
- `convertRevisionToGp7` in `lib/songsterr/gp7.ts` can write the versions as they are. To show them
  with the song, load both files with alphaTab, `addTrack`, and export with `Gp7Exporter`.
  **Give the new bars, voices, beats and notes new ids first.** Both files count from 0, and without
  this the export mixed the first three tracks with the versions. With it, all 12 tracks of a test
  song read back the same.
- Put versions after the original tracks. `pickBassTrackIndex` then still finds the original.
- `AlphaTabPlayer.tsx` sets `wrongTrack` for any track but that one, so Play Along says "This part is
  not the bass" on a version. It has to accept versions.
- `PracticeStage.tsx` always takes the original bass, so it needs a choice of version.
- Recordings are saved by song and track number. A version must keep its number.

## 2. A tab from a recording

### Pick the note finder first

- **[MuScriptor][mus]** (0.4.0, November 2026) takes the whole song and writes the notes of every
  instrument, with tempo and bars. It needs no separated bass, and its small model runs without a
  graphics card. [Its page][musweb] is free, says it doesn't keep uploads, and gives a bass tab as a
  PDF and all notes as MIDI. The weights are for non-commercial use, which fits a personal app.
  **Not tested here:** running it needs a Hugging Face login that has accepted the licence.
- **Our own chain** is steps 1 to 3 below, tested further down.

Compare the two on songs with a trusted tab. If MuScriptor wins, its MIDI replaces steps 1 to 3.

### How

One GitHub Actions job, built like `align-song.yml`:

1. Take the bass out of the song with Demucs (`htdemucs`). A 4-minute song took 98 seconds on three
   processor threads and 2.1 GB of memory, so a free runner is enough.
2. Find the notes with three detectors and combine them: Basic Pitch, pYIN and the app's own
   `PluckDetector`.
3. Find the click the song was recorded to, and put each note on its sixteenth.
4. Choose strings and frets with the least hand movement.
5. Let Claude repair the draft, and give it the doubtful notes too (see Tests). It fixes a bar by
   looking at bars like it, so this pays off on songs that repeat. When little repeats, skip it.
6. The player confirms beat 1 (an eighth earlier or later, half or double tempo) and corrects what
   is wrong. A cheap first version: download the Guitar Pro file, correct it there, import it again.

Three things come free: a bass-only track, a backing track without bass, and the sync, because the
tab is made on the recording's own clock.

### What has to change in the app

- `ImportSongDialog.tsx` needs both a tab and a recording today, and `songs.tab_path` is `not null`.
  Both need a "no tab, make one" path.
- The repo is public, so keep recordings, separated bass and drafts out of workflow logs and
  artifacts. Write results to Supabase, as `align-song` does.

## Other ways that were weighed

| Way | For | Against | Verdict |
| --- | --- | --- | --- |
| A tab from Songsterr, which the app imports already | Made by people, free. Many J-pop and J-rock songs have one | One difficulty, mixed quality. Songsterr refuses automated requests, and [has blocked servers since November 2026][ssdl], so the import can stop working on Vercel | First choice when there is one. If the import fails, [Songsterr Plus][ss-plus] members can download a Guitar Pro file, and the app imports those |
| [Songsterr's own AI tab maker][ss-new] | Takes a YouTube link or a file, does bass, nothing to build | Full songs need Songsterr Plus: [50 a month][ss-plus], [about $10][heise]. No public way to call it from the app was found | Fine by hand: make it there, import it here |
| [Klangio][klang] | Has an API, exports Guitar Pro | About $15 to $20 a month; [bass players report][tb1] wrong octaves and timing | No |
| Our own job, as above | Free to run, private, gives the separated bass too | A draft, not a finished tab | Build second |
| Give Claude the separated bass and let it run its own code | No note finder to build | It writes new detection code for every song, so results vary, and the bass still has to be separated first. Not tested | Better to write the good code once |
| [MuScriptor][mus], an open model from 2026 | Says it is the most accurate open one. Takes the whole song, finds tempo and bars, free page to try | Writes MIDI, PDF and MusicXML, not Guitar Pro, so strings and frets are still ours to choose. Not tested | Test it first, see part 2 |
| Paid bass separation | Slightly cleaner bass on [public tests][mvsep] | $0.06 to $0.45 a song | Only if Demucs turns out too weak |

## Tests

"Notes right" counts missed and invented notes alike. A note is right when it is on the right
sixteenth with the right pitch.

### Versions

All written by a mid-size Claude model on the first try, without seeing any check results.

| Passage | Versions | Result |
| --- | --- | --- |
| 16 bars of J-pop, 126 bpm, once with chord names and once without | all four, twice | No limit broken, every jump playable |
| 16 bars of fast rock, 194 bpm, tuned B F# B E | all four | The same |
| 16 bars of a busy, melodic rock line, 98 bpm, from a tab a person wrote for Songsterr | all four | The same |
| 66 more bars of the J-pop song, in three sections | hard, solo | No limit broken. One jump too far, which the check found |
| All 130 bars of that song in one request | hard, solo | The solo had 131 bars and ran one bar off near the end. It was thinner too: 4 notes a bar, against 6 when asked by section |

On the J-pop song and the melodic line, every note on beats 1 and 3 of the easy, medium and hard
versions belongs to the chord. In the solos it is 88% to 96%.

Whether a solo **sounds** good was not judged. Only rules were checked.

### Finding the notes

Music: [RWC Popular Music Database][rwc] songs with a live bass, a published reference for every note,
and a CC BY-NC 4.0 licence. Five of the ten songs were never used while tuning.

| Notes right, 90 seconds of each song | Five unseen songs |
| --- | --- |
| The app's detector alone | 68% |
| Basic Pitch alone | 63% |
| The three combined | 80% |
| The same, with the reference's octave mistakes corrected | 84% |

- **The reference is often an octave too high.** On 265 notes where the two disagreed about the
  octave, the overtones in the recording agreed with our detector 233 times.
- Without taking the bass out first, results fall by about a third.
- Placing notes on the right sixteenth worked on 8 of 9 songs. It failed on one with a live drummer
  and no steady click.
- The same string and fret as a human tab: 62% and 74% on two songs.

### Repairing the draft

Three whole songs, none used for tuning. Claude saw only the draft, tried once, and had no tools.
Each cell is the share of notes right, then how many bars came out exactly right.

| Song | The program alone | Repaired by a mid-size model | Repaired by a bigger model |
| --- | --- | --- | --- |
| Straight eighths, sections repeat, 126 bpm | 85%, 55 of 130 | 89%, 79 | 95%, 108 |
| The same, with doubtful notes | | 86%, 68 | 95%, 105 |
| Busy sixteenths off the beat, 125 bpm | 73%, 28 of 136 | 73%, 28 | 79%, 29 |
| The same, with doubtful notes | | 81%, 38 | 86%, 48 |
| Long notes, little repeats, 94 bpm, with doubtful notes | 71%, 8 of 78 | 70%, 4 | 70%, 4 |

- **It works from repetition.** On the first song the bigger model added 121 notes and 120 were
  right. On the third, where little repeats, it added 42 and 8 were right, after 16 minutes.
- **Doubtful notes** are sounds the program heard but did not trust. On the busy song it had heard
  90% of the real notes and written down 66%.
- **The third song has extra notes on beats 2 and 4** while a long note rings: 76% of its invented
  notes are there, mostly the same note again or its octave. They could be the snare drum or quiet
  plucks the reference leaves out. They start as sharply as real notes, so a loudness rule does not
  remove them.

## What did not help

- Letting similar bars vote in plain code. It made the draft worse than leaving it alone.
- `htdemucs_ft`, four times slower, for the same result.
- A rule that lifts notes by an octave, and a shortest note tied to the tempo: better on some songs,
  worse on others.

## Cost

Running our own job is free: GitHub does not charge public repos for standard runners. Claude's part
was not measured. From how long the answers took, at list prices and paid once per song:

- the versions, by a mid-size model: well under a dollar
- the repair of a draft: about 10 to 20 cents by a mid-size model, $1 to $3 by a bigger one

## Not tested

- Loud, distorted modern mixes, slap and ghost notes, five strings, songs that change tempo.
- Triplets, shuffle, and bars that are not 4/4. Both parts count 16 steps to a bar, so these need
  another grid.
- Adding versions to Guitar Pro files made by other programs. Only a file from our own converter
  was tried.

**Before building part 2,** take about three songs with a trusted tab: driving eighths, slap or ghost
notes, and a drummer who doesn't play to a click. Compare three drafts of each: MuScriptor's, ours,
and one from Songsterr's tab maker.

## Method and settings, to pick this up again

- **Pitch and attack features.** Basic Pitch (ONNX) frame and onset strength for B0 to D4. librosa
  pYIN at 11,025 Hz, frame 1024, hop 64, 27.5 to 420 Hz. Attack curve: rise of the log spectrum in
  20–120, 120–400, 400–1200 and 1200–5000 Hz.
- **Attacks.** Weighted mean of Basic Pitch onsets (0.78), the attack curve (0.57) and the app's
  detector (0.13). Keep peaks above 0.51, or above 0.45 for a repeat of the same note, at least
  131 ms apart. Subtract 20 ms.
- **Pitch.** One per attack: the highest sum of Basic Pitch frames (1), pYIN (0.58), Basic Pitch
  onset (1.36) and the app's detector (0.4). Take the octave below if it scores within 17%.
- **Click.** The tempo whose beats, eighths and sixteenths line up best with all attacks in the full
  mix.
- **Strings and frets.** Cheapest path over string, fret and hand position; moving the hand costs
  most, then high frets, then changing string.
- **Doubtful notes for the repair.** Find attacks again with the bar at 0.34 and a shortest gap of 0.7
  of a sixteenth. List what the first pass left out, with a strength from 1 to 9, and tell Claude how
  often each strength is right.
- **The repair prompt.** Say what the program gets wrong (it misses far more than it invents). Ask to
  lay bars with the same figure side by side, and to leave silent bars silent.
- **Setup that ran.** Python 3.11 in two environments: Demucs 4.1.0 with torch 2.5.1 (take the CPU
  build, the default one is 5 GB), and Basic Pitch 0.4.0 on ONNX with librosa 0.11.0. Basic Pitch's
  TensorFlow install clashed.

## Sources

Opened and read: Songsterr's [tab maker][ss-new] and [Plus][ss-plus] pages, the notes of a
[Songsterr downloader][ssdl], [Claude's API
reference][claude], [MuScriptor][mus], [RWC annotations][rwca], [StemDeck's own test][stem] (tuned
Basic Pitch on separated bass: 67% to 77% right), [Demucs][demucs], [Basic Pitch][bp].

Seen only as search summaries, so check before leaning on them: [Songsterr's price][heise],
[Klangio][klang], bass players on [AI tab services][tb1] and [Songsterr's AI][tb2],
[separation scores][mvsep], a [Japanese player's test][note] that calls the results a useful draft and
not a finished tab, and a [paper on AI bass parts][hal] that names unplayable results as the main
problem.

[ss-new]: https://www.songsterr.com/new
[ss-plus]: https://www.songsterr.com/plus
[ssdl]: https://github.com/Metaphysics0/songsterr-downloader
[heise]: https://www.heise.de/en/news/Songsterr-uses-AI-to-create-fairly-accurate-guitar-tabs-from-your-own-recordings-10356152.html
[klang]: https://klang.io/products/
[tb1]: https://www.talkbass.com/threads/best-ai-audio-to-tablature-service-out-there-right-now.1683174/
[tb2]: https://www.talkbass.com/threads/songsterr-recently-released-an-automated-ai-tab-writing-feature.1667303/
[mus]: https://github.com/muscriptor/muscriptor
[musweb]: https://muscriptor.kyutai.org
[mvsep]: https://mvsep.com/en/algorithms
[rwc]: https://zenodo.org/records/18656623
[rwca]: https://github.com/rwc-music/rwc-annotations
[stem]: https://github.com/stemdeckapp/stemdeck/pull/1136
[demucs]: https://github.com/facebookresearch/demucs
[bp]: https://github.com/spotify/basic-pitch
[claude]: https://platform.claude.com/docs/en/api/messages
[note]: https://note.com/cheesegue_/n/n83c494a5f118
[hal]: https://hal.science/hal-05216640/document

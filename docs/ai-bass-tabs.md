# Bass tabs and difficulty versions with AI (December 2026)

Two questions. Can the app make easy, medium, hard and solo versions of a song that already has a
tab? And can it write the tab itself, from the recording, when there is none?

- **Part 1, versions of an existing tab, is built** (`features/versions`, `lib/versions`). It has
  not been run with a real Claude key yet: see Not tested.
- **Part 2, a tab from a recording, is not started.** The numbers there come from trying it on real
  recordings. The test scripts are not in the repo; the method and settings are at the end.

## Short answer

1. **Versions of an existing tab: yes.** Claude writes them, code checks every bar. It needs no
   audio work, and the app shows and plays them as extra parts.
2. **A tab from a recording: yes, as a draft to correct.** Programs find the notes, then Claude
   repairs the draft. On three whole songs 95%, 86% and 70% of the notes came out right. On the last
   two, most bars still had a mistake. Before building this, try [MuScriptor][mus], which may find
   the notes better than our own programs.
3. **Claude does not listen.** Its [API][claude] takes text, images and documents, not audio. It
   tidies and arranges notes that other programs heard.

## 1. Versions of an existing tab

### What it does

The Versions button next to the Part menu (on phones, a row in the Mixer) opens a panel. "Make
versions" has Claude write them in the background, while the song can go on playing. "Only a simple
Easy, free" makes Easy by rule, without Claude. Each version can be made again on its own.

A version is one more part of the song. The Part menu, score, counting, synth, loops, printing, Play
Along and recordings treat it like any other. Practice has its own Version menu and keeps a best
score for each. The coach plans each version as a song of its own, and the progress page draws it
separately.

### Files

| File | Holds |
| --- | --- |
| `features/versions/data/bars.ts` | The form everything uses: bars of `[slot, string, fret, length]` |
| `readBass.ts`, `writeVersions.ts` | From a loaded score to bars, and from bars to extra tracks |
| `parts.ts` | Part numbers, and which track belongs to which part |
| `playerVersions.ts` | Adds versions to a song that is already open |
| `rules.ts`, `easyRules.ts` | The limits and checks. Easy by rule, and the bars that stand in for bad ones |
| `sections.ts`, `versionsJob.ts` | Cuts the song into passages, asks for them, puts them together |
| `versionStore.ts`, `accountVersions.ts` | The copy on this device, and the one in the account |
| `lib/versions/prompt.ts`, `arrange.ts` | The prompt, and the call with its checks. Server only |
| `app/api/versions/route.ts` | One passage per request, behind sign-in and the monthly cap |

### How a version is made

1. Read the bass into bars, 16 slots to a 4/4 bar. Bars with triplets get 3, 6 or 12 slots to a
   quarter note instead of 4.
2. Rate the original from its notes, and leave out the level it already has.
3. Cut the song into passages of about 16 bars, 20 at most, at the section names in the tab. Four are
   asked for at a time. A section that comes back bar for bar is written once.
4. Check every bar in code. Bars that break a rule go back to Claude once, with the reason. What is
   still wrong becomes a safe bar: the original if it fits the level, else one made by rule. The
   panel says which bars those are.
5. Put the passages together and check the joins again.

| Version | Notes in a 4/4 bar | Notes a second | Notes start on | Frets | In words |
| --- | --- | --- | --- | --- | --- |
| Easy | up to 4 | up to 3.4 | beats (every other beat in very fast songs) | 0 to 5 | Mostly the root of each chord. Keep the stops. |
| Medium | up to 8 | up to 6.7 | eighths | 0 to 9 | The original's rhythm and best-known moves, without what is awkward |
| Hard | up to 14 | up to 10 | sixteenths, triplets | 0 to 14 | The original's groove plus fills, octaves and approach notes |
| Solo | up to 14 | up to 10 | sixteenths, triplets | 0 to 20 | A melody with phrases and rests over the same chords |

Hard may always be as busy and as high as the original.

**Hand speed.** Four frets fit under the hand. Past that, allow 25 frets a second, counted from the
start of one note to the start of the next. An open string in between frees the hand. In the two
human tabs checked, 99% of the moves stay under 33 and 13 frets a second.

**What the prompt needs.** State the hand speed as frets per slot at this song's tempo. Allow notes
held over the bar line. Don't demand a note on beat 1, because rock pushes it. Limit sixteenth runs
to 4 notes when the tempo makes them faster than 9 a second. Chord names help little: Claude reads
the harmony from the bass line.

### What the code depends on

- **The Guitar Pro file never changes.** Versions are stored beside it and added to the score in memory
  each time it is read (`loadTab`).
- **Part numbers are saved**, with recordings and as the part last shown. Parts of the file are 0 and
  up, versions always 1000 to 1003. Where only the file's own tracks are meant, use `fileTracks(score)`
  and not `score.tracks`.
- **Versions belong to one exact bass part** (`partKey`: tuning, notes, grid). With another tab they
  no longer fit and are left out. The song then shows its bass.
- **An open song must not stop.** alphaTab's `renderScore` and `loadMidiForScore` go back to the
  start, so `playerVersions.ts` swaps only the private `_tickCache` that the cursor reads. Check this
  after every alphaTab update; its test compares the result with a fresh load.
- **New bars, beats and notes need ids of their own.** A file counts from 0, and so does anything
  loaded beside it. With the same ids an export mixed the first three tracks with the versions.
- **Time.** A request may run for 300 seconds and gives up at 280. A passage that runs out of time is
  asked for again as two halves. The route sends a space every 10 seconds, because Safari drops a
  connection that is silent for a minute.
- **Money.** Finished passages are kept until all are done, so a stop, a reload or a failure doesn't
  pay for them twice. The cost counts towards the coach's monthly cap (`COACH_MONTHLY_CAP_USD`).
- **The model** (`VERSIONS_MODEL`) needs an Anthropic account that keeps data for 30 days. If it
  declines a request, the API tries another model by itself (`fallbacks`).
- **In the account**, versions are a `versions-<time>.json` in the song's folder in Storage. The newest
  wins, whole. `supabase/schema.sql` did not have to change.

To try all of it without paying, start the app with `ANTHROPIC_BASE_URL` set to a small server that
answers like the Messages API, and any text as the key.

### The same in a Claude chat: a skill

`skills/bass-versions` makes the versions in a chat on claude.ai or in Claude Code, without an API key.
Claude writes the notes. A script (`features/versions/skill`) reads the tab, prints the rules and the
bars, checks what was written, and writes one Guitar Pro file with the versions as extra parts.

| | Versions button | Skill |
| --- | --- | --- |
| Paid by | The API key: about $1 to $3 a song | The Claude plan, within its limits |
| Gives | Versions of the song that is open | A file, imported as a new song with its recording |
| Practice | Plays every version | Plays only the original bass. The score plays all |
| Notes | Plain | Hammer-ons, slides, dead notes, slaps and pops too (`marks.ts`), which the app plays |
| Chords | Read from the bass line alone | Named: the key, and the notes of the other parts next to each bar (`listen.ts`) |
| Changes | Make a version again | Ask in words, for a few bars too |

- **Pack it** with `npm run build:skill`. That writes `build/bass-versions.skill`, a zip. Do it again and
  upload the new file after a change to the rules, the prompt or the skill's text.
- **Add it on claude.ai:** turn on "Code execution and file creation" under Settings > Capabilities, then
  [upload the file][skill] where your skills are listed.
- **One set of rules.** The script holds the app's own `rules.ts` and `prompt.ts`, and alphaTab, in one
  file. So nothing has to be installed in a chat, and it opens the newer `.gp` files that Python's
  PyGuitarPro can't.
- **Bars are written under their numbers,** not as a list, so an answer can't slip by a bar and a few
  bars can be changed alone.
- **The names,** like "Bass (Easy)", keep the original the first choice wherever the app looks for the
  bass. They are also how the script finds the versions again in a finished file.
- **Changing a finished file** rebuilds only the versions that change, and never writes over the file it
  was given. Where the original repeats a passage, both places change, except bars that already differed.
  The check lists every bar that changes.
- **Likely wrong notes** are pointed out, not refused: a first note the original doesn't have, or a long
  or strong note that is neither in the key nor in the parts around it. Moving single notes of three
  solos by a fret on purpose, it found 6 in 10. A wrong string mostly gives another note of the key (1 in
  10 found), so `show` prints what was written as note names on the beat, for Claude to read.
- **Don't turn the extra parts down in the file.** alphaTab gives each part two MIDI channels, and past
  16 they wrap around when syncing: a silent version then silences another part.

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
| [Songscription][songsc] | Advertises bass tabs in three levels, and Guitar Pro files on its $10 plan | Bass is in beta, its own guide says levels work only for piano, and [a test][mr] found the rhythm unreliable. Seen only in search results | No |
| Paid bass separation | Slightly cleaner bass on [public tests][mvsep] | $0.06 to $0.45 a song | Only if Demucs turns out too weak |

## Tests

"Notes right" counts missed and invented notes alike. A note is right when it is on the right
sixteenth with the right pitch.

### Versions

First tries, by a mid-size Claude model, without seeing any check results:

| Passage | Versions | Result |
| --- | --- | --- |
| 16 bars of J-pop, 126 bpm, once with chord names and once without | all four, twice | No limit broken, every jump playable |
| 16 bars of fast rock, 194 bpm, tuned B F# B E | all four | The same |
| 16 bars of a busy, melodic rock line, 98 bpm, from a tab a person wrote for Songsterr | all four | The same |
| 66 more bars of the J-pop song, in three sections | hard, solo | No limit broken. One jump too far, which the check found |
| All 130 bars of that song in one request | hard, solo | The solo had 131 bars and ran one bar off near the end. It was thinner too: 4 notes a bar, against 6 when asked by section |

On the J-pop song and the melodic line, every note on beats 1 and 3 of the easy, medium and hard
versions belongs to the chord. In the solos it is 88% to 96%.

Then the prompt the app uses, answered by a bigger model and put through the app's own checks. No bar
was missing, none broke a rule, and none had to be replaced:

| Passage | Notes a bar: original | Easy | Medium | Hard | Solo |
| --- | --- | --- | --- | --- | --- |
| Fast rock, 194 bpm, 20 bars | 6.1 | 3.6 | 5.0 | 7.7 | 5.2 |
| Shuffle in triplets, 13 bars | 7.5 | 3.7 | 5.9 | 8.9 | 6.7 |
| J-pop, 16 bars | 7.3 | 3.7 | 6.6 | 10.4 | 7.1 |
| Slow ballad, already easy, 16 bars | 1.3 | | 5.4 | 8.1 | 6.0 |

On beat 1, easy, medium and hard play the root of the chord in every bar that was checked.

Cheaper models, with the same prompt and checks. Two passages (fast rock, 20 bars; a melodic rock line,
18 bars), all four versions, one try each:

| Model | Bars that broke a rule | The solo |
| --- | --- | --- |
| Mid-size, half the price | 1 of 152 | A melody of its own, higher up the neck |
| Smallest, a fortieth of the price | 0 of 152 | The bass line with a few passing notes |

Whether a solo **sounds** good was not judged. Only rules were checked.

The app itself was run in a browser with a made-up song and a stand-in for Claude: versions arriving
and being switched while the song plays, Play Along, a Practice run, the coach, printing, a stop, a
reload, failures, no key, and phone size.

**Syncing with versions in the file.** Ten RWC recordings, with their published notes as the tab, as
they are and with four more bass parts (made by simple rules, the solo at random):

| Tab | Synced | A typical beat is off by | Beats more than 70 ms off |
| --- | --- | --- | --- |
| Full band | 8 of 10 | 12 ms | 3.7% |
| Full band and four versions | 8 of 10 | 10 ms | 1.1% |
| Only the bass | 7 of 10 | 31 ms | 5.7% |
| Only the bass, and four versions | 7 of 10 | 31 ms | 4.7% |

**The skill.** Each task was done once by Claude with the skill and once without, on made-up songs
(`skills/bass-versions/evals`). A script checked the files, by the app's rules:

| Task | With the skill | Without |
| --- | --- | --- |
| Four versions of a fast song, 93 bars | 7 of 7 checks, 25 minutes | 5 of 7, 22 minutes |
| Something livelier than root notes, 32 bars | 6 of 6, 10 minutes | 5 of 6, 13 minutes |
| Two passages of a finished file changed | 5 of 5, 9 minutes | 5 of 5, 5 minutes |

- Both cost about the same: 180,000 to 340,000 tokens a task.
- Without the skill, "hard" came out easier than the original, the solo had chords, and in one file the
  new line replaced the original bass. Every file opened, and no hand movement was too far.
- What the runs reported was built in afterwards: chords next to the bars, note names, marks, a list of
  what changes, and no copying over bars that were made to differ. The second task, done once more with
  the finished skill: 6 of 6, in 8 minutes.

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
- A whole song in one request, and passages over 20 bars: the first loses count of the bars, the
  second may not be written in time.
- `htdemucs_ft`, four times slower, for the same result.
- A rule that lifts notes by an octave, and a shortest note tied to the tempo: better on some songs,
  worse on others.

## Cost

**Versions.** The panel shows an estimate before it starts: about $1 to $3 for a song of 100 bars
without repeats, all four versions. The length of the answers is measured, but how long Claude thinks
first is a guess (1.5 to 4 times the answer, `estimateUsd`). After the first real songs, compare it
with "These cost $…" in the panel and correct it.

Ways to pay less: the [skill](#the-same-in-a-claude-chat-a-skill); the [API credit][credit] that Max plans
include each month, once claimed; fewer versions; or a mid-size model as `VERSIONS_MODEL`, which costs half
as much and kept the rules just as well in the tests above.

**A tab from a recording.** Running our own job is free: GitHub does not charge public repos for
standard runners. The repair was not measured. From how long the answers took, at list prices and paid
once per song: about 10 to 20 cents by a mid-size model, $1 to $3 by a bigger one.

## Not tested

Versions:

- A real call to Claude from the app: how long a passage takes, what it costs, how often a bar has to
  be replaced.
- How the solos sound.
- The copy in a real Supabase account. The tests use a stand-in.
- Safari and a real phone.
- Guitar Pro files made by Guitar Pro itself. Files from our own converter, alphaTab and PyGuitarPro
  were tried.
- The skill in a real claude.ai chat. It was run by Claude in a container, not on the website. The help
  pages don't say whether a chat takes a `.gp` file: if not, try it zipped, or use Claude Code.

A tab from a recording:

- Loud, distorted modern mixes, slap and ghost notes, five strings, songs that change tempo.
- Triplets, shuffle, and bars that are not 4/4. The test scripts count 16 steps to a bar.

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
[Klangio][klang], [Songscription][songsc] and [a review of it][mr], bass players on [AI tab services][tb1] and [Songsterr's AI][tb2],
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
[songsc]: https://www.songscription.ai/pricing
[mr]: https://www.musicradar.com/music-tech/humans-will-be-doing-all-the-serious-music-transcription-for-the-foreseeable-future-songscription-review
[mus]: https://github.com/muscriptor/muscriptor
[musweb]: https://muscriptor.kyutai.org
[mvsep]: https://mvsep.com/en/algorithms
[rwc]: https://zenodo.org/records/18656623
[rwca]: https://github.com/rwc-music/rwc-annotations
[stem]: https://github.com/stemdeckapp/stemdeck/pull/1136
[demucs]: https://github.com/facebookresearch/demucs
[bp]: https://github.com/spotify/basic-pitch
[claude]: https://platform.claude.com/docs/en/api/messages
[skill]: https://support.claude.com/en/articles/12512180-use-skills-in-claude
[credit]: https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans
[note]: https://note.com/cheesegue_/n/n83c494a5f118
[hal]: https://hal.science/hal-05216640/document

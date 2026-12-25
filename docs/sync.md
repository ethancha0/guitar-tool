# Sync and imports: read this first

How a bass tab ends up in time with a recording, how well, and what is known to be wrong.

_Describes aligner version 4. Last checked 2026-12-25._

**Keep this file true.** In the same commit as a change: move a fixed fault out of the
table, correct a number you measured again, add a dead end you tried. Replace lines
instead of adding to them, and keep it under 130 lines.

| Need | Read |
| --- | --- |
| How the parts work together, what is stored where, recipes, traps | [sync-system.md](sync-system.md) |
| What is being fixed next, and how to tell it's done | [sync-fix-plan.md](sync-fix-plan.md) |
| The measurements behind this file (they stay as written), and what each import error means | [sync-audit-4.md](sync-audit-4.md) |
| Aligner options, tuning, running it by hand or on GitHub | [align/README.md](../align/README.md) |

## The path of one song

```
tab   Songsterr -> lib/songsterr, in the browser (JSON to .gp), or an uploaded file
sound YouTube   -> services/yt-dlp-worker (on Fly, deployed by hand), or an uploaded file
align alignmentQueue.ts -> /api/align (dev), or GitHub Actions align-song.yml (live site)
        gp-to-midi.mjs   tab -> score.mid + bars.json, every bass fretless (starts on time)
        align.py         renders the tab, finds a rough path (first pass)
        refine.py        re-decides every beat near that path (second pass), or in the
                         whole recording if that isn't clearly right. Listens to the bass
                         register by itself too. The match decides if there is a map
        swing.py         finds sixteenths that the band plays late, and moves them
map   points (tab time, recording time) -> songs.sync_map -> buildPlaybackSyncMap
play  <audio> is the clock. alphaTab's cursor follows it through the map.
      playbackAudio.ts swaps an mp3 for a WAV copy first, so jumps land exactly.
      AudioClock says what is heard right now, for scoring, metronome, synth and takes.
```

No map: the player uses the tab's written tempo from 0:00, which is seconds out. It says
why, and links a refused song to `/sync-debug/<id>`. Two places set by hand there are enough
to play on, and "Run the aligner again" starts from them.

## How good it is

Seven real songs, against their own beat and against bass notes timed without the aligner.
madmom, a beat tracker nobody here wrote, puts the beats within 6 ms (`align/check_truth.py`).

| Median, 90% within (ms) | At beats | At bass notes | `truth.json`: offsetSec, tempoPpm |
| --- | --- | --- | --- |
| MIRROR (swings) | 2.4, 5.3 | 6.4, 23 | 1.286, 0 |
| あの夢をなぞって | 3.1, 9.4 | 8.4, 25 | 0.0937, 0 |
| KICK BACK | 2.5, 7.3 | 9.8, 42 | 0.324, 4902 |
| Nemo (bass-only tab) | 2.1, 5.7 | 16, 44 | 1.509, 0 |
| Grammy (bass-only tab) | 4.4, 5.8 | 8.5, 31 | 0.045, 0 |
| DISTANCE (bass-only tab, swings a little) | 1.1, 3.0 | 2.8, 12 | 0.410, 0 |
| If I Don't Text You First (bass-only tab) | 3.5, 8.3 | 14, 50 | 0.169, 980 |

Targets at bass notes: median 10, 90% within 25. On Nemo and If I Don't Text You First,
what is left there is the player's own timing, which the tab shouldn't follow. The cursor
is drawn 11-15 ms behind the sound. The coach calls 25 ms tight, 60 loose. At a virtual
sound card, in Chromium, clicks and takes are within 10 ms of the recording, the synth within
15, and beat 1 after a count-in, or anything with a slowed song, within 20 (one count-in of 16 was 26 early).
With a fifth of the tab's notes at a wrong pitch, a fifth moved and a fifth missing, all
seven still lined up, two of them with about 4% of the beats out.

## Known faults

| Fault | Plan |
| --- | --- |
| A recording that leaves out part of the song (a TV size, a radio edit) lines up when the tab has the whole band. With a bass-only tab of a song made of loops, 6 of 16 were refused, and 8 partly show another time round of the loop, 4 of them with a warning. Two places set by hand in each part of the recording got 9 of those 14 right | not planned |
| A recording that plays a part once more than the tab does: up to a fifth of the beats show the wrong time round | not planned |
| Songs that the old converter imported from Songsterr (until December 2026) lack repeats, and notes after a grace note come late, until their tab is fetched again. The player offers that where it sees the damage (`lib/songsterr/origin.ts`) | 1.1 |
| Swing is one delay for the whole song. A song that swings in parts, or in triplets, isn't followed | 5.5 |
| An uploaded Guitar Pro file where two or more endings close the repeat plays them in the wrong order, because alphaTab does. Songsterr imports get around it (`closeEndingsOnce` in `gp7.ts`) | not planned |
| For a third of a second after a start or a jump, synth and clicks go by how long the last ones took to be heard, which varies. That is up to 110 ms out, and the first beat of every loop falls in it | not planned |
| With a song open on two devices, saving a place by hand on one wipes the places the other set, and can put an old map back | [review](sync-review.md), 1 |
| A song that is refused is tried again on every new device. If it still has an older map, nothing says that it was refused | [review](sync-review.md), 3 and 5 |
| On an iPhone, calibrating probably leaves scoring late, because the clicks don't go the way the song does. Seen in Chromium, not on an iPhone | [review](sync-review.md), 2 |

Not checked: Safari, Firefox, iPhones, real Bluetooth, live songs, Songsterr, YouTube downloads.

## Don't break these

- **Songs never go in the repo.** It is public. They stay in `align/fixtures/`
  (gitignored). Only numbers are committed.
- **Raise `ALIGNER_VERSION`** (`align.py` and `alignerVersion.ts`) with any change to what
  the aligner puts out, once per release. Every song is then lined up again the next time
  it is opened, refused ones too.
- **Load recordings for playback through `toPlaybackAudio`.** An mp3 played as it is lands
  up to 1.1 s from where the browser says after a jump. Its WAV copy lands within 1 ms.
  Takes without `exactSong` are older than that, and only fit the mp3 itself.
- **Ask Songsterr from the browser, and take its no** (`client.ts`). It refuses servers and
  automated tools. [Its rules](sync-fix-plan.md#songsterrs-rules) allow the search, but not
  our download or the bookmark. The owner knows, and decided to keep both (2026-12-25).
- **A YouTube download needs Node** (`--js-runtimes`) and a yt-dlp from the last few weeks.
  A search needs neither. YouTube still refuses some cloud machines: then try cookies.
- **Take the position from an `AudioClock`, and leave `settle` on.** `currentTime` read as
  playback starts runs up to 98 ms ahead of the sound, and stays there.
- **Schedule sounds that go with the recording from `forSounds()`.** The recording is heard
  where the clock says. A sound started on the context comes out later, by 30-40 ms in
  Chromium and more over Bluetooth, unless the recording goes through the context as well.
- **Sync points go through `compensateFlatSyncPoints`.** alphaTab cuts each gap to whole
  milliseconds, which adds up to half a second over a song ([why](sync-audit-3.md)).
- **Ask `SyncMap.holds` before you sound or score a note.** What a recording leaves out, at
  either end or in the middle, is folded into a few milliseconds, all at once.
- **The second pass looks near the first,** and in the whole recording only when that isn't
  clearly right (`CLEAR_MATCH`). From the start, that jumped one song 8 s to a wrong place.
- **Seconds in one tab mean nothing in another.** A song can get a new tab on any device,
  also while a run is out. So sync settings and saves name the tab they are for.
- **A wrong map is worse than none.** Under `MATCH_LIMIT` (`align.py`) there is none. Right
  songs match 0.19 or more, wrong ones up to 0.133, close to the limit of 0.14. Only beats with something of the tab
  to hear count: a bass can rest for half a song. Before changing that, run `stress.py`.

## Dead ends

- Share of "ambiguous" beats as a sign of a bad map: right maps reach 0.82, wrong songs
  start at 0.80.
- Marking single bars by how badly they match: 12% of the marks were right.
- Telling a wrong song by moving the map whole beats (that finds a shifted map: `_elsewhere`),
  or by the typical match alone. It finds beats that match by jumping, so jumps count too.
- Tuning by the distance to the nearest attack (`evaluate.py`): a map a whole beat out
  still scores well. Snapping points to attacks (`--snap`) brought nothing.

## Check your work

```bash
npx vitest run features/player features/library lib/songsterr lib/youtube services
python -m unittest discover -s align      # the second pass on made-up music, a minute
python align/bench.py align/fixtures/*    # how far each beat is from where it sounds
python align/stress.py align/fixtures/*   # damaged and wrong recordings: refused? misplaced?
node scripts/sync-lab/run.mjs             # playback: clicks, synth, count-in, takes at the speaker
```

`bench.py` and `stress.py` need songs with a `truth.json`, which only exist where someone put
them (values above). The rest makes its own. Say so if you didn't run one that applies.

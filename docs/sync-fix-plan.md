# Sync and imports: the fix plan

_Status: phases 1 to 4 are built (2026-12-25) and wait to be merged: see
[Progress](#progress). What is left needs you, or a real phone or song:
[the list](#what-only-you-can-do), and phase 5. This covers everything
[sync audit 4](sync-audit-4.md) found, proven or only suspected._

## The short version

Four phases of fixes, and a fifth for what is only suspected. BRB, the song phase 3 waited
for, came with three more, all with AI-made tabs of just the bass. They showed one more
fault: [3.8](#38-tabs-with-only-a-bass).

| Phase | What changes for the player | Needed first |
| --- | --- | --- |
| 1. Imports | Songsterr and YouTube work on the live site. Repeats and grace notes come in right | Error messages, one line in the browser console, one deploy |
| 2. Playback | The tab stays with the recording after a jump or a loop. The practice view judges timing fairly | Nothing |
| 3. Aligner version 4 | Songs with an intro, a missing end or another key line up instead of being refused | BRB, and a few more songs |
| 4. Messages and waiting | No more false "may be a beat off". A failure says what to do next | Nothing, but 4.1 builds on 3.1 |
| 5. Suspected, not proven | Depends on what the checks find | A phone, headphones, a few minutes |

## Progress

Built and tested on the branch. Nothing here is live until the branch is merged.

| Item | Result |
| --- | --- |
| 1.1 Repeats, endings, grace notes | A repeated section plays as often as Songsterr says, each ending on its own time round, also with three or more of them. Grace notes take no time from the bar. Every bar of the five sample tabs adds up. For a song imported earlier, the player says when its tab is damaged and offers "Get it again": the song keeps its recording, gets the new tab and is lined up again. It works through the bookmark too |
| 1.2 Songsterr from the browser | Search, track downloads and conversion run in the browser. The search uses the address Songsterr documents for other apps. Our server is only asked for lookups when the browser can't read the answer, and never after a clear no. Then the dialog offers the bookmark, and says that a Guitar Pro file from Songsterr Plus works too. Links that name a revision (`…-tab-s14t5/r77`) are read, and difficulty goes up to 8, not 5. Tried in a real browser, with Songsterr's answers played back from saved files or made after its own description. **Not tried against Songsterr itself**: it refuses the machine this was built on. Its rules don't allow the download, and [you decided to keep it](#songsterrs-rules) |
| 1.3 YouTube on the live site | Every call gives yt-dlp Node to work with. The worker logs its warnings, names its version with each error, and has it update itself once a day. Its self-update is tried only with a stand-in. **Searching works against the real YouTube**: from the app's dialog, through the worker, 8 results in under 3 s. A download couldn't be tried, because YouTube took the machine this was built on for a robot, whichever version asked. The worker can meet the same ([5.10](#phase-5-suspected-not-proven)). **Live once you deploy the worker** |
| 1.4 YouTube on a development machine | A search takes the results as listed, so one bad video no longer fails it, and keeps them when yt-dlp ends with an error. Against the real YouTube that takes under 2 s. It took 9.6, because every video was opened. An installed yt-dlp comes before the bundled one. The year next to a result is gone, because the list doesn't have it |
| 1.5 Say what went wrong | The dialog names parts that didn't download, with "Try again", and above all the part you picked. It also names bars of that part that don't add up. A link to one revision gets that revision. When Songsterr doesn't answer, YouTube is searched for the same words anyway. "Blocked" and "out of date" are two messages |
| 2.1 Jumps in mp3s | 40 jumps and 12 loop passes while playing, in two variable-bitrate songs: all within 1 ms. It was up to 1.1 s. The Recordings page plays the exact copy too. Takes recorded before it play with the mp3 itself, because their marks carry its error |
| 2.2 Practice view clock | Within 2 ms after each of 20 starts. Without the fix it ran 67-91 ms ahead in the same test |
| 2.3 Reference synth | 23 starts and jumps in the player, and 25 more with the string sounds that came with `main`. From a third of a second in, notes are scheduled typically 1 ms from the recording, 95% within 6. Before that, typically 8 to 16 ms, and up to 90, on the slow test machine |
| 2.4 Sounds the app adds, at the speakers | Found after the audit, which had measured playback against what the browser reports and not at the speakers. Clicks, synth, takes and the count-in all came late there, by the output's delay, and Chromium plays slowed songs past the position it reports. The count-in into a slowed song was also up to half a beat off. [Before and after](#24-sounds-the-app-adds). Anyone can now check it with [the lab](../scripts/sync-lab/README.md) |
| 3.1 Judge the finished map | A song is refused when its finished map matches badly, whatever the first pass looked like. The map's jumps count against it, because the median match the plan named also came out high for wrong songs that jump around. A second pass that starts in the wrong place now finds its way back. Tried on 234 pairings of a tab and a recording, seven of them real songs with an intro, a missing start or end, or a change of speed or key: all 106 right ones are accepted and all 128 wrong ones refused. One accepted map is bad: a made-up live band whose tempo wanders by 5%, with 28% of its beats half a beat out |
| 3.2 The right instruments | Tracks get a channel each, but only in a tab where two different instruments would share one. KICK BACK: 90% of beats within 30 ms, from 78, and 1.7% more than 60 ms out, from 12.8%. At its bass notes 90% are within 45 ms, from 48, but the median went from 10 to 13 |
| 3.3 Recordings in another key | The aligner tries the tab as written and moved to its best guess of the recording's key, and keeps the better match. All 24 recordings moved by half a semitone to three semitones line up, 90% of beats within 3-31 ms. The player says how far off the recording is, and that Play Along can then only check the timing |
| 3.4 Swing | The map follows sixteenths that the band plays later than written. On MIRROR 90% of the bass notes are within 23 ms, from 51. On DISTANCE, the second swung song, within 12, from 21. The five other songs and five made-up recordings without swing get nothing. The coach's backing track leaves these points out, because it speeds the recording up and slows it down along the map |
| 3.5 Tempo changes inside a bar | Every beat lands within 1 ms of where alphaTab plays it, in the aligner and in the player's own beat grid. A pickup bar no longer counts beats it doesn't have, which came a second time in the next bar |
| 3.6 Squeezed endings | When the recording stops before the tab does, the map keeps the song's pace to its last moment. It used to squeeze the rest of the tab in there. Clicks, synth, Play Along, the practice view and the coach's backing track leave out what the recording doesn't have. Tried in the app with the last 12 s of MIRROR and KICK BACK cut off, and the first 8 s of MIRROR and あの夢をなぞって: playing into the edge, starting beyond it and looping across it. No clicks or notes piled up |
| 3.7 Version 4 | Every song is lined up again the first time it's opened on the new version. A song that an older version refused is tried once more too, also when it was lined up by hand since: that work is kept, and the aligner starts from it |
| 3.8 Tabs with only a bass | The four new songs are right from start to end, 90% of beats within 3-8 ms. The other three got better too: KICK BACK from 30 to 7. The tab can be quite wrong: with a fifth of the notes at a wrong pitch, a fifth moved and a fifth missing, all seven songs still line up |
| 3.9 Recordings with a part cut out | When the usual search isn't clearly right, the aligner looks for every beat in the whole recording, and may leave a stretch of the tab out. MIRROR, KICK BACK and あの夢をなぞって line up as a made-up TV size, as a radio edit and as either half, 90% of beats within 5-11 ms. The four songs with a bass-only tab are made of loops, and there only 2 of 16 cuts are right all the way: 6 are refused, and 8 partly show another time round of the loop, where much the same notes are played. Two places set by hand in each part of the recording got 9 of those 14 right, and none refused. No wrong song got through (128 tried). In the app the cursor jumps over what is missing, and the clicks, the synth, the count-in and the coach's music leave it out. Tried there with the TV sizes of MIRROR and KICK BACK |
| 4.1 Warn only when it's true | A warning now means a weak match, or beats that would match better somewhere else. None of the seven real songs gets one, and neither did any of the 106 pairings that line up right. It says "Timing may be off in places" and links to checking it. Bars are only marked when they match better somewhere else |
| 4.2 A refused song | The player gives the reason with both lengths ("The tab (2:57) and the recording (3:14) don't match") and links to lining it up by hand. That page didn't work for a song with no map: a place set by hand moved only two seconds either side of it, and never reached the account. Now the tab runs straight from one place to the next. In the app, on MIRROR, two clicks took it from 1.3 s out to within 45 ms, and running the aligner from there to within 5 |
| 4.3 A dropped connection | It isn't stored as a failure any more and is tried again on the next open. It no longer uses up the one re-run after an aligner update either. Tested with a stand-in aligner and Supabase |
| 4.4 Slow runs | The app looks for the map for 20 minutes, as long as the job may run. It holds the player for ten of them at most, and only for a song's first map. The packages are kept between runs, for a week after the last one. Installing them took 23 s in a clean Ubuntu, without asking the mirrors for anything. When GitHub's machines have moved on from them, one run fetches them again and keeps those (tried with one missing and with one too old). Every step that can get stuck has a time limit, so the app hears of it. **Not run on GitHub yet**: check the second run there |
| Review: a new tab for a song | After "Get it again" the open player was dead until a reload, and the new tab could end up on the old tab's map: from another device, or from a run that was still out. The sync settings now say which tab they are about, a new tab gets a place of its own in the account, and a run only saves while the song has the tab it read. Tried in a real browser with the real aligner, also with the song open in a second tab, and the run's script against a stand-in account |
| Review: waiting, and places set by hand | On the live site, one place set by hand on a refused song started a run on every open, and held the player for it. Places set by hand before an update were lost. A run that never reported back held the player for 20 minutes on every open, and kept other songs from being lined up. Two places that contradict each other crashed the player. A place set just as a run finished undid that run. All fixed, with tests that play the live site from end to end |
| Review: imports | Independent reviewers went through the finished work. A song with a third ending, or endings that take turns, played them in the wrong order. Opening a second tab of the same song while the first was downloading could bring in the first. A YouTube download that finished late replaced the file you had dropped in meanwhile. After an import through the bookmark, Back did nothing. All fixed, and tried in a real browser with stand-ins for both sites |
| Review: the aligner and its job | A bass that rests for long stretches counted against the match, so a right map got a warning. Rests don't count now, which also sets right and wrong songs further apart: 0.189 and up against 0.111 and down (it was 0.176 and 0.109). The guess of another key was wrong on seven of seven made-up recordings and is right on all of them, and on 44 real cases. Places set by hand on a recording that leaves out part of the song got it refused. They now help to find the rest. Two places closer than 20 ms crashed the aligner. A GitHub run that got stuck never told the app. All tried again on the same 234 pairings and 50 cut recordings: the same maps as before, or better ones |
| Housekeeping: tests | The three tests that needed `monster.gp` build a small tab themselves. All 1435 tests pass, and the production build works. `bench.py`, `stress.py` and `sweep.py` no longer reuse a tab that an older converter made |

## What only you can do

| | What | Decides |
| --- | --- | --- |
| j | ~~Decide if the app may take tabs from Songsterr without a Plus plan~~ Decided: [they stay](#songsterrs-rules) | Whether the download and the bookmark stay |
| a | Merge the branch, and deploy the YouTube worker (the command is under 1.3). Then, on the live site, search Songsterr once, search YouTube once and import from YouTube once. If one fails, note exactly what it says, and open the worker's health page (`https://learn-guitar-ytdlp.fly.dev/health`, going by `fly.toml`) | Whether 1.2 and 1.3 work on the live site. From the machine this was built on, only YouTube's search could be tried |
| b | Only if the Songsterr search fails: with the app open, run the line below in the browser console and note what it prints | Whether Songsterr turns browsers away too |
| c | ~~Send BRB: the tab and the recording~~ Sent, and it lines up | Whether 3.1 can ship |
| d | Send the older test songs from `align/fixtures/` on your computer, or run `bench.py` there before and after | That phase 3 breaks nothing |
| e | Send 2-3 more songs: a live take without a click, a strong swing or shuffle, a real TV-size opening. Tempo changes or slapping in one of them would help too | 5.4, 5.5, 5.8 |
| f | Listen to the three ear-check clips (sent in the chat, not in the repo). Is every click on a bass note? | Whether the bass-note scores can be trusted |
| g | Open a song on an iPhone or in Safari, and once with Bluetooth headphones. Is the cursor on the note you hear, also after a jump? Is the metronome on the beat? | 5.1, 5.2 |
| h | Look at the install step of the second song that GitHub lines up. It should take under 30 seconds | 4.4 |
| i | Say whether the 19 stray copies can go | Housekeeping |

```js
fetch("https://www.songsterr.com/api/search?pattern=muse&size=1").then((r) => r.json()).then(console.log, console.error)
```

## Phase 1: imports

Built. Before that, the shape of 1.2 depended on (b). Now the app tries the browser first
and falls back to the bookmark by itself.

### 1.1 Songsterr tabs: repeats, endings, grace notes

- **Problem:** repeats are dropped (a tab came out 16 s short), and notes after a grace
  note come up to 0.5 s late.
- **Fix:** read Songsterr's real fields: `repeat`, the `alternateEnding` list and
  `graceNote`. Bring the change and its tests over from
  [songsterr-downloader](https://github.com/Metaphysics0/songsterr-downloader)
  (commit 097ee38) and keep its MIT notice.
- **Where:** `lib/songsterr/revision.ts` (types), `lib/songsterr/gp7.ts:290` (bars) and
  `mapBeat` (beats).
- **Also:** add up every bar after converting, and warn in the import dialog when one
  holds more or less than its time signature. That catches the next field Songsterr adds.
- **Songs already imported** can't be repaired from what is stored. The app knows which
  came from Songsterr (`songsterrSource`), so offer to fetch those tabs again.
- **Done when:** the tests pass, the sample song's bars with grace notes are exactly
  full, and the cursor plays a repeated section twice.

### 1.2 Songsterr: ask from the browser

- **Problem:** Songsterr very likely refuses the live site's server since November.
- **Fix:** do the lookup, the track downloads and the conversion in the browser, as
  songsterr-downloader now does. The code in `lib/songsterr/` uses only `fetch` and
  alphaTab, so it can move. The made-up browser headers in `http.ts` go. Keep the server
  route for local development, where that project says links still work.
- **If the console line prints a song:** the search box stays as it is.
- **If it prints an error:** the search box opens Songsterr in a new tab, and a bookmark
  button clicked on the song's page sends the tab to the app. Check that data strictly,
  because anyone could make such a link. Their `tab-meta.ts` does this. A phone can't
  easily use the bookmark, so uploading a `.gp` file stays the way in there.
- **Done when:** three songs import on the live site.

#### Songsterr's rules

Songsterr could be asked from here for the first time on 2026-12-25. It answered both the
old search address and the documented one with a 403, `ERR_ACCESS_POLICY`: automated tools
may not fetch tabs, and shouldn't look for another way in. That is most likely what the
live site's server gets too. Its [rules for tools](https://www.songsterr.com/ai.txt),
updated the day before, say:

- Looking a song up through [`/api/search`](https://www.songsterr.com/openapi.json) is
  fine, with a link to its page.
- Downloading a tab as a Guitar Pro file belongs to Songsterr Plus, which is paid. Tools
  are asked not to give people the same thing without it, and not to read raw tab data.
- Going around Plus breaks its terms, and can cost you your access.

The app's search keeps to that. The download reads raw tab data, and so does the bookmark,
from the page you have open. Both were built before these rules could be read.

**Decided on 2026-12-25: both stay,** for the owner's own practice, knowing the above. The
other choice was to take them out. The dialog would then find the song and open its page,
and the owner would download the Guitar Pro file there with Plus and choose it in the app.
That works today too.

### 1.3 YouTube on the live site

- **Problem:** yt-dlp has no JavaScript runtime, which YouTube needs, and it is as old as
  the worker's last deploy.
- **Fix:** pass `--js-runtimes node` in every call. Stop hiding its warnings: log them,
  and send the yt-dlp version along with each error. Let the worker update yt-dlp once a
  day (`yt-dlp -U`), so it doesn't go stale again. That isn't tried yet, and the worker's
  user needs permission to replace the file.
- **What the real YouTube showed (2026-12-25):** a search needs neither of the two. The
  worker as it is on `main`, with a yt-dlp from August, found 8 songs in 1.4 s. So if the
  *search* fails on the live site, most likely the worker doesn't answer (open `/health`),
  or Songsterr failed first and YouTube was never asked (1.5). Opening a video is another
  matter: this machine was refused with every version, while searches went on working.
- **Where:** `commonYtDlpArgs` in `services/yt-dlp-worker/ytdlp.mjs`, its `Dockerfile`,
  `lib/youtube/download.ts`, `lib/youtube/search.ts`.
- **Then you deploy it**, from `services/yt-dlp-worker`:

  ```bash
  fly deploy --no-cache
  ```

- **Done when:** a search and a download work on the live site, and `/health` shows a
  version from this month.
- **If YouTube still refuses,** it is a real block. Cookies from a throwaway account can
  help then, but only once the runtime is there. Uploading the audio always works.

### 1.4 YouTube on a development machine

- **Problem:** one unavailable video fails the whole search, and the yt-dlp that came
  with `npm install` is never updated.
- **Fix:** add `--flat-playlist`, keep the results when the exit code is 1, and use an
  installed yt-dlp before the bundled one.
- **Done when:** a search with an unavailable video in it still shows the others.

### 1.5 Say what went wrong

- A track that fails to download is only mentioned in the server's log. Show it in the
  dialog, above all when it is the bass.
- A link to one revision of a tab downloads the latest, because the dialog sends only the
  song's number (`ImportSongDialog.tsx:727`). Send the revision too.
- A failed Songsterr lookup also stops the YouTube search. Run the two separately.
- "YouTube refused this server's IP address" appears for an outdated yt-dlp too. Tell
  them apart, and put the runtime before cookies in the worker's README.
- **Done when:** each case has a test and its own message.

## Phase 2: playback

### 2.1 Jumps and loops in mp3s

- **Problem:** after a jump in a variable-bitrate mp3 the browser plays a spot up to
  1.1 s from the one it reports.
- **Fix:** when a recording is an mp3, decode it and play a WAV copy. One helper, used at
  the three places a recording is loaded. The stored file, the upload and the aligner
  keep the original, so songs already imported are fixed too.
- **Where:** `AlphaTabPlayer.tsx:927`, `PracticeStage.tsx:194`,
  `features/coach/data/backing.ts:75`. `encodeWav` is mono today and needs stereo.
- **Cost:** about 0.5 s while the tab loads, and 10 MB of memory per minute of music.
- **If that is too much for a phone:** the same mp3 data in an m4a file jumps just as
  exactly at a tenth of the size, but starts 24 ms out from 0:00. That would need solving.
- **Done when:** 20 jumps and 5 loops in each variable-bitrate test song land within
  10 ms.

### 2.2 Practice view clock

- **Problem:** it runs 81-88 ms ahead, so notes played in time are judged late.
- **Fix:** add `settle: true` to the clock at `PracticeStage.tsx:353`, as every other
  view has.
- **Done when:** the clock is within 10 ms of the sound after 20 starts.

### 2.3 Reference synth

- **Problem:** it sounds 25-88 ms before the recording. This is item 2.1b in
  [play-along-plan.md](play-along-plan.md).
- **Fix:** start it from the settled clock, not from the position read at the moment of
  play (`AlphaTabPlayer.tsx:554`, `PracticeStage.tsx:445`).
- **Done when:** the two sound within 10 ms of each other after 20 starts and jumps.

### 2.4 Sounds the app adds

- **Problem:** the browser reports the song's position as it is heard. A sound started on
  the audio context still has the output to go through, so it comes out later. Chromium
  also plays a slowed song 15-34 ms further on than it says (24 on seven songs), which at
  half speed is 50 ms of waiting.
- **Fix:** `AudioClock` adds the second to its position, and `forSounds()` takes the first
  off for whatever is scheduled along with the song. The count-in starts the song 60 ms
  early. The guess at the bass's own delay, used until it is measured, no longer counts a
  slow output in.
- **Found later, by [the lab](../scripts/sync-lab/README.md):** the count-in took alphaTab's
  position for the tab's. alphaTab counts the time it takes to play, so on a slowed song it
  counted into another place, off the beat unless that happened to be on one. Into bar 21 of
  the lab's song, at 75%, the song came in 236 ms early. It uses `tabTimeSec` now, and comes
  in within 12.
- **Done when:** all of it is within 15 ms of the song at a sound card. It is, except at
  half speed and behind the slow card at 75%, where 18 ms are left. The count-in varies by
  20 from one start to the next, because the browser takes 40 to 75 ms to start.

| Milliseconds after the song, at a virtual sound card (Chromium 159, 32 ms of delay) | Before | Now |
| --- | --- | --- |
| Metronome at 100% | 36, 39 | 3 to 9 |
| Metronome at 75% | 64 | -5 |
| Synth, where a note rises fastest. 6 of it is its limiter | 47 | 13 |
| A take played with the song: 100%, 75%, 50% | 41, 60, 63 | 8 to 9, 1 to 3, -18 |
| Count-in: the song's beat 1 after its place | 53 | -19 to 7 |
| With a card 150 ms slow, as Bluetooth is: metronome at 100% | 143, 153 | -5 to 7 |
| The same at 75%, and the count-in | not measured, 70 | -18, -4 to 12 |

## Phase 3: aligner version 4

All of it goes out together and the version goes up once, so each song is lined up again
once, not six times.

### 3.1 Judge the finished map, not the first pass

- **Problem:** an early check refuses recordings that the second pass gets right.
- **Fix:** always run the second pass, then refuse when `refineEvidenceMedian` is under
  0.09. `refine.py` already reports that number. Over 64 maps the right ones score 0.117
  or more, the wrong ones 0.068 or less. If the second pass can't run, keep today's check.
- **Where:** `align.py:897-934`.
- **BRB comes first.** The early check was added because of it. If its wrong map scores
  above the limit, stop and find a second sign before shipping this.

### 3.2 The right instruments

- **Problem:** in tabs with more than about 8 tracks, instruments share a MIDI channel
  and the aligner hears the wrong ones.
- **Fix:** in `gp-to-midi.mjs`, give each track its own channel, but only when two
  different instruments would share one. Drums stay on channel 10. With more tracks than
  channels, tracks with the same instrument share, and never the bass.

### 3.3 Recordings in another key

- **Problem:** a recording a semitone off is refused or lined up in the wrong place.
- **Fix:** ask SyncToolbox for the best shift (`compute_optimal_chroma_shift`) before the
  first pass, and move the tab's notes by it in both passes.
- **Also:** tell the player how far off it is. The tab's notes will clash with that
  recording, and a player who retunes to match it gets marked wrong when Play Along
  checks notes.

### 3.4 Swing

- **Problem:** sixteenths written straight but played late make the tab early between
  beats.
- **Fix:** measure how late the written sixteenths sound in the mix, compared with the
  same measurement on the tab's own rendering. Add points inside the beat only when the
  delay is 12 ms or more, on 40 or more beats, more than 4 standard errors clear of the
  written spot, and within 10 ms in at least 70% of 32-beat blocks.
- One more swung song has to pass before this ships.

### 3.5 Tempo changes inside a bar

- **Fix:** add up the time through each change instead of using one tempo for the whole
  bar (`gp-to-midi.mjs:119`).

### 3.6 Squeezed endings

- **Fix:** when the recording stops before the tab, end the map at the last bar it holds
  (`clip_to_score_end`). Check what the cursor does after that point.

### 3.7 Version 4

- Raise `ALIGNER_VERSION` in `align.py` and `alignerVersion.ts`.
- **Retry refused songs too.** Today a refused song is never tried again
  (`alignmentQueue.ts:389`), so a better aligner wouldn't reach the songs that need it
  most. Save the version with the failure and retry once per version.
- Stamp the version on maps made with "Re-run DTW" (`SyncAnchorEditor.tsx:110`).

### 3.8 Tabs with only a bass

- **Problem:** such a tab has little in common with a whole band. Its notes match the
  drums as well half a beat off. Version 3 put "If I Don't Text You First" 0.3 s early for
  its first minute and a half, and 38 s of "DISTANCE" a whole beat out.
- **Fix:** compare the bass register by itself too (`features` in `refine.py`). Play the
  tab's bass with a sound that starts on time, because the old one was 18 ms late.
- **Done when:** the four new songs are right from start to end.

### 3.9 Recordings with a part cut out

- **Problem:** a TV-size opening or a radio edit leaves out part of the song. The first
  pass has to fit the whole tab into it and gets lost. Of 10 made-up TV sizes all are
  refused. With 16 bars out of the middle, some are refused and some partly off.
- **Fix:** before giving up on a song, look for each part of the tab in the whole
  recording. Only if that lets no wrong song through.

### Phase 3 is done when

All of it is.

| Check | Before | Pass | Now |
| --- | --- | --- | --- |
| `stress.py`: good recordings refused or misplaced | 13 of 18 | 0 of 18 | 0 of 18. With the four new songs and the cut recordings of 3.9, 3 of 63 are refused, all three of them cut |
| Wrong songs accepted, `stress.py` and the wider set | 2 of 13 | 0 | 0 of 7, and 0 of 128 |
| BRB | An earlier pair of tab and recording was refused. The one sent for this lined up, 90% of beats within 22 ms | Right, or still refused. Never wrong | Right, 90% of beats within 6 ms |
| KICK BACK, 90% of beats within | 78 ms | 30 ms | 7 ms |
| MIRROR, 90% of bass notes within | 54 ms | 25 ms | 23 ms |
| The other songs, median at beats | 1-5 ms | No worse | 1-4 ms |
| A made-up tab with a tempo change on beat 3 | Beats misplaced | Within 1 ms of alphaTab | Within 1 ms |

KICK BACK and three of the four new songs still miss the target at the bass notes: 90%
within 31 to 50 ms, against 25. Check the note marks by ear (f) before working on that.

## Phase 4: messages and waiting

### 4.1 Warn only when it's true

- Show "may be a beat off" only when the match is close to the limit. Repetition and
  tempo changes stop being reasons: they flagged two of three good songs.
- Stop marking bars as unreliable on a song that matches well. 121 of 124 such marks were
  false, and marking bars by their own match was tried and doesn't work.
- The repetition warning was added for one song with a wrong section. Check that song
  again if its files are still around (d).

### 4.2 A refused song

- Say why, and link to the page for lining it up by hand (sync-debug). First check that
  the page works for a song that has no map yet.
- Keep "Try again" only for failures where trying again can help.

### 4.3 A dropped connection

- Don't save it as a failed alignment. Keep a reason next to the message, and retry when
  the song is next opened.
- The same goes for the one re-run a song gets after an aligner update. Today a dropped
  connection uses it up (`alignmentQueue.ts:365`).

### 4.4 Slow runs

- Wait as long as the job is allowed to run, 20 minutes instead of 10
  (`DISPATCH_TIMEOUT_MS` in `alignmentQueue.ts`).
- Cache the fluidsynth packages in `align-song.yml`. One install took 9 min 18 s.
- **Done when:** the install step takes under 30 s on a second run.

## Phase 5: suspected, not proven

Find out first, then decide.

| | What might be wrong | How to find out | If it is |
| --- | --- | --- | --- |
| 5.1 | **Safari, iPhone, Firefox.** Only Chromium was tested. Jumps may be off there too, or 2.1's copy too heavy for a phone | Open a song with a variable-bitrate mp3, jump to three places, and see if the cursor is on the note you hear | 2.1 should fix it. If memory is the problem, use the m4a form |
| 5.2 | **Real speakers and Bluetooth.** 2.4 was measured in Chromium at a virtual sound card, also with one that is 150 ms slow. It relies on the browser knowing its output's delay, which it may not over Bluetooth | With the metronome on, listen for clicks beside the beat, on speakers and on Bluetooth | A delay setting per device |
| 5.3 | ~~**Repeats.**~~ They work. Three of the audit's tabs write some parts out twice. With those folded into real repeats and endings, the aligner gets exactly the same notes and beats. In the app, BRB's tab with repeats plays through them as exactly as the rest. A loop inside a repeated part plays its first time round | Done, 2026-12-25 | |
| 5.4 | **Live or drifting recordings.** Made-up ones line up. No real one has been tried | One live song through `bench.py` | Let the second pass change tempo more freely |
| 5.5 | **Swing that changes, or triplet shuffle.** 3.4 was built on one song | Two or three swung songs | Measure it per section |
| 5.6 | **Long YouTube songs.** An m4a over about 4 min 40 s may pass Vercel's 4.5 MB reply limit | Import a six-minute song on the live site | The browser fetches the audio straight from the worker, with a short-lived link |
| 5.7 | ~~**Several songs at once.**~~ One of three had failed with "Failed to fetch", cause unknown. It didn't come back: five songs imported in five tabs and lined up at the same time came out as they do one by one. If a connection does drop, the song is tried again the next time it is opened (4.3) | Done, 2026-12-25 | |
| 5.8 | **The match limit in 3.1.** It rests on seven real songs and a few made-up ones. Right maps match 0.189 or more, wrong ones 0.111 or less, and the limit is 0.14 | Put every new song through `stress.py` | Move the limit, or add a second sign |
| 5.9 | **My note marks.** Nobody has checked them by ear | The three clips (f) | Score the bass notes again. The beat scores don't depend on them |
| 5.10 | **YouTube takes the worker for a robot,** as it did the machine this was built on: "Sign in to confirm you're not a bot" for every video | Import one song from YouTube on the live site. If it's so, the dialog says that YouTube takes this address for a robot | Open a video once per import, not twice (yt-dlp's `--load-info-json`). Then cookies, as the [worker's README](../services/yt-dlp-worker/README.md) says. Choosing a file always works |

## Housekeeping

- Three tests read `align/fixtures/monster/monster.gp`, which is only on your computer, so
  they fail on every fresh checkout. Have them build a small tab themselves. The other
  1,058 pass.
- 19 stray copies such as `lib/coach/pricing 2.ts` were committed on 2026-12-23. Nothing
  imports them. 17 are identical to the real file, and `live 2.ts` and `livePrompts 2.ts`
  are older versions. Delete them once you agree.

## Not planned

- **Following the bass player instead of the beat.** On あの夢をなぞって the bass sits
  12-13 ms behind the beat. The tab should show where the note belongs.
- **Getting past YouTube's or Songsterr's blocks with proxies.** Asking from your own
  browser and uploading files cover it.

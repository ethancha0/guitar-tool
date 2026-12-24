# Voice coach audit 2 (24 December 2026)

A second look at `/coach`, judged against one goal: a video call with a great bass teacher for
one beginner on earphones. The first audit is [ai-coach-audit.md](ai-coach-audit.md); nothing
from it is repeated here unless something new was found. Ideas for what to build next are in
[coach-ideas.md](coach-ideas.md).

**How things were checked.** *Ran, app*: the built app in headless Chrome with a pretend player,
a speech recognizer and voice that can be fed and timed, and a stand-in for Claude. *Ran*: the
real module run on made-up notes. *Read*: follows from the code. *Docs*: OpenAI's documentation,
**from search results only**: the pages could not be opened from this machine. No real bass,
microphone, Claude or OpenAI call was used. Line numbers are as of commit `5772e2d`.

## Verdict

The base is right: the browser measures, the model talks, and the measuring is careful. But the
lesson built on it is a grader with a voice: play to a click, hear a verdict, again 5 bpm faster.
It doesn't yet change what it teaches when the same mistake comes back, and "clean" is so strict
that a beginner will seldom hear it. The newest listening rule (late notes) works on the recording
it was made from and fails about half the time on the plainest form of that mistake. Fix those
before adding anything, and keep one voice the app controls.

## Top 5 changes

| # | Change | What the player would notice |
| --- | --- | --- |
| 1 | **Make "clean" reachable.** Today every note must be within 60 ms and half within 25 ms. With a timing spread of 30 ms, an 8-note take is clean 59% of the time and three in a row 21%; at 40 ms, 24% and 1%. Bars only become "solid" after three in a row. (Finding B1.) | Bars turn solid in a normal week of practice, and "Clean" is heard for takes that sound clean. |
| 2 | **Line notes up by order first, then judge the timing.** One note held too long, with the rest one note behind, is called "wrong notes, play slower" 20 to 40% of the time and "missed" another 20%. (B2.) | "Right notes, you waited too long before fret 3" every time that happens, not a different verdict each take. |
| 3 | **Stop losing what the player says.** Questions in the count-in were ignored, a question that cut the coach off left the lesson stalled, and short phrases over the coach are dropped unless "I'm on headphones" is on, which is off by default. (A1, A2, A7; two fixed here.) | They can ask "which fret?" at any moment, get an answer, and be counted in again without saying "again". |
| 4 | **Change the teaching when a mistake repeats.** The measured verdict for the same wrong note is word for word the same on takes 1, 2 and 3, and nothing counts the repeats. (C1.) | Third time round the coach isolates the two notes, slows down, or plays it back, the way a teacher would. |
| 5 | **One voice the app controls.** Speak every measured sentence through our own playback; use GPT-Live, if at all, as ears and small talk. See "One voice or two". (D1 to D4; the silence after a take has a safety net here.) | The coach never goes silent after a take and never rewords a number. |

## The eight moments

| Moment | What happens now | What a great teacher does | Gap |
| --- | --- | --- | --- |
| First lesson, "never played", no song | Claude sets four open notes at 50 to 65 bpm, the app plays them ("Listen first"), 1.5 s, two bars of click, then judges. About 10 s from the coach's last word to the first note (*Ran, app*, at 100 bpm). | Checks the bass is in tune, shows how to pluck, plays with them. | No tuning check anywhere. A flat open string gets "Watch the E on the E string, fret 0. Play it again slowly", and 10 bpm slower (*Ran*, C3). |
| Song with a goal two weeks off, "just the chorus" | With one chorus: starts it at once. With "Chorus 1" and "Chorus 2": goes to Claude, a second or two slower. The goal isn't changed. As a goal ("my goal is just the chorus"), `set_goal` with "Chorus" matches nothing and only the log says so (*Ran*, C5). | Starts the chorus. | Small. The quick path misses the commonest wording when a part repeats. |
| Right notes, one held too long | Depends on luck: "rhythm" about half the time, else "wrong notes" or "missed" (*Ran*, B2). In the app, three takes a beat late were all "wrong notes" (*Ran, app*). | Names the one wait that slipped, claps it, plays it with them. | The right advice exists (`rhythmWords`) but the matcher often doesn't reach it. |
| Same mistake three takes running | The local line repeats exactly. Claude is told "same" against the take before, and is asked not to repeat itself; nothing says "third time" (*Ran*, C1). | Changes the task: two notes only, slower, or "listen to yours, then mine". | The change is left to the model's wording. In live and one-word mode there is none. |
| Three clean takes, bored player | Plus 5 bpm each time. In a song, the next bars after three clean at goal speed. In coach mode Claude is asked to move on. | Moves on sooner, lets them choose, plays along, makes it music. | Nothing notices boredom. Nothing but the click to play with. See the ideas file. |
| Cutting in with a question | Over the coach: works with "wait"/"stop" or three words of their own; shorter ones are dropped (A7). In the count-in: ignored (*Ran, app*, A1). After an answer nothing counted them in again (*Ran, app*, A2). | Stops, answers, "okay, from the top". | Fixed here (A1, A2). A7 is a setting. |
| Stopping halfway, two minutes of silence, back | Half the notes unplayed was "A few notes didn't come through. Try it a little slower", 10 bpm slower (*Ran*, C2). The next click ran over silence, then: "I didn't hear your bass. Check the cable" (*Ran, app*, C4). Then it waits, which is right. | "You stopped at the jump. Just that bit, then." Waits without fuss. | Fixed here (C2, C4). Live mode leaves after 3 minutes without talk. |
| Next day | Song bars and notes: kept after every take. Everything else (last lesson, weak spots, the saved session) is written only when the lesson is ended on purpose **and** the Opus review answers (*Read*, A6). | "Yesterday the jump to fret 5 was late. Let's start there." | Close the laptop and the coach starts tomorrow as a stranger. Partly fixed here (A6). |

## The five questions

**1. Right track?** The split is right and worth keeping. The teaching is too thin: one activity
(click, verdict, again), one reward that is nearly out of reach (B1), and no change of approach on
a repeat (C1). The listening rules are growing one complaint at a time, and the newest ones are the
least sure. Spend the next effort on the matcher and on what the coach does with a verdict, not on
more detectors.

**2. Delete or merge?** See the next section.

**3. Will the listening rules hold?** Not all of them:
- **Late notes** (`movedPairs`): the window is the gap to the next note. Held one note too long and
  staying behind puts every note right at its edge (B2). At 16th notes the window is the plain
  150 ms, so the rule does nothing.
- **Fixed times in a world of tempos.** The play gate (3 notes in 1.5 s) never opens for quarter
  notes under 80 bpm, where beginners play (A3, fixed). A no-click take ends after 3 s without a
  new note, so whole notes at 70 bpm or slower are each "a knocked string" and ignored (B3).
  "Tight" is 25 ms at every tempo.
- **Player or echo** (`saidOver`): sound for speakers, costly for earphones. It needs three words
  the coach didn't say, so "which fret", "slower please", "again" and "too fast" said over the coach
  are dropped, and for 5 s after, "the D string" is too (A7). On earphones there is no echo at all.
- **Volume and strings:** noise is "10 dB under the usual note", held sound "under 5 dB of jump",
  buzz "a fret high, then settling". Each was set on three clips of one bass. They may be right;
  only recordings can say. The recorded lesson below covers them.

**4. One voice or two?** One voice to the ear, and the app must own it. OpenAI's docs say three
things that matter (*Docs*): `session.commentary.append` "may paraphrase"; there is no event for
when speech ends and none to cancel it; and standby (our `idle_timeout_s: 20`) is only documented
to wake on microphone speech, with the advice to "use application-controlled playback when exact
wording or verified delivery is required". A coach that must stay silent while they play, and hands
everything that matters to Claude, gets little from a talking model and gives up control of its
own mouth. So: don't make GPT-Live the default yet. Before it could be: D1 (silent after a take;
safety net added here), D2 (send lines with `session.instructions.append` and "Read the following
exactly", which the docs give for exact wording), D3 (handle `session.paused` and `resumed`, or
drop the idle timeout and pay 5 cents a minute instead of 2), D4 (the count-in and stop rules of
quiet mode don't all exist in live mode). Then one real session decides. Quiet mode needs its own
fix first too: one voice connection per lesson, not per sentence (first audit, 14).

**5. What breaks when things overlap?** Found and fixed: A1, A2, A4, A5. Found, not fixed: the
status line says "Listening" while the coach is talking if a string is touched after a take
(*Ran, app*, cosmetic); a player a full beat late on the last notes is cut off, since a take ends
0.35 s after the last written note (*Ran, app*, B4); "End lesson" is disabled while "Thinking",
up to 30 s (*Read*).

## Delete or merge

| What | Why | Do |
| --- | --- | --- |
| Four matchers: closest-first, `movedPairs`, the wrong-note pass, `alignFree` | Each was added for one failure. Two of them are the same idea (line up by pitch, in order). | One order-first alignment for click and no-click takes; timing becomes a property of each pair. Removes `movedWindow`, `MOVED_MAX_MS`, `UNNAMED_COST_MS`. |
| Three meanings of "clean": `summarize().clean`, `barResults`, `localVerdict` | They disagree: a take with bar 2 a steady 40 ms late is "Clean. Again at 85." and that bar is not clean, so the count toward "solid" resets (*Ran*, C6). | One `isClean(notes, extras)`, used for the take and for each bar. |
| Five ways to tell player from coach: `saidOver`, `isEcho`, the wake phrase, `expects`, the headphones switch | On earphones none is needed. | Headphones on by default (or read it from the output device); keep `saidOver` for speakers; delete `isEcho` and the 5 s window. |
| Seven "stop" blocks: `quiet`, `stopClick`, `again`, `onBargeIn`, the talking effect, "stop", `end` | Each clears a different mix of the same six things, `pendingArmRef = false` in 8 places. Two races came from this (A4, A5). | One `halt()` with flags. Better: the count-in as one small state machine (below). |
| Two tempo deciders | The browser adds 5 bpm and caps at the goal; Claude is also told to speed up 5 to 10 and picks its own bpm. Live mode said "Again at 85" while holding 80 (*Read*, fixed with A4). | The browser sets speed; Claude chooses what to play. |
| One-word mode and live mode's local verdict | Two copies of one loop, with different bugs. | Merged here (A4). Then say the local verdict at once in every mode (first audit, 10). |
| Hand checks: `posture.ts` (287 lines), habits, candidates, `show_hand_guide`, fret marking | Off since 23 Dec, still threaded through the hook, the take, the bundle and the screen. | Park behind one import until real video proves them. |
| Three personalities | Tone only, but three prompts to check after every prompt change. | Keep the one in use. Owner's call. |
| Two "nothing heard" lines, two finger-name tables, one regex in `takeSentences` and `capSentences` | Plain copies. | Merge when next touched. |

**The smallest useful split of `useCoachSession.ts`:** not three hooks. Take out only the count-in:
`pendingArmRef`, `lateArmRef`, `armNo`, `showRef`, `clickRef` and the new resume flag become one
plain class with named states (talking, example, pause, click) and one `cancel(why)`. About 100
lines, testable without a browser, and it is where four of this audit's bugs lived. Second, if
wanted: the song glue (`track`, `saveGoal`, `startFocus`, `answerOpening`), about 120 lines.

## Findings

Sure: **high** = reproduced; **medium** = read, or run only on made-up input that may not match a
real bass; **low** = depends on something not seen.

| # | What | Checked | Where | Fix | Sure | Status |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | A question in the count-in is ignored: not logged, the click goes on. Only "stop", "show me" and the like count there. | Ran, app | `useCoachSession.ts:1043` | Any words but counting along stop the click and are answered. | High | **Fixed**, rerun in the app |
| A2 | After a question cuts off the coach, or a pending count-in, the answer is given and then nothing: the exercise sits there until they say "again". | Ran, app | `useCoachSession.ts:270`, `:722` | Remember that a count-in was owed, and give it after the answer. | High | **Fixed**, rerun in the app |
| A3 | Playing slowly can't interrupt the coach: three notes must fall within 1.5 s, which quarter notes under 80 bpm never do. The click then starts on top of them. | Ran | `turns.ts:11` | The window follows the exercise's tempo. | High | **Fixed**; the rule is tested, not run in the app |
| A4 | In one-word mode, "stop" said during the word is obeyed and the click starts 1.5 s later anyway, at the new tempo. | Ran, app | `useCoachSession.ts:940` | One path for every local verdict, armed before the word is spoken; never change the notes under a running click. | High | **Fixed**, rerun in the app |
| A5 | When Claude can't be reached after a take the coach says "Clean. Again at 85." and never counts in. In live mode at goal speed it says 85 and plays 80. | Read; the first half Ran, app after the fix | `useCoachSession.ts:691`, `:776`, `takeSummary.ts:139` | Same path as A4: say the tempo that will be played, and play it. | Medium | **Fixed**, rerun in the app with the stand-in for Claude failing |
| A6 | Last lesson, weak spots and the saved session are written only on a spoken or clicked goodbye, and the first two only if the Opus review answers. | Read | `useCoachSession.ts:1499` | Keep "the lesson so far" after each take; the review replaces it. Weak spots still need the review. | High | **Partly fixed** (last lesson), rerun in the app; weak spots and the saved session are not |
| A7 | Without "I'm on headphones", short phrases over the coach are dropped: "which fret", "slower please", "again", "too fast"; and "the D string" for 5 s after. The switch is off by default, under Options. | Ran; "again" also Ran, app | `intents.ts:142`, `useVoice.ts:256`, `coachStore.ts:44` | Turn it on for this player. Then make it the default or detect it. | High | **Fixed 24 Dec** in code (`ears.ts`, `isShortTalk`), tried with made-up words only, not a real mic |
| B1 | "Clean" is out of reach for a beginner. 8 notes: 97% clean at a 20 ms spread, 59% at 30, 24% at 40. Three in a row: 90%, 21%, 1%. The owner's own notes ran from 121 ms early to 145 late. | Ran (simulated spread, real matcher) | `match.ts:341`, `songPlan.ts:305` | Judge clean on a looser rule (all within the window, most within 60 ms), or scale with level. Recheck on the recordings. | Medium: the spread of this player isn't measured | **Fixed 24 Dec**: `isClean` in `match.ts` |
| B2 | One note held too long, the rest one note behind (20 ms jitter): "rhythm" 40 to 53%, "wrong notes" 22 to 39% with 10 bpm off, "missed" 19 to 27%. If they catch up by 40%: right nearly always. | Ran, 6 tempos | `match.ts:111`, `:146` | Order-first alignment (above). | High for the matcher, medium for how often players stay behind | **Fixed 24 Dec**: `lineUp` in `match.ts`, for takes with a click. `alignFree` (no click) is still its own matcher |
| B3 | Without a click, a note held over 3 s ends the take. Whole notes at 70 bpm or slower are each dropped as a knocked string. | Ran | `takeBuffer.ts:124` | Let the silence time follow the exercise's longest note. | Medium | **Fixed 24 Dec** (`silenceSec`) |
| B4 | A click take ends 0.35 s after the last written note; a last note more than that late arrives after the verdict has started. | Ran, app | `useCoachSession.ts:102` | Wait for the late window when earlier notes were late. | Medium | **Fixed 24 Dec** (`takeIsOver`) |
| C1 | The same wrong note on three takes: the same sentence three times, `progress` says "same", and nothing counts the run. | Ran | `takeSummary.ts:162`, `:375` | Count takes in a row with the same fix; on the second, change the task. | High | **Fixed 24 Dec**: `practice.ts` |
| C2 | Stopping halfway reads as missed notes: "A few notes didn't come through. Try it a little slower", 10 bpm slower. On short exercises the take even counts as complete. | Ran, and Ran, app | `takeSummary.ts:168` | Judge what was played; say they stopped. Tell Claude. | High | **Fixed**, rerun in the app; the prompt line needs a real-key check |
| C3 | A wrong pitch on an open string (out of tune, or the wrong string) gets "fret 0. Play it again slowly". 40 cents flat is "Clean". The coach never checks tuning. | Ran | `takeSummary.ts:162` | Say "open", and say "tune it" when an open string is a semitone out. A tuner at the start is in the ideas file. | High | Proposed |
| C4 | After a take with notes, a silent click gets "I didn't hear your bass. Check the cable and the volume". | Ran, app | `useCoachSession.ts:78`, `:829` | Once the bass has been heard: "No rush. Say 'again' when you're ready." | High | **Fixed**, rerun in the app |
| C5 | `set_goal` with "Chorus" when the parts are "Chorus 1" and "Chorus 2" changes nothing, and only the log under More says so. | Ran (the lookup); Claude's choice of words not seen | `songPlan.ts:390` | A bare name takes every part of that name; say a failure out loud. | Low | Proposed |
| C6 | "Clean. Again at 85." for a take whose second bar doesn't count as clean. | Ran | `match.ts:341`, `songPlan.ts:305` | One rule (above). | High | **Fixed 24 Dec**: a take is clean only when all its bars are |
| D1 | Live mode after a take: nothing has been said for over 20 s, so the session is in standby, and a line we send may never be spoken. The count-in then starts after 5 s of silence. | Read + Docs | `liveVoice.ts:215`, `liveRules.ts:125`, `openaiVoice.ts:32` | If a line isn't heard starting, say it with the quiet voice and mute the live one for that line. | Medium: not run against OpenAI | **Safety net added**, tested on the stand-in; 5 s of silence comes first |
| D2 | Measured lines go out as commentary, which "may paraphrase". | Docs | `liveVoice.ts:215` | `session.instructions.append` with "Read the following exactly". Needs a real session. | Medium | Proposed |
| D3 | `session.paused` and `session.resumed` are not read. | Read + Docs | `liveVoice.ts:274` | Read them; while paused go straight to the quiet voice. | Medium | **Done** with D1, on the stand-in; whether the events arrive is not known |
| D4 | `hush()` only turns the volume down; the docs say an appended instruction can interrupt speech. | Docs | `liveVoice.ts:225` | Try it in a real session. | Low | Proposed |

## Good, leave alone

- The browser measures, Claude talks; words inside the tool's `say`; speaking at `text_end`.
- `rhythmWords`: "you waited too long before fret 3 on the A string: it's half a beat after the
  note before" is exactly what a teacher says. The problem is reaching it, not the sentence.
- Silence has no colours; a knocked string isn't a take; noise between notes isn't a note.
- Song progress counted per bar from measured takes, in pure code, with the plan redrawn from today.
- Played for them first, their own take played back, always followed by a count-in.
- The screen during a lesson: video, one sentence, one tab, three buttons. Don't add to it.
- The test habit: 859 tests, and every listening rule has numbers behind it in `ai-coach.md`.

## A 10-minute recorded lesson that would settle the rest

Record the screen with sound (Clean bass off), earphones on, input not clipping. Say each step's
number out loud first. Afterwards run `scripts/bass-clips` on the audio and read the log under More.
Steps 4, 5 and 8 now check fixes made in this branch; the rest look for what is still open.

1. **Echo (1 min).** "I'm on headphones" off. While the coach talks say "which fret?", then "again".
   Turn it on and repeat. Settles A7.
2. **Clean (2 min).** Four notes on one string at 70 bpm, as steady as you can, eight takes.
   Count how many are "Clean". Read the offsets under More: that spread is the number B1 needs.
3. **Held note (2 min).** Eight different notes, eighths, at 60, 80 and 100 bpm. Hold the third a
   whole beat and don't catch up. Twice each. Write down each verdict. Settles B2.
4. **Stop and return (1 min).** Stop after half a take. Stay silent through the next click. Play
   again without saying anything. Settles C2, C4.
5. **Slow and long (1 min).** While the coach is talking, play quarter notes at 60 bpm. Then,
   with no click, four whole notes at 60 bpm. Settles A3, B3.
6. **Tuning (30 s).** Tune the E string a little flat, play the open-string exercise. Settles C3.
7. **Live mode (2 min).** "Go live". Play one full take without speaking. Is the verdict spoken,
   by which voice, in the app's words or its own? Ask a question in the count-in. Say "stop" while
   it talks. Settles D1, D2, D4.
8. **Leave (30 s).** Close the tab mid-lesson, reopen, start. What does it say first? Settles A6.

## Assumptions made, and what still needs a real key

- The player is on earphones, so echo rules were judged as a cost, not a protection.
- Fixes stayed out of every listening limit, `PluckDetector`, the default voice and the file split.
- `LIVE_SYSTEM` gained one line in this branch (what "stopped" means, C2): run
  `scripts/coach-replies/run.mjs` (real Claude, 5 to 20 cents) before trusting it. The live
  fallback (D1) needs one real GPT-Live session. Neither was run.
- A count-in that a question cancelled now comes back after the answer (A2). If that turns out
  to be pushy ("hang on, I need to tune" is answered and then counted in), "stop" ends it; the
  better fix is to let Claude say whether to count in, which is a prompt change.
- Every fix was checked with stand-ins: a pretend player, fed-in words, a stand-in for Claude
  and for OpenAI. None was tried with a real bass, microphone or voice.

## After the merge: four fixes to the fixes (24 Dec)

Found while reviewing this branch. All four have tests; none was tried with a real bass.

| From | What was wrong | Now |
| --- | --- | --- |
| A1 | The count-in line landed between an `if` and its `else`, so a stretch of talk closed as it opened. A voice in the bass input counted as notes after the first second. | `trackTalk` in `turns.ts` |
| C2 | Two quiet notes at the end of 8 were "You stopped", and a late first half was "Good as far as you went". | `stoppedAt` needs four, or a third of the take; praise only what was right and in time |
| A2 | When Claude couldn't answer a question, the count-in it cancelled never came back. | It comes back |
| A6 | One take replaced the last lesson's reviewed recap. | It takes three |

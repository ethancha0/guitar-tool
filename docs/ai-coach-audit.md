# Voice coach audit (22 December 2026)

What stands between `/coach` and "a great bass teacher on a video call". How it
works is in [ai-coach.md](ai-coach.md), where it's going in
[ai-coach-plan.md](ai-coach-plan.md); this file is only what's wrong and what to do.
The text of a finished item describes how it was before. Update an item's Status when it's fixed.

**How each item was checked.** *Ran*: the real module was run on test input. *Read*:
follows from the code. *Docs*: from the provider's documentation. Nothing here was
checked with a real bass, camera, microphone, or a paid Claude or OpenAI call, so
there are no measured end-to-end times. All 742 unit tests passed on the day.

## In short

The measuring core is sound and the rule "the browser measures, Claude talks" is
right: keep both. The problems are in the conversation around it. It waits when it
could be talking, gets cancelled by a stray touch, and the good voice was never
switched on.

## Fix first

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 1 | **The good voice is off on this machine.** `.env.local` has `OPEN_API_KEY`; the code reads `OPENAI_API_KEY`. `COACH_LIVE_USERS` is missing too. Both the natural voice and live mode silently fall back, so you hear the browser's robot voice. | Read | Rename the key, add your account email to `COACH_LIVE_USERS`, restart. Say on screen why the natural voice is off. | Keys reported set, 23 Dec (not seen working). Still to do: say on screen when it's off |
| 2 | **A one-sentence reply isn't spoken until the whole reply has finished**, including the exercise data and a database write. `takeSentences` won't release a sentence at the end of the buffer, and one sentence is the normal reply. | Ran | Send a `text_end` event when Claude's text block ends, and flush then. Write the cost after closing the text, not before `done`. | **Done 22 Dec.** `text_end` event |
| 3 | **Touching a string while the coach talks cancels the exercise.** Any onset hushes the coach, drops the reply and clears the pending count-in. Putting your hand on the neck is enough. The coach then goes silent until you say "again". | Read | While a count-in is pending, need two or three clear notes to interrupt. If interrupted, keep the exercise and count in once it's quiet. | **Done 22 Dec.** Three notes interrupt (`PlayGate`); the exercise is kept and counts in when they stop |
| 4 | **The laptop mic as the bass input doesn't work with voice.** The coach's own voice sets off the note detector: 4 s of speech gave about 20 onsets, the first within 0.05 s, even quiet. So it interrupts itself, your talking starts a "take", and your words are then ignored without "hey coach". The click alone was heard as 16 notes. | Ran, with a computer voice fed straight to the detector | Add a mic mode: ignore onsets while the coach talks, tell speech from bass, need headphones for the click. Until then, say plainly that the interface is needed. | Open |
| 5 | **Live mode probably goes mute after a take.** It drops to standby after 20 s without speech, and OpenAI says only microphone speech wakes it. A count-in plus a take is usually longer. The verdict we send would not be spoken. "I'm live." has the same problem at the start. `session.paused` and `session.resumed` are never handled. | Read + Docs, not run | Track the two events. While paused, speak through the quiet voice, or leave out `idle_timeout_s` during practice and accept the cost. Test with a real session first. | **Safety net added** (24 Dec, audit 2): a line not heard starting within 5 s, or sent while `session.paused`, is spoken by the quiet voice and the live one is turned down for it. Still not tried with a real session, and the 5 s of silence before it remains. |
| 6 | **"How's my form?" doesn't look at you.** Only certain words (hand, finger, thumb...) send a picture. "How's my form", "watch my technique", "look at me play" and "is my plucking okay" don't. "The shape of a major scale" does. | Ran | Give Claude a `look_at_camera` tool and let it decide, keeping the words as a shortcut. | Partly: more words send a picture. The tool is still to do |

## Speed

Before and after the first fixes, in a real browser with a fake bass, a stand-in
Claude (first words after 0.6 s, exercise 1.3 s later) and a silent stand-in voice.
Only the difference means anything: real replies will take longer.

| | Before | After |
| --- | --- | --- |
| Question to first sound | 2.4 s | 0.7 s |
| Last note to first sound | 4.3 s | 1.4 s |
| Last note to the next count-in | 7.3 s | 4.5 s |

The table below is how it was before.

Known waits, from the code. The waits on Claude, OpenAI and speech recognition are
**not measured**; measure them first (item 7).

| Step | Wait |
| --- | --- |
| Last beat to the take being judged | at least 1.5 s of silent click track |
| Judging the take | 0.12 s for 32 notes, 0.45 s for 128, on the main thread |
| Two sign-in checks, then Claude | unmeasured |
| Waiting for the end of the reply (item 2) | unmeasured, all avoidable |
| Voice: a sign-in check, a cost query and a new OpenAI connection **per sentence** | unmeasured, mostly avoidable |
| Coach stops talking to first beat | 1.5 s, plus two bars (6 s at 80 bpm), plus 0.6 s |

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 7 | Nothing records how long a turn takes. | Read | Log per turn: end of speech, first text, first sound, count-in. Show it in the Measurements panel. | **Done 22 Dec.** `TurnTimer`, shown under Measurements |
| 8 | **Prompt caching never hits.** The marker is on the last message, which holds this turn's JSON and is replaced by a short line in the next request. Eight follow-up requests in a row, eight misses, and each pays the higher write price. | Ran + Docs | Put `cache_control` on the system block and on the last history message. Trim history in chunks, not one turn at a time. | **Done 22 Dec.** Checked by a test on the request text, not by a real call |
| 9 | A take always waits for the click track to end. | Read | End it about 0.3 s after the last expected note is matched. | **Done 22 Dec.** Ends 0.35 s after the last note's length |
| 10 | In quiet mode even obvious verdicts wait for Claude. Live mode already says the local one at once. | Read | Say the local verdict at once in both, and let Claude work on what's next meanwhile. | **Done 24 Dec** for plain verdicts (`isObvious`). Claude is still waited for after three clean takes |
| 11 | "That's it for today" waits in silence for Opus, up to 45 s. | Read | Say a local goodbye now, show the recap when it arrives. | **Done 22 Dec.** Says "Good work today." at once |
| 12 | Two bars of count-in every time. | Read | Two for a new exercise, one for a repeat. | **Done 24 Dec** (`countInBars`) |
| 13 | The sound analysis and hand tracking share the main thread with the screen. | Read | Move `analyzeTake` and MediaPipe to a worker. | Open |

## Voice and conversation

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 14 | Every sentence is read in a fresh session, so the tone starts over each time. The reader is a chat model told to "read exactly", which can stray. | Read | Keep one connection per practice session. Then compare with a dedicated streaming voice (Cartesia, ElevenLabs) by ear and by time to first sound; published speeds disagree. | Open |
| 15 | A pause mid-question splits it. Each piece of speech cancels the reply to the one before, and the first half is lost. | Read | Join pieces that arrive within about 0.8 s, and carry over the words of any cancelled question. | **Done 22 Dec.** Joined if nothing was said yet (`cutOff`), with no added wait |
| 16 | If you interrupt, the coach forgets both your question and what it had said. History is saved only when a reply finishes. | Read | Save the turn on interruption, marked "(interrupted)". | **Done 22 Dec.** Kept, marked "(interrupted)" |
| 17 | Local verdicts are one fixed line per problem, so ten takes sound like a recording. | Read | A few wordings each, never the same twice running, and mention change: "that's the note you missed last time". | **Fixed 24 Dec**: `practice.ts` |
| 18 | "Okay again", "play it again please", "wait stop" and "ready when you are" miss the instant commands and go to Claude. "That's it, I got it" ends the session. | Ran | Allow filler words. End only on "for today", "I'm done" and the like. | **Done 22 Dec.** See `turns.test.ts` |
| 19 | Browser speech always uses the system's default mic. If that is the interface, the coach never hears you, and nothing says so. | Read | Warn when the default input is the bass input. | **Done 24 Dec** (`deafMic`), not tried with a real interface |
| 20 | GPT-Live rephrases what we send (its docs say so), so a measured fact can drift. | Docs | Keep live lines short and literal. Compare its transcript with the line sent. | Open |
| 21 | `hush()` only turns the live voice down. | Docs | OpenAI now says an appended instruction can interrupt speech. Try it. There is still no cancel event. | Open |

## Seeing: form

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 22 | **The frets are two fixed points on the screen, but the bass moves.** After a shift, "wrong finger" and "flying finger" are measured against empty space. A changed camera size isn't noticed either. | Read | Follow the neck: re-find it from the picture every second or so, and switch hand checks off when unsure. | Open. All measured hand checks are **off** since 23 Dec (item 45) |
| 23 | **The plucking hand is never checked.** Two hands are tracked, one is used. No wrist angle, alternating fingers, anchor or slap thumb. | Read | Send stills of it now; add measured checks later. | Partly: its stills are sent. No measured checks |
| 24 | Without marking the frets there are no hand checks at all, only stills when asked. | Read | Curl, wrist and thumb need no frets. Run those always. | Open, but only once item 45 is proven |
| 25 | Pictures for a question are taken after you ask, when you've stopped playing. | Read | Keep the last few seconds of stills and send ones from the take. | **Done 22 Dec.** Stills come from the take. Not tried with a real camera |
| 26 | Stills are 640 px wide, so fingertips are a few pixels. | Read | Send a crop of the hand at full resolution. | **Done 22 Dec.** Cropped to the hands. Not tried with a real camera |
| 27 | Confidence comes from MediaPipe's left-or-right score, which isn't how well the hand is seen. | Read | Use steadiness between frames and whether the points are in the picture. | Open |

GPT-Live-1.2 can take live video, but OpenAI warns it may miss brief movements. That
is the wrong tool for fast fingers: keep Claude on chosen stills.

## Hearing: sound

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 28 | **Note length is never judged**, though the length is known and the drills already grade it (`takeAnalysis.ts`). Length is half of a bass groove. | Read | Reuse that check. | **Done 22 Dec** for notes let go too soon (`cutShort.ts`). Notes held too long are covered by the muting check |
| 29 | Never tested on a real bass and interface. All scores are from samples. | Read | Record 20 real takes with known faults and add them to `bass-bench`. | Started 23 Dec: three clips, scored by `scripts/bass-clips`. Results in `ai-coach.md`, "First real clips" |
| 30 | Weak on slap (one of two slap basses named 14% wrong), fretless and overlapping notes. | From `ai-coach.md`, not re-run | Tune on the recordings from 29. | Open |
| 31 | Four strings in standard tuning only. | Read | Pass the string count and tuning through. | Open |
| 39 | **Good slaps were called "not percussive enough".** The brightness rule knew only 4% of real slaps on a labelled bass. | Ran | Trained model (`noteModel.ts`), 94%. Without the trained file the old rule still faulted good slaps until 24 Dec; now it never does. | **Done 22 Dec**, rest 24 Dec. |
| 40 | **Lingering notes were missed.** Only the note just before was checked; older strings and rests never were. | Ran | `lingering.ts`, see Muting in `ai-coach.md`. | **Done 22 Dec.** |
| 41 | **The tab went blank while the coach explained it.** The next exercise replaced the last take at once. | Ran | Drawn at the next count-in instead. | **Done 22 Dec.** |

## Teaching

| # | Problem | Fix | Status |
| --- | --- | --- | --- |
| 32 | **It can't play for you.** A teacher shows first. | A `play_example` tool using the app's own bass synth (`TrackSynth`): "Listen first." | **Done 22 Dec.** `play_example`, and `replay_take` for their own take |
| 33 | No plan. It knows weak spots, but not your level, goal, or last session. | Ask level and goal once. Open with one line from last time, then a warm-up, one skill, a song. | **Done 22 Dec:** asks your level, and opens from how the last lesson ended. **23 Dec:** songs have a goal with a date, a plan and progress per bar (`ai-coach.md`, "Learning a song") |
| 34 | It doesn't say whether you're improving within a session. | Compare with the last take of the same exercise, and send that to Claude. | **Done 22 Dec.** `progress` in the bundle |

| 42 | **On newer Claude models the coach went silent** when it set an exercise: words before a tool call can be hidden. Ran, 6 of 8 replies. | Words moved into the tool's `say` field. | **Done 22 Dec.** |
| 43 | **"Play that back" while a playback was starting left silence.** Ran. | One path for every replay, always followed by a count-in. | **Done 22 Dec.** |
| 44 | **Too much on screen.** Setup, log, measurements and cost sat beside the lesson. | See The screen in `ai-coach.md`. | **Done 22 Dec.** |

## Second audit, 23 December 2026

An independent read of the whole coach. Items marked *Ran* were reproduced with made-up notes
before fixing.

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 45 | **The thumb and finger checks had the hand upside down.** The palm was taken to be above the neck; in the picture it is below. A thumb over the top passed, a good one was flagged. | Ran | Geometry turned the right way up, and every measured hand check switched off (`HAND_CHECKS`). | **Off 23 Dec.** Turn on when the tracked fingertip is on the right fret 80% of the time on real video |
| 46 | **Sound checks listened too early,** by the input delay. At 60 ms: no dead note found, good ones called dead. | Ran | `takeSound` | **Done 23 Dec.** |
| 47 | **A thump with no pitch counted as a right note.** Four in a row were "Clean". | Ran | `unnamed` in `match.ts` | **Done 23 Dec.** |
| 48 | **Playing the tab's ghost notes counted as mistakes,** so those bars could never be clean. | Ran | `Exercise.ghosts` | **Done 23 Dec.** The played example still leaves them out |
| 49 | **"Again" and "stop" didn't cancel the reply on its way.** Its exercise could swap the notes in the middle of the click. | Read | `dropReply` | **Done 23 Dec.** Not tried by voice |
| 50 | **A knocked string became "the last take".** | Read | `isBump` | **Done 23 Dec.** Not tried with a bass |
| 51 | **A finger landing just before the note could take the note's place,** and its timing. Seen in the first real clips. | Ran | Named notes are preferred | **Done 23 Dec.** |
| 52 | **Buzz is judged against open strings only.** On the real clips it caught 4 of 56. | Ran, real bass | Heard from the pitch instead: `fretBuzz.ts` | **Done 23 Dec** for notes of 0.3 s and up: 23 of 44 on a buzz take, 2 of 155 clean notes. Fast notes: open |
| 53 | **Small noises between notes are heard as extra notes:** 61 beside 51 real ones. A bar allows one. | Ran, real bass, but processed sound | `noiseBetween` in `analyzeTake.ts` | **Done 23 Dec.** 42 extras down to 1 on a raw take. They were also flagged "weak" (27 times). Free play still lists them |
| 54 | The coach can say "Clean" after a take whose extra notes keep the bar from counting. | Read | `extra_notes`: two or more extras is never "Clean" | **Done 23 Dec.** |
| 55 | **With a song open, the input reopened for ever** and Start stayed off. | Seen in the owner's recording; ran, 702 openings in 6 s | Open it only when it's off | **Done 23 Dec** |
| 56 | **A silent take turned every note pink** and said nothing. | Seen by the owner; ran | No colours until a note is heard; the coach says it heard nothing | **Done 23 Dec** |
| 57 | **A warm-up instead of the part they picked.** | Seen by the owner | Start any part they name without Claude; no question when the goal is one part; prompt rule | **Done 23 Dec**, the prompt rule not run with real Claude |
| 58 | **Talking was ignored when the voice reached the bass input,** and counted as notes. Those may also have become weak spots. | Seen in the owner's recording; ran, before and after | Speech counts outside a take; notes heard while talking are dropped; a warning with the channel choice | **Done 23 Dec.** During a take the voice can still add notes |
| 59 | **Strumming passed as right notes,** and extra notes weren't shown while playing. | Seen by the owner; ran, before and after | No pitch, no hit; extras marked live and counted; strumming isn't a try without the click | **Done 23 Dec.** Strums on the beat: about 80% right before, 1% now. Not tried on the real bass live |
| 60 | **The click was piercing in earphones.** | Heard by the owner; measured | Lower, plain tones, about 8 to 9 dB quieter to the ear | **Done 23 Dec.** By numbers, not by ear |
| 61 | **One long growl or buzz scored as right notes.** | Seen by the owner; ran, with made-up voices | `heldSound.ts`: wobbles that don't jump like plucks have no note | **Done 23 Dec.** 53 to 58% right before, 5 to 8% now. Singing the right notes in time still passes |
| 62 | **Right notes played late were called missed, plus extra,** and the coach gave the wrong advice. | Seen in the owner's recording, with sound; ran, before and after | `late` and `early`, yellow on the tab; the coach names the wait that slipped | **Done 23 Dec.** The prompt rule not run with real Claude |
| 63 | **Talking couldn't stop the coach** without "hey coach" or the headphones setting. | Seen by the owner; ran, before and after | Stops on the first words that aren't its own; a "Stop talking" button | **Done 23 Dec.** Not tried with a real mic |

## Money and safety

| # | Problem | Checked | Fix | Status |
| --- | --- | --- | --- | --- |
| 35 | Any signed-in account can call Claude on your key with no limit. The cap only covers the OpenAI voices. | Read | Apply a cap to `live` and `review`, plus a rate limit. | Open |
| 36 | The month's cost is added up from rows, and Supabase returns 1,000 at most by default. Every sentence is a row, so a busy month reads low. | Read; the project's own limit wasn't checked | Sum in a database function. | Open |
| 37 | Chrome sends your talking mic to its speech service in quiet mode. `ai-coach.md` said no audio leaves the machine (now corrected). | Read | Say it in setup. | Open |
| 38 | Models are 5.5. Sonnet 5.6 and Opus 5.6 cost the same. | Docs | Try them after 7 and 8, comparing speed and replies. Add them to `pricing.ts`. | **Done 22 Dec for talking:** Sonnet 5.6 got 36 of 36 replies within the rules, words in 1.1 s; 5.5 got 10 of 16, 2.2 s. Opus 5.6 untested: needs real hand pictures |

## Order of work

1. **Switch it on and measure:** 1, 7, 2, 8. Small changes, and they show what's left.
2. **Make it flow:** 3, 15, 16, 9, 10, 12, 18, then 14.
3. **Prove live mode** with one real session: 5, 20, 21. Decide whether it's worth keeping.
4. **Better eyes:** 6, 25, 26, 24, 23, then 22.
5. **A better teacher:** 32, 28, 33, 34, 17.
6. **Only if anyone else gets an account:** 35, 36, 37. The app is for personal use.

Aim for: the coach starts talking within 1 s of a take ending, and within 1.5 s of a
question. These are targets, not measurements.

## Sources

[Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) ·
[Claude models](https://platform.claude.com/docs/en/models/overview) ·
[GPT-Live sessions](https://developers.openai.com/api/docs/guides/live-conversations.md) ·
[GPT-Live hand-overs](https://developers.openai.com/api/docs/guides/live-delegation?delegation-mode=client) ·
[GPT-Live create session](https://developers.openai.com/api/reference/resources/live/methods/create/) ·
[Live video](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live)

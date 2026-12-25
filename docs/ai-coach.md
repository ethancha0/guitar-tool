# The AI bass coach (`/coach`)

Known holes: [ai-coach-audit.md](ai-coach-audit.md). Where it's going: [ai-coach-plan.md](ai-coach-plan.md).

A hands-free voice coach. You talk to it, it sets a short exercise (Coach mode)
or a section of a tab (Tab mode), counts you in, listens, and answers out loud.
Built from "Fretly AI Bass Coach — spec v3" (Dec 2026). Not the same thing as
the tip card in Play Along; that one is [coach.md](coach.md).

**The browser measures, Claude talks.** Every number (timing, wrong notes,
sound, hand position) is measured on the Mac. Claude only gets a small JSON
bundle when a take ends, and is told those numbers are the truth. Bass audio and
video never leave the machine; only up to 4 small JPEG stills do, and only when
the coach needs to look at your hand. In live mode, your talking microphone also
streams to OpenAI; the bass and the camera never do. In quiet mode the browser does
the speech recognition, and Chrome sends that microphone to its own speech service.

## Two voices

| | Quiet mode (default) | Live mode |
| --- | --- | --- |
| Start | always on | say "go live" or press the button; never by itself |
| Hears you | browser speech recognition | GPT-Live over WebRTC, its own mic |
| Speaks | natural OpenAI voice, else the browser's | GPT-Live |
| Judges a take | the local verdict, at once, when it's plain (`isObvious`); else Claude | the local verdict, at once |
| Asks Claude about a take | sound, hands, unclear notes, a glance every 4th take with the camera on, and → | 3 clean in a row, bars learned, or a mistake that won't go away |
| Answers questions | Claude | small talk by itself; the rest is handed to Claude |
| Costs | cents a session | $0.05 a minute more |

Live mode ends on "go quiet", after 3 minutes without a word from you, at the
monthly cap, or if the connection drops. Quiet mode then takes over.

"Just tell me if it's right" is separate and works in both: one word after each
take, then the next tempo. It used to be called quiet mode.

## How one take flows

1. You speak (Web Speech API) or type. `intents.ts` handles the fixed phrases
   locally ("again", "stop", "go live", "that's it for today"); anything
   else goes to Claude.
2. Claude answers in speech, and may call a tool: `set_exercise`,
   `set_section` (Tab mode), `play_example` or `replay_take` (`show_hand_guide` is off, see Hand checks).
   **Its words travel inside the tool call, in a `say` field that comes first**
   (`spokenIn` reads it as soon as that string is complete, then sends `text_end`).
   Don't wait for `done` to speak.
3. A replay comes first, if there is one, then an exercise they haven't met yet is
   played for them ("Listen first"). Then 1.5 s, two bars of count-in, or one
   for notes they've already been counted into (`countInBars`)
   (`makeClickTrack` from drills), and the take starts. All in `armAfterSpeech`.
4. Plucks come from the existing `BassInput` / `PluckDetector`, minus the
   saved latency. `match.ts` colours notes live.
5. The take ends when it's over (`takeIsOver` in `takeEnd.ts`): every note is settled and the last
   one has had its length. Someone running late gets that much longer, a last note that hasn't come
   gets a beat and a half, and a long last note may ring as long as it's written. Also after 3 s of
   silence with 3+ notes skipped, or when you speak. `takeBuffer.ts` keeps the last 75 s of
   samples for the sound checks.
   Playing with no click (1.5 s of silence ends it, longer while an exercise with long notes isn't
   finished and no count-in is waiting: `silenceSec`) is still checked
   against the set exercise or section: `alignFree` in `match.ts` lines the
   notes up by pitch and fits your own tempo. If under half the notes line up,
   it's free play: logged, **not commented on**, and attached to your next
   question ("how was that?"). One or two notes on their own are a knocked string
   (`isBump`): ignored, so "how was that?" still means the take before.
6. `analyzeTake.ts` runs everything: match, sound, techniques, hand. Then
   `takeSummary.ts` builds the bundle and a **local verdict**, which is what
   you hear if Claude fails, in live mode, or with "just tell me if it's right".
7. `/api/coach/live` streams Claude's reply (SSE). "Just tell me if it's
   right" skips Claude: a chime, one word, and the next tempo picked locally.
   Every verdict the browser gives by itself (one-word mode, live mode, and when Claude can't
   be reached after a take) goes through one path, `sayLocal`: it asks for the count-in
   *before* the words are spoken, so "stop" said over them cancels it. Asked for afterwards,
   the click began anyway, at the new tempo. When Claude can't be reached the lesson now
   goes on by itself; it used to say "Again at 85." and wait for ever. `nextGo` makes the
   sentence name the tempo the click will play: a song's goal speed holds a clean take back,
   and live mode said 85 while playing 80.
8. "That's it for today" sends the session to `/api/coach/review` (Opus,
   structured output), which updates weak spots and speaks a short recap.

## Files

| File | What it does |
| --- | --- |
| `features/coach/data/exercise.ts` | Exercise shape, parsing/clamping Claude's JSON, expanding to expected notes |
| `match.ts` | ±150 ms pitch-class matching, timing bands, take summary |
| `takeBuffer.ts` | Sample ring and the silence-based take segmenter |
| `soundDescriptors.ts` | Buzz, dead, weak, clank vs your clean reference notes |
| `lingering.ts` | Muting: which older strings are still sounding, under a note or in a rest |
| `cutShort.ts` | Notes let go too soon |
| `techniques.ts` | Hammer-on, pull-off, slide, slap/pop checks |
| `posture.ts` | **Off** (`HAND_CHECKS`). Fret math from the two-tap calibration, finger-on-fret, curled/flying/thumb-over, habits |
| `keyframes.ts` | Picks the few stills worth sending |
| `takeSummary.ts` | Local verdict and the bundle sent to Claude |
| `takeEnd.ts` | When a take is over, with the click and without |
| `passing.ts` | What they're working on and what passing takes, in one line for the screen and one for the voice |
| `backing.ts` | The song's own recording under a take, steered to the click |
| `practice.ts` | What comes after a take: other words, a loop of the hard notes, or Claude |
| `analyzeTake.ts` | One pure function that runs all of the above on a finished take |
| `demo.ts` | Showing and replaying: draws the example's sound, cuts their take at one note and makes the right version |
| `protocol.ts` | Request/response types and their guards (shared by client and routes) |
| `intents.ts` | Wake phrase, fixed commands, echo filter, sentence splitting for TTS |
| `tabSection.ts` | Turns a tab section into an exercise; the per-bar overview Claude sees |
| `songPlan.ts` | A song's parts, goal, progress per bar, today's bars, the drafted plan. All the rules, pure |
| `songPlanStore.ts` | Keeps it: this device always, `coach_song_plans` when signed in. A version of a song (easy, medium, hard, solo) has a plan of its own, under `<song id>:<version>` |
| `weakSpots.ts`, `coachStore.ts` | Setup and weak spots (localStorage + Supabase), saving sessions |
| `handTracker.ts` | MediaPipe Hand Landmarker at ~15 fps, frame capture |
| `heldSound.ts` | One long sound (a growl, a buzz) heard as many plucks: those have no note |
| `fretBuzz.ts` | Buzz from the pitch: a note that starts a fret high, then settles |
| `noteModel.ts` | Trained model: was that note slapped, popped, muted...? Asked only for slap and pop notes. Needs the git-ignored `public/local-models/bass-technique.json`; without it a slap can be recognised but never faulted (`techniques.ts`). See [note-model.md](note-model.md). Training: `scripts/bass-model/` |
| `ears.ts` | Whose words were those: the player over the coach, or the coach coming back through the mic |
| `useVoice.ts` | Quiet mode: speech recognition, spoken replies, barge-in, chime, wrong-note thud |
| `neuralVoice.ts` | Quiet mode's natural voice: fetches and plays sentences in order |
| `liveVoice.ts` | Live mode: the browser's end of a GPT-Live session |
| `liveRules.ts` | Live mode's decisions, pure: when a phrase ends, when the coach is done talking, seconds to charge, which mic |
| `useCoachSession.ts` | The orchestrator hook: phases, click, takes, asking Claude |
| `lib/coach/livePrompts.ts`, `lib/coach/live.ts` | Prompts, tools, model choice, streaming |
| `app/api/coach/live`, `app/api/coach/review` | The two Claude routes (signed-in users only) |
| `app/api/coach/voice/live` | Opens a GPT-Live session (POST) and counts its seconds (PATCH) |
| `app/api/coach/voice/speak` | Reads one sentence aloud, as raw sound |
| `app/api/coach/usage` | May this account go live, and what has the month cost |
| `lib/coach/openaiVoice.ts` | The calls to OpenAI |
| `lib/coach/access.ts`, `pricing.ts` | Who may use it, the cap, the usage rows, the prices |
| `scripts/bass-bench/` | Scores the note detector and sound flags on sampled basses |
| `scripts/bass-clips/` | The same for recordings of a real bass: what was heard, flagged, and what the coach would say |
| `scripts/coach-lab/` | Made-up students with one known mistake each: how often the verdict is fair, repeated sentences, waiting per take. Free. The same students to play with by hand: `/coach/lab` (`CoachLab.tsx`, `LabTimeline.tsx`, `labStudents.ts`), hidden on the live site |
| `scripts/coach-replies/` | `run.mjs`: real Claude replies to 12 made-up situations, checked against the rules (about 5 to 20 cents). `robot.js`: a pretend beginner for the browser |
| `features/coach/components/` | `CoachStage`, `SongSetup` (parts, goal), `SongProgress` (the bar map, before and after a lesson), `InputMonitor` (live level, last note heard, notes in the last 5 s), `MiniTab`, `CameraView`, `ReferenceNotes`, `DebugPanel` |

Small changes outside the folder: `makeClickTrack` in `drills.ts`,
`technique` on `SynthNote` and `sections` on `TrackTab` in `trackSynth.ts`, the Coach link in `TopBar.tsx`,
five tables at the end of `supabase/schema.sql`.

## Rules the code depends on

- **One mouth.** The session talks through `mouth()`: `LiveVoice` when it's on,
  else `useVoice`. Both have `feed`, `flush`, `speak`, `hush`, `speakingRef`.
  `flush` resolves when the words were *heard*; the count-in depends on that.
- **The live voice knows only what we tell it.** It can't hear the bass or see
  the hand, and its prompt says so. Takes reach it as text when they end, never
  while playing.
- **Things GPT-Live's API doesn't do, and what stands in for them:**
  - A hand-over (`session.delegation.created`) carries no words, so
    `PhraseBuffer` matches it to the transcript. Words can arrive after it.
  - Nothing says when it starts or stops speaking, so its sound is measured.
  - There is no event to stop it (the docs now say an appended instruction can
    interrupt it; untried), so `hush()` turns it down until it's done, and
    `hold()` keeps it silent for the whole click.
- **Every hand-over gets an answer or is let go** (`answer`, `settle`), or the
  voice waits on it.
- **Money.** The server refuses a live session when the month's total is over
  the cap **or can't be read** (no `coach_usage` table): unknown isn't zero. The
  browser reports seconds every minute; three failed reports end live mode.
  Opening a session bills 15 s, which the server records itself, so the browser
  never reports those. Claude calls are counted but never blocked.
  The seconds come from the browser, so the cap is honest only for people you
  trust. Don't open live mode to others without counting on the server.
- **The live mic is never the bass input** (`pickVoiceMic`). If the interface is
  the only input, live mode says so and doesn't start.
- **Speech counts unless a take is running.** It used to be ignored whenever the bass was
  sounding. On 23 Dec the owner's voice was getting into the bass input, so every sentence
  looked like playing and was dropped, though it was heard word for word. Now only a
  running click needs "hey coach" (`speechCounts`).
- **Notes heard while the player talks aren't notes** (`withoutTalk`, from when their words
  show up on screen, less 1 s). Not during a take: talking over real notes must not remove
  them. When a sentence brings three notes and nothing else was played, the lesson says the
  bass input is picking up the voice and offers the channel there and then.
- **A part is found inside a whole sentence** (`partAsked`): "is it okay if we just learn the
  interlude". Any word that could change the meaning ("slower", "not") sends it to Claude.
- **Silence has no colours.** Until a note is heard, nothing on the tab is marked. A silent
  take used to turn every note pink (missed), which read as a perfect take, and "Nothing
  heard" was only in the log. Now the coach says it. The tab also says what its colours mean.
- **A silent count-in only points at the cable once.** `nothingHeard`: "I didn't hear your bass.
  Check the cable and the volume" until the bass has been heard in this lesson; after that
  "No rush. Say “again” when you're ready." It used to blame the cable twelve seconds after
  hearing four notes through it.
- **The input card opens the input only if nothing has yet** (`DrillInputCard`). With a song
  open the card moves to Options once the input is ready. It used to reopen the input there,
  which made it not ready and moved it back: 702 openings in 6 s, stuck on "Opening…".
- **Colours stay up while the take is discussed.** The next tempo is applied
  when the click starts (`armAfterSpeech(next)`), not when the coach talks.
- **The click is a soft knock:** plain 880 and 660 Hz tones (`CLICK` in `drills.ts`, shared with
  the drills and the played example). It was a square wave at 1600 and 1000 Hz, piercing in
  earphones; this is about 8 to 9 dB quieter as the ear hears it. Clicks start at the same times.
  The song player's metronome is separate and unchanged.
- **The click's clock is checked during the count-in.** An audio output can say
  "playing" and then stand still for a while; without the check the whole take
  is graded against a clock running ahead.
- **Short, enforced twice.** The prompt asks for one sentence, two at most,
  and never to talk about the app or ask permission. The browser then cuts
  every reply (and the recap) to two sentences (`capSentences`, one with "just
  tell me if it's right"), dropping the rest unheard. The first real session (Dec 2026) had the
  coach explaining the app, asking "want to…?", and reacting to every pause in
  free play; the owner found it insufferable. Don't loosen this. Never invent
  a measurement. Personalities (Strict sensei,
  Chill friend, Hype coach) change tone only. All of this is in
  `livePrompts.ts`; the system prompt and the session context message stay
  byte-stable for prompt caching. Don't put per-take data in them. Two
  marks: the system prompt, and the last finished turn. Never this turn's JSON: it's
  different next time, so a mark there never hits. History is trimmed by half at 24
  turns (`addTurns`), because dropping one each time changes the start of every request.
- **Every tool must carry `say`.** From Sonnet 5.5 on, words written before a tool call
  can come back as hidden progress notes instead of text. On Sonnet 5.6 the coach set
  exercises in silence 6 times out of 8 until its words moved into the tool.
- **Models:** Sonnet 5.6 for take feedback and questions; Opus 5.5 when stills
  are attached (hand questions, or a take with posture habits) and for the
  session review. Effort `low` for normal turns, `medium` for Opus hand
  questions and the review. Server-side refusal fallback is on.
- **Tools are `strict` with `tool_choice: auto`.** Forced tool choice returns
  400 on these models. Tool calls are read from the final message, so
  `eager_input_streaming` is off.
- **Matching** (`matchTake`, `lineUp`): the played notes are lined up with the written ones in
  order, the cheapest way that explains the whole take. Same pitch class counts (octave errors
  forgiven). Within ±150 ms is a hit; further out is `late` or `early`, never a hit and never clean.
  A slip in time costs once, where it happens, and staying that late afterwards costs almost nothing.
  Bands: tight < 25 ms, loose 25–60, off > 60.
- **Clean has one rule** (`isClean` in `match.ts`), judged per bar: every note right, within 40 ms of the
  beat on average, and not leaning early or late by more than 40. In a bar of four or more, one
  note (or one in eight) may be 60 to 80 ms off. A take is clean when every bar in it is, there's next to no
  extras (one, or one in 25 notes) and nearly every note was named. It used to be two rules
  that disagreed, and no note could be over 60 ms off: hands that wobble by 30 ms, ordinary for a
  beginner, were clean 67% of the time and now 8 in 10 or more (`scripts/coach-lab`). The numbers are a choice, not measured on the owner.
- **Late isn't missed.** On the owner's own bass, holding one note a whole beat instead of
  half put the next five 200 to 550 ms behind. Each was a pink "missed" plus a pink +, and the coach said
  to pluck more firmly, though every note was right. The coach names the one wait that slipped
  (`rhythmSlip`, fix `rhythm`), not the notes it dragged along. Until 24 Dec notes were paired
  closest-first and only what was left over was put in order. A note held a whole beat too long
  then landed every later note on its neighbour's place: "wrong notes" or "missed" nine times in ten.
  `scripts/coach-lab`, before and after: held a beat too long 10% to 88% fair, held half a beat
  57% to 84%, a beat late from the start 6% to 100%, all students 75% to 92%, none worse by more than a point.
- **Live:** a note isn't called missed until they've played past it, or it can't come any more: the wait next to
  it, 1.2 s at most, plus however late they are already. Right after a slip one mark may still be corrected,
  "missed" to "late". It runs on every frame, so it only looks a few notes back (`LOOK_BACK`): 5 ms for 256 notes.
- **Tab colours:** green tight; yellow the right note early or late, with the word under the first
  of a run when it's over 60 ms; pink only wrong or missed. The green limit (25 ms) wasn't touched:
  in that recording the timely notes were 121 ms early to 145 ms late with no steady lean, so no wrong delay
  setting explains it. The picture and sound of a screen recording aren't lined up well enough
  to check the delay itself.
- **A note with no pitch isn't a right note.** It counts as in time (`unnamed`), never as
  a hit, and on the tab it's a dashed outline, not green: with more than one or a tenth of them the coach says it couldn't make them out,
  and song bars with that many are left out. It can still be found dead. Slaps and pops are
  exempt: the detector often can't name them. A named note beats an unnamed one 75 ms
  closer, because a finger landing just before the pluck is heard as an unnamed note.
- **Strumming earns nothing.** A strum has no one pitch, so it used to match every note on
  timing alone: strums on the beat were about 80% "right", and without the click they passed as
  a try at the exercise. Now they score 0 to 1% (the owner's notes mixed into strums), the coach
  says to pluck one string at a time (`mostlyUnnamed`), and lining up without the click needs
  notes with a pitch (`alignFree`). Single wrong notes were always judged properly.
- **One held sound isn't many notes** (`heldSound.ts`). The owner growled into the input and it
  scored as playing: every wobble is heard as a pluck, so held near the tab's note one always
  landed on the beat (53 to 58% right). A pluck falls and rises 10 to 25 dB on a real bass, a wobble 1
  to 3. Seven in a row moving under 5 dB, with half as many again as the tab has there, lose their
  pitch: 5 to 8% now. Five in a row and 6 dB cost the owner's buzzing clip 5 right notes, so don't.
  Clean takes, the buzzing clip and every sampled-bass verdict are unchanged. **Not caught:**
  separate sounds at the right pitch on the beat, sung or not. The input is taken to be a bass.
  Only tried with made-up voices.
- **Extra notes show and count.** A pink + under the tab, the flash and the optional thud, once
  the note can't belong to a written one (`straysSoFar`, same noise rule as the judging). Half as
  many extras as written notes is "a lot of that isn't in the tab", before any smaller problem,
  unless notes buzz or die, which makes extra sounds. Careful playing on the owner's bass leaves
  about 2 noises in 52 notes: that's what the allowance is for.
- **Ghost notes in the tab** are kept apart from the graded notes (`Exercise.ghosts`), drawn
  as an x, and take the plucks played on them. Playing or skipping one is never a mistake.
- **Two clocks.** Notes have the input delay taken off; the sample ring doesn't. Always cut a
  take's sound with `takeSound`, or every sound check listens that much too early: at 60 ms
  it missed every dead note and called good ones dead.
- **"Again", "stop", "show me" and "play that back" drop a reply still being written**
  (`dropReply`), or its exercise replaces the notes in the middle of the click.
- **Verdict order** (`localVerdict`): nothing played → clean (+5 BPM) → stopped → wrong
  notes → missed (−10 BPM if over 25% bad) → technique → rushing/dragging (bias
  and mean both ≥ 30 ms) → uneven → sound → posture.
- **The same mistake twice changes the exercise** (`Practice` in `practice.ts`), for verdicts the
  browser says itself. The second time the same written note goes wrong, that note and its
  neighbours are looped four times, 10 bpm slower; one clean loop gives the whole thing back at
  the old speed. A mistake with no place (behind the click, wobbling) gets a click 10 bpm slower.
  Four takes with the same mistake, three missed loops or a third loop of the same line go to
  Claude with `take.stuck`. Bars of a song aren't counted while
  their hard notes are looped. Takes without the click, and takes they talked over, don't count.
  Where Claude isn't there to decide (one-word mode, or it can't be reached), three missed loops
  lead back to the whole thing, slower (`Practice.alone`): without that it looped for ever. Going into
  a loop or out of it is never handed to Claude for a look at their hands, which lost the way back.
  A slip at the turn into the next round isn't looped, because the loop wouldn't contain it.
- **What the coach just said it will play is already set** (`setUp`): the new speed or loop goes on the
  stand before the sentence is spoken, so "again" or a question that cuts it off still leads to it.
  The screen follows when the talking ends. Playing the old line over that sentence, without the
  click, counts as playing around: they haven't seen the new notes.
- **No line is said twice running.** Each problem has two or three wordings, all in
  `practice.ts`; "slower" is said exactly when the click will be slower (tested).
- **Stopping partway isn't missing notes** (`stoppedAt`): a take that ends in four or more
  written notes nobody played (or two or three, if that's a third of the take), after at least
  two that were, is "stopped". Fewer at the end may only have been too quiet, so the coach says
  "The last two notes didn't come through" and keeps the speed. The part before the stop is
  praised only if it was right and in time. The verdict says
  where ("You stopped before fret 5 on the A string, 4 of 8 notes in"), names a wrong note
  from the part that was played if there is one, and keeps the speed. It used to be "A few
  notes didn't come through. Try it a little slower", 10 BPM down, for a first half played
  right. Claude gets `stopped` in the bundle and one prompt line about it; that line has not
  been checked with `scripts/coach-replies` (it needs a real key). The song plan still counts
  the bars that weren't reached as not clean.
- **Sound flags compare to your own clean notes** (setup step "Your clean
  notes"), not fixed levels. Buzz needs that reference. On a real bass
  it catches almost nothing; buzz is heard from the pitch instead, see "Buzz from the pitch".
- **A sound flag has to be a pattern:** at least 3 notes and a quarter of the
  take (`isSoundPattern`). One odd note is never mentioned.
- **Cut short is a sudden drop, not quietness.** Strings fade by themselves, so a note counts
  only if it falls 14 dB within 0.1 s before 60% of its written length, and stays down. On
  real notes cut short on the computer (not by a hand): 84 of 84 found, 0 of 469 good ones flagged, and no habit
  reported on 17 lines by a pro (`scripts/bass-model/cut_score.mjs`).
- **What each flag looks for.** Dead: the level collapses 90–160 ms after the
  pluck (a short note played on purpose doesn't). Weak: against the take's own typical
  note. Clank: a bright click *and* little body under it. Ringing: see Muting.
- **Hand checks are off** (`HAND_CHECKS` in `posture.ts`) until the clips show the tracked
  fingertip is on the right fret at least 80% of the time. The first version had the hand
  upside down (the palm is *below* the neck in the picture), so "thumb over" fired on good
  hands. While off: no fret marking, no finger or thumb claims, no hand guide. Claude still
  gets stills and may mention only what is plain to see. When on, they need calibration: tap the nut, then the 12th fret, on the
  mirrored preview. Fret n is at L(1−2^(−n/12)) with L = 2 × nut-to-12th.
  Finger-on-fret says "unknown" unless confident. A habit needs 3+ notes.
- **Half duplex voice** (`ears.ts`, used by `useVoice.ts`), unless "I'm on headphones" is on in
  setup: then nothing is dropped and "stop" or any two words over the coach stop it. On laptop speakers the recognizer
  hears the coach and finalizes that text a second or two after it stops; the
  first version passed it on as the player's words, so the coach answered
  itself in a loop. Now: speech that began while the coach was audible (or
  0.7 s after) is dropped unless it's the player's (next point), the recognizer is reset
  when the coach goes quiet, and for 2 s after, text that's 60%+ the coach's *last four*
  words is dropped (it was 5 s and anything it had said, which ate "the D string").
  Playing a note always interrupts.
- **No echo is noticed by itself.** After three talks in a row where the mic picked up nothing of
  the coach, there is no echo to fear (earphones, or a computer that removes it), and nearly
  anything said over it counts. The first trace of the coach's voice ends that.
- **Cutting in** works on the first words heard, not at the end of the phrase, and drops the reply
  and its count-in. It used to need "hey coach" or the headphones setting, so everything else said over the
  coach was thrown away. The app knows what the coach is saying, so its echo is a run of those
  words in order (`saidOver`). The player is "stop", "wait", a short request nothing the coach is
  saying sounds like ("slower please", "which fret", "again": `isShortTalk`), or about three other
  words. Once they've cut in, the rest of the sentence is theirs, even in the coach's words. A word
  the coach is saying right now stays ambiguous and is dropped: "again" over "Clean. Again at 85."
  In a made-up test with misheard words, the coach passes for the player on 0.5% of tries, as
  before. The coach's own lines avoid "spot", which comes back as "stop". In the
  app: quiet 0.4 s after the first word, against never. Talking also stops an example or a count-in
  about to start. "Stop talking" on screen does the same.
  Tried with fed-in words only, not a real mic or a real echo.
- **A deaf microphone is said out loud** (`deafMic`): the browser's speech recognition always uses
  the computer's default input. When that is the interface the bass is on, a box says so, before
  the lesson and in it, until the browser has understood something. Only Chrome names the default,
  so other browsers are only warned when the bass input is the only one.
- **Anything said in the count-in counts** (`speechCounts` with `"countin"`), since nothing is being
  played yet: the click stops and the question is answered. Only counting along ("one two three
  four"), a filler word or "again" is let go. It used to be commands only, so "wait, which fret?"
  was dropped without a trace and the take ran on. A sentence begun in the count-in still counts
  when it is finished after the first beat, as long as no note has been played (`heardDuring`).
- **A count-in a question cancelled comes back after the answer** (`OwedCountIn` in `turns.ts`):
  whether the question cut off the coach, an example, the pause before the click or the count-in
  itself. Without it the exercise sat on screen under "Listening" until they said "again". A
  command ("stop", "wait") clears it, and so does an answer that sets something itself. Not
  covered: "hang on, I need to tune" goes to Claude as a question, so the click follows its
  answer; "stop" ends that.
- **"Weak" only where it means something.** Legato and unnamed notes are never
  weak (no pluck of their own), plucking spread counts only real plucks that
  hit (over 9 dB), and free play gets no sound verdict at all: songs have soft
  notes on purpose. It used to call every free take "weak".
- **No-click takes have no beat**, so never rushing/dragging; `ownTempoBpm` is
  sent instead.

## The ears: how good they are

The first version's note detector (loudness jumps) and sound flags were wrong
too often to coach from. Both were rebuilt in Dec 2026 and scored on sampled
basses with known notes: 6 instruments, 10 patterns, about 1,900 different notes
heard through 4 kinds of signal (7,896 in all), plus notes with faults added on purpose.

| Per 100 notes | Before | After |
| --- | --- | --- |
| Named exactly right | 62 | 83 (+7 an octave off, which matching forgives) |
| Phantom plucks | 12 | 3.8 |
| False "changes" | 15 | 1.8 |
| Clean notes called ringing | 36 | under 1, outside notes held into each other on purpose |
| Clean notes called dead | 22 | 0 |

"Before" is from the first, slightly easier set of recordings.

Finger and pick basses do best (99% found, about 1% wrong). Weak spots: one of
the two slap basses (14% wrong), fretless (91% found, 8.5 false changes), and
notes that overlap (38% exact). Of the added faults it catches 98% of dead
notes, 98% of buzz (47 of 48, all heavy) and 79% of ringing (the check before
`lingering.ts`). Quiet buzz, by the same rule: 0 to 24%.

**These are samples, and the faults are simulated. None of it is a real bass
through a real interface.** Check the Measurements panel on real takes first.

`PluckDetector` is shared with Play Along, drills and the timing measurement.
Before and after changing a threshold in it or in `SOUND`:

```bash
python3 scripts/bass-bench/render.py /tmp/bass   # once, a few minutes
scripts/bass-bench/run.sh /tmp/bass              # about 25 s
```

`found` is right pitch at the right time; `+pluck` and `+chg` are notes nobody
played; flags are false alarms unless marked `BAD:` (a fault that was added).

### First real clips, 23 December 2026

Three clips of the owner's bass, saved as video with Clean bass on, so the sound had been
gated, compressed and limited. Run with `scripts/bass-clips`:

| | |
| --- | --- |
| Clean notes named right, frets 0 to 12, one at a time | 51 of 51 |
| Clean notes wrongly called buzz / dead / weak | 0 / 0 / 0 of 51 |
| **Buzz caught** in the clip of buzzing notes | **4 of 56** |
| Same, if clean *fretted* notes were the comparison | 16 of 56, but 3 of 51 clean ones flagged |
| Sounds heard between the 51 notes that weren't notes | 61, all but 10 quieter than a pluck |

- The 56 are the loud notes in the clip; nobody has marked which ones really buzz.

### Raw clips, 23 December 2026

The same three, Clean bass off, WAV. **The input was too loud:** the fretted notes on the E
and A strings of the buzz clip are nearly all clipped, which adds harshness of its own. Good for
note names and noise, not for judging buzz.

| | |
| --- | --- |
| Clean notes named right, frets 0 to 12 | 52 of 52 |
| Extra notes counted in that clip | 42 before, **1** now (video clip: 61, now 8) |
| Groups of four notes spoiled by them | 11 of 13 before, **0** now (video clip: 13, now 3) |
| False "weak" flags | 27 before, 0 now |

- **Noise between notes** (`noiseBetween`): a finger landing or lifting is heard as a quiet
  note. Unmatched sounds 10 dB under the take's right notes, and the pitch sagging as a finger
  lets go, are dropped before anything is judged. There was a clear gap: notes stayed within 5 dB of
  their typical level, and nearly all the noise was 10 or more under it. Only with written notes; free play still lists
  the noise. A noise under a note that's still loud can slip through.
- **Buzz by tone** (brightness against your clean notes) doesn't work on a real bass: 0 to 4 notes
  caught per buzzing clip. Comparing with clean *fretted* notes instead makes it worse: 43 to 47% of
  12-note stretches of the raw clean clip were called a buzz habit.
- The scorer has no note lengths, so "you let go too soon" means nothing there.

### Buzz from the pitch, 23 December 2026

Three more takes, input turned down: nothing clipped. They showed what buzz does on a real
bass (`fretBuzz.ts`). The string rattles on the next fret, so the note **starts about one fret too high,
drops after 0.1 to 0.4 s to the fret being held, and stays there while it rings.** After the drop the
buzz take runs up frets 1 to 11 on every string, in order; the first pitches have gaps
and repeats. A finger letting go also makes the pitch fall, but the string is dying by then.

| | Notes that buzz, from the pitch |
| --- | --- |
| **Buzz take, not clipped** | **23 of 44** (by tone: 0) |
| Buzz take, clipped | 11 of about 47 |
| Buzz clip, video with Clean bass on | 7 of about 50 |
| Clean takes, all three | 2 of 155 |
| Normal playing, all three | 1 of about 410 |
| Sampled basses, six kinds, all clean | 7 of 1,908, all on one slap sound |

- In the buzz take the coach now counts 43 of 44 notes as right, with "the notes buzz" as the problem.
  Before, notes that started a fret high were called wrong.
- The settings were picked on the unclipped buzz take, so expect a little less on the next one.
- Nothing is recorded first: it needs no clean notes. Your clean notes still help with heavy, noisy buzz.
- **It misses** buzz that rattles without moving the pitch, and notes shorter than about 0.3 s (most
  of the normal takes). In fast lines a buzzing note can still be called wrong.
- Left out on purpose: a drop to an open string (that's a finger lifting, unless the tab has that
  pitch fretted), a drop to a note written there, and anything that gets louder again (a new
  pluck; without this, playing down one fret at a time looked like buzz).
- Above 9 kHz and a quicker fade also differ (0.84 and 0.82, 0.5 being chance). Not used.

Tried and dropped: a fixed look-back for steady ripple (a long one hid fast
repeats, a short one split a low B in two), so it follows the note's period;
"ringing" as any energy at the old pitch (chromatic low notes share it);
"dead" as short sustain (staccato is short too); "clank" from low clarity alone
(20% of clean slaps).

## Deviations from the spec

- GPT-Live-1.2 was the owner's choice over Gemini; there is no second adapter.
- **The camera is never sent to the live voice.** Claude looks at stills instead:
  cheaper, more private, and the spec says the voice must not judge from video.
- Live mode never starts by itself when you "start learning something new".
- The browser never holds an OpenAI token: our server exchanges the WebRTC offer.
- The quiet voice uses the Realtime API, because `/v1/audio/speech` shuts down
  on 2027-01-06.
- The wrong-note thud is off by default; the tab always flashes.
- Claude is called from Next API routes with the server `ANTHROPIC_API_KEY`,
  like the rest of the app, not from Supabase Edge Functions.
- `coach_takes` has its own `user_id` so RLS doesn't need a join.
- MediaPipe (`@mediapipe/tasks-vision@1.5.0`) loads from jsDelivr at runtime,
  not from npm. Override with `NEXT_PUBLIC_MEDIAPIPE_BUNDLE_URL`,
  `NEXT_PUBLIC_MEDIAPIPE_WASM_URL`, `NEXT_PUBLIC_MEDIAPIPE_HAND_MODEL_URL`.
- Tab mode lives in `/coach` with its own `MiniTab`, not inside
  `AlphaTabPlayer`. Open a song directly with `/coach?song=<id>`.
  The song list is every library song (`useAllSongs`). Account songs come
  without their tab, so picking one downloads it with `hydrateSupabaseSong`,
  as the player page does. Don't filter the list on `tabData`: that hid every
  account song.
- Not built: the weekly look-back.

## Setup

Run the coach part of `supabase/schema.sql` (the five `coach_*` tables and
their policies). Without it, signed-in saves fail with a console warning, weak
spots stay in localStorage, and live mode refuses to start.

Live mode and the natural voice also need these on the server (never
`NEXT_PUBLIC_`): `OPENAI_API_KEY`; `COACH_LIVE_USERS`, the emails or user ids
allowed, comma separated, empty meaning nobody; and optionally
`COACH_MONTHLY_CAP_USD` (default 30, all of the coach's costs together).

## Learning a song (`songPlan.ts`)

Built 23 Dec 2026 to the owner's approved design.

1. **Parts**, once per song. Names in the tab file are used as they are. Without any,
   repeats are found by comparing notes and the names are guessed; the player checks
   them. Parts with the same notes share their progress, so they're learned once.
2. **Goal:** which parts, how fast, by when. `draftSteps` spreads the new parts over the
   first three quarters or so and keeps the last step for playing it all. It's always
   drafted from today, so falling behind changes it. Saying a goal out loud works too
   (`set_goal`). "Just practice" skips it.
3. **Progress is measured per bar** (`barResults`), never judged by a model. *Learning*:
   tried. *Solid*, which counts as learned: three clean takes in a row at the goal's
   speed. *Mastered*: clean again on a later day. Two poor takes in a row drop it a step.
   A bar is clean by the same rule as a take (`isClean`, below), with at most one extra (none, when
   the take is full of them). Sound
   problems don't count against a bar, and bars that can't be judged are left out.
4. **Each lesson** starts with one question ("Chorus 1 next, or something else?"). It is
   written locally, costs nothing, and is the only time the coach asks before deciding.
   A yes, or the name of any part, starts at once without Claude. Anything else goes to
   Claude, and the question stays up until something is set. **When the goal is one part
   there is no question:** they've already said what they want, so it goes straight in.
   In a song Claude is told to set the song's bars, never a warm-up. On the first live try
   (23 Dec) it set open strings instead of the part the player had picked.
5. **After a take** Claude gets `goalProgress` ("2 of 3 clean takes in a row at goal
   speed"). `plan` is in the stable context and only changes when the goal does.
6. **After the lesson** the review adds notes per part. Notes on parts that weren't
   played are dropped. The player can edit or delete any.

Limits: a click-along is at most 16 bars, so the last step, the whole song without
stopping, is checked in pieces. "Behind", "too soon" and "a lot of bars a day" are
first guesses. If two devices change the same song offline, the newer copy wins whole.

## Starting, music and what passing takes (24 Dec 2026)

From the owner's first recorded lesson on the live site, in live mode. What it showed, and what changed:

- **What's being worked on, and what passing is, are always on screen** (`goalNow`): the part's name, then
  "Every clean take gets faster. Speed 105, goal 140.", or at goal speed "Play it clean 3 times in a row
  to pass." with three dots. After a take, "14 of 19 notes right and on time." The coach says the rule
  once a lesson. The rules are still `isClean` and `CLEAN_RUN`; `passing.ts` only words them.
- **The start.** In two of five takes the owner came in about 2 s after beat 1. Now the count-in shows
  its number, and a first note that was missed or well off brings the two-bar count-in back.
- **"I start when I'm ready"** (`onCue`; under More, or "start on my cue"). `armAfterSpeech` stops short
  of the click and waits. Playing starts the take, matched at their own tempo (`alignFree`), judged by the
  browser, and never "late for the click". "Go" still gives the click.
- **Music** (the button by the tab, or "bring in the music"). The click's track stays the clock; the recording is
  steered to it with the player's sync map. The two bars before theirs are heard as the count-in, with the click
  at 35% except in the bar that counts them in.
  A recording that isn't lined up (no DTW map) is refused with a reason: they'd play to one beat and be
  graded on another. No music under the looped hard notes, under exercises, or when playing on their own cue
  without the click. Measured in headless Chrome at 60% speed: 6 ms off at beat 1, within 7 ms after.
- **Sentences in pieces** (`PhraseBuffer`). A 0.7 s pause ended a phrase, so "Can we do, um, ... verse one" reached
  Claude as its last piece. Ordinary talk now gets 1.4 s, commands 0.7 s, and 0.5 s once the voice has handed it over;
  pieces within 3 s are joined at the hand-over. A late full stop is no longer a phrase.
- **Talk that isn't handed over leaves the count-in alone.** "Okay, let me redo it" stopped the click, and the coach
  answered "No rush". It is also "again" now, like "sorry, I wasn't ready".
- **The click waits for the whole line** (`midLine`). It started in the breath between two sentences and cut the
  coach off at "Pluck".
- **Less waiting.** "Verse one at 75 percent" starts without Claude (`sectionAsked`); it took about 3 s before the
  first word. Anything it doesn't fully understand still goes to Claude, at Claude's speed.

- **The song from the top** (`startTop`, `setTop`; a button at the start and by the tab, or "start from the top of
  the song", "with the intro", "a runway"). Second recorded lesson: the owner asked for this twice. Claude, who had
  never been told about the recording, said "The bass is silent in the intro" and then "I can only play the bass line,
  not the real song". Now the recording plays from bar 1, at goal speed unless they name one, and they join where the
  bass comes in, for up to 8 bars. The screen says how many bars are left, then counts the last two. "From the top"
  repeats all of it; other repeats get two bars. Runways stop at 90 s. Claude has `play_song` for other wordings.
  With no lined-up recording it says so and doesn't count in silence.
- **Without headphones**, only commands count while the song plays, or the singer would stop it.
- **Whose move it is** is on screen (`countInComing`). A take begun just before the count-in used to end the
  lesson's flow: the coach spoke, no count came, and the owner asked "is this on me, or are you gonna count me in?"
  The count-in they were owed now follows (`late`).

In headless Chrome a 38-bar intro was heard from 0.2 s in and never needed more than a 30 ms correction.

Tested: `songTop.test.ts` (the song from the top, whose move it is), `liveLesson.test.ts` (live mode with a stand-in voice), `practiceControls.test.ts`, `useCoachSession.test.ts`.
Not tried: Claude choosing `play_song` for real, a real GPT-Live session, a real bass, or a real song's sync map by ear.

## The screen

One rule from the owner: simple, and one thing at a time.

- **Before:** how much you've played (`LEVELS`), what to work on, your input, camera,
  Start. Everything else is under Options. With a song open: the goal, the bar map,
  today's bars and Start; level, input and camera move to Options once they're set.
- **During:** your video, what the coach just said, the one thing to play and where to
  start ("the A string (second thickest), fret 3"). Typing, the conversation,
  measurements, cost, live mode and starting on their own cue are under More.
- The tab explains only the signs it uses. Don't add a panel here without taking one away.

## Showing and replaying (`demo.ts`)

- An exercise is played for them the first time (at most 12 s), and on "show me". Not
  with "just tell me if it's right".
- "Play that back", or Claude's `replay_take`, plays their own sound around one note,
  then the same notes played right. It comes from memory and never leaves the machine.
- After either one they are always counted in, so nobody is left in silence.

## What Claude is told besides the take

- `level`, in the stable context. When it's set, the coach starts the lesson itself.
- `last`: how the last lesson on this device ended (`loadLastLesson`), used only to open the lesson.
  It is written after every judged take (`lessonSoFar`: what was worked on and what the last
  take still needed), and replaced by the review's recap when the lesson is ended on purpose.
  It used to be written only then, and only if the review answered, so a closed tab left
  nothing. One or two takes don't replace a reviewed recap (`saveLessonSoFar`), or opening the
  coach for a minute would wipe it. Weak spots and the saved session still need "that's it for today" and the review.
- `progress`: this take against the last one of the same exercise.
- Stills from *during* the take, every 1.2 s, cropped to the hands (`handCrop`, up to
  8 kept and spread out). A hand question sends some of these plus one from now,
  labelled. On the first camera take and every 4th after, two are sent unasked.
- `plan` and `goalProgress`, with a song open: see "Learning a song".

## When it gets messy (`turns.ts`)

- **A touched string isn't playing.** While the coach talks or is about to count in,
  it takes three notes close together to interrupt it (`PlayGate`): within 1.5 s, or within two beats
  of the exercise on screen plus 0.3 s when that is longer, up to 3 s (`gateWindowSec`). With a
  plain 1.5 s, quarter notes under 80 bpm never got through, so a beginner playing slowly
  couldn't interrupt and the click started on top of them. Not tried with a real hand on real strings.
- **Playing over it silences the reply, it doesn't cancel it.** The exercise still
  arrives and is counted in once they stop (`lateArmRef`). Speaking does cancel it.
- **Talking again before the answer:** if nothing was said yet it was one question
  with a pause, so the pieces are joined. Otherwise the cut-off turn goes into the
  history as "(interrupted)" (`cutOff`).
- **The wait is timed** from the last note, or from when speech recognition delivers
  the question (its own delay isn't seen). Medians show under Measurements.
- A click take ends 0.35 s after the last note's length, not at the end of the click.

## What is tested, and what is not

- Unit tests: `match.test.ts`, `sound.test.ts` (synthetic buzz/dead/clank/
  ringing/glide), `posture.test.ts` (synthetic hands), `coach.test.ts`
  (exercise, verdicts, intents, sections, weak spots), `lib/coach/live.test.ts`
  (request body, model choice, tool events).
- `liveRules.test.ts`, `liveVoice.test.ts` (the live client against a stand-in
  connection), `access.test.ts` (who, cap, prices), and tests for both voice routes.
- Checked in headless Chrome on a production build, with sampled bass notes as
  the input and stand-ins for Claude and OpenAI: greeting, exercise, count-in, a
  take scored 8/8, going live over a real local WebRTC connection, a hand-over
  answered, a planted wrong note named, "go quiet", recap, the cost meter.
- **Real Claude, 22 Dec 2026:** `scripts/coach-replies` and three lessons in a browser
  with `robot.js`, which reads the tab and plays it with chosen mistakes. It named the
  planted wrong notes and the late take, noticed the improvement, chose by itself to
  play a mistake back, and gave a recap. First words 1.2 to 2.7 s after a take. That
  browser made no speech sound, so the voice wasn't heard.
- **Never run against the real thing:** a GPT-Live session, the read-aloud voice,
  a real bass, the camera and MediaPipe, speech recognition. For
  GPT-Live, the request fields match OpenAI's reference as of 22 Dec 2026, but
  standby may keep it from speaking after a take (audit item 5). The server logs
  OpenAI's reason if a session is refused. The four tables exist in the project;
  saving to them hasn't been checked.
- **A line the live voice never says is said by the quiet voice** (`unsaid` in `liveVoice.ts`,
  wired to `useVoice().speak`). `SpokenWait` gives up after 5 s without the line starting;
  the line then goes out the other way, the live speaker is turned down in case it wakes up
  late, and the count-in waits for the other voice. If the provider sends `session.paused`
  (its docs say it can; not seen), the other voice is used at once until `session.resumed` or
  anything heard or said. Before this the verdict was simply lost and the click came after 5 s
  of silence. Tested against the stand-in only. Not known: whether the events arrive on the
  data channel, and whether a late line really is muted. On speakers the live mic may hear the
  quiet voice, since the browser's echo cancelling doesn't cover the system voice.
- **Song goals, 23 Dec 2026:** a whole lesson in headless Chrome with a pretend player and
  a stand-in for Claude: parts, goal, a spoken answer, four takes, bars learned, notes,
  reload. Not tried with real Claude (the prompt changed: run `scripts/coach-replies`),
  a real bass, or the account table. That test found the bass input could be opened
  twice at once, with both copies feeding one detector and inventing notes; fixed in
  `bassInput.ts`.
- `fairGrading.test.ts`: the bugs fixed on 23 Dec 2026 (audit items 46 to 51), with made-up
  notes. The changes in `useCoachSession.ts` (dropping a reply, ignoring a knocked string)
  have no test of their own and weren't tried by voice.
- The hand thresholds (`HAND`, `TECH`) are still first guesses from synthetic data.

## Muting

The owner is working on this, so it comes first among sound problems (`lingering.ts`).

- **Under a note:** every string played in the last 4 s is checked, not only the note
  before. Its overtones must stand out where the new note has none, and must have been
  there before the pluck.
- **In a written rest** of 0.3 s or more: the sound must drop 16 dB once the note is over.
  The string named is the one that is loudest, which may not be the last one played.
- **Not flagged:** notes written to ring together, a string under its own next note, and
  fewer than 2 cases or 10% of the notes.
- **What the coach says** depends on the string: open = touch it; fretted = loosen the
  finger but keep it there; rests = rest the plucking fingers on the strings.
- A right note is often heard an octave low, so the *written* pitch is used for hits.
- **A wrong or missed note next to a ringing string is marked `unsure`.** Ringing can hide
  a pluck, so up to 25% of these are put down to the ringing, not the player.
- The tab shows pink dots from each note that rang on. The last take stays on screen until
  the next count-in (`showNext` in `useCoachSession.ts`).

Scored on 135 phrases built from real notes with some left ringing at known levels
(`scripts/bass-model/ring_make.py`, `ring_score.mjs`), 22 December 2026:

| | Old check | Now |
| --- | --- | --- |
| Last note rings on, loud / quiet | 68% / 22% | 88% / 80% |
| An older note rings on, loud / quiet | 0% / 0% | 74% / 62% |
| Rings into a rest | 0% | 85% |
| Clean notes flagged | 0.1% | 1.2% |

The old column is from the first 45 phrases, before a labelling mistake in one bass was
fixed, so compare it roughly.

**Can't hear:** a high note ringing under the same note an octave lower (they share every
overtone), strings that were never plucked, and two low notes a fret apart. Not tried yet
on the owner's bass.

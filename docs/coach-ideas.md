# Voice coach: ideas for what to build next (24 December 2026)

Written after [the second audit](ai-coach-audit-2.md), with the current design set aside. The
question was: what would make one beginner play better, and want to open the app tomorrow?
**None of this is built.** Twenty ideas were written down; five are kept and worked out below, the
rest get one line each with the reason.

**About the sources.** They were found by web search on 24 December 2026, but the pages could not
be opened from the machine this was written on. Every claim below comes from a search result's
summary, so check a number before leaning on it. Much of the research is small (10 to 30 people),
done on skilled players, or on other skills than music. It points a direction; it proves nothing
about this app.

What the research agrees on, in four lines:

- Good practice is finding the one hard spot and repeating it until it stays fixed. Minutes and
  repeat counts don't predict anything ([Duke, Simmons and Cash 2009][duke]).
- Feedback after every try helps today and hurts tomorrow. Guessing your own mistake first, and
  asking for feedback when you want it, both help ([guidance][guidance], [guessing first][estimate],
  [asking for it][selfcontrol]).
- Hearing a model helps when you then judge yourself against it ([Hewitt 2001][hewitt]).
- People stay for music, choice and a feeling of getting better, and leave over points and guilt
  ([Fender survey][fender], [rewards][rewards], [broken streaks][streaks], [why adults quit][adults]).

## The five

### 1. Zoom in on the spot

> Second take, and the jump from fret 3 to fret 5 is late again. The coach doesn't say "again".
> "It's the jump. Just those two notes, round and round." A click, two notes, four times. The
> third and fourth are on time. "That's it. Now the whole bar." The bar comes back, and the jump lands.

- **Why.** It is the one thing that separated the best practisers in the study above: they stopped
  at the mistake and repeated the spot until it held. The app's answer to a repeated mistake today
  is the same sentence and 10 bpm slower (audit finding C1).
- **Screen.** Adds nothing. The tab strip shows two notes instead of eight. It replaces the tempo
  ladder as the first response to a mistake.
- **What exists.** The matcher already names which note went wrong. `exercise.ts` builds an
  exercise from any list of notes, and the song plan already cuts bars. Missing: a count of takes
  in a row with the same fix, and a rule in the browser, not in the prompt, that picks the notes
  around it and widens back out after three good loops of four. About 2 to 3 days.
- **Riskiest part.** Two notes looping is a very short take; the "clean" rule and the matcher have
  never been tried on one. And it only helps if the verdict is right, so it needs the audit's
  top change 2 first.
- **One evening.** No code. When the coach names a mistake twice, say "just those two notes, four
  times". See whether Claude sets that, and whether the bar is better afterwards than after two
  more full takes. Keep a tally on paper for five mistakes.

### 2. Trade bars

> "I'll play it, you answer." The coach's bass plays one bar. The click keeps going. The player
> answers in the next bar. The coach plays again without stopping. Four rounds, no talking. Then:
> "Third time was the one. Hear how short you made the last note?"

- **Why.** A model followed by your own attempt and a comparison is what the research on models
  found useful, and copying by ear is what [Lucy Green's project][green] found students enjoyed.
  It also fixes a plain cost: today there are about 10 seconds between the coach's last word and
  the player's first note, and one take per turn. Trading gives four takes in the time of one.
- **Screen.** Adds nothing. It could replace the "Listen first" step, since listening becomes part
  of playing.
- **What exists.** The example player, the click and the matcher. Missing: playing the example
  inside the take on a schedule, and judging the answering bars only. About 3 to 5 days.
- **Riskiest part.** Timing. The example, the click and the player's own bass must line up in the
  earphones, and the measured delay of the audio interface has to be right or every answer reads
  as late. Also, four takes with no words means the coach must pick one thing to say about four.
- **One evening.** Outside the app: record a loop of one bar of the line and one bar of click
  only, in any recording program. Play along for ten minutes. Did you play more and stop less?
  Did the bar get better without anyone telling you what was wrong?

### 3. Ask first, then say less

> The take ends. "How was that?" "I think I rushed the end." "You did: the last two notes were
> early. Again." Two takes later, both good, the coach says nothing: just the click. After the
> third: "Three in a row. Faster, or the next bit?"

- **Why.** Guessing your own mistake before being told is what made feedback stick in the motor
  learning studies, and feedback on every try made people worse later. It is also what a teacher
  does, and it teaches the player to hear themselves, which the app can't do for them. A good take
  needing no words also makes the lesson move.
- **Screen.** Adds nothing, and removes words. The coloured tab could wait until after the answer.
- **What exists.** The coach can already ask and wait for an answer, and every take has a measured
  verdict to compare the guess with. Missing: when to ask (not every take: the first of a new
  exercise and after a change), a way to compare "rushed the end" with the measurements (Claude can,
  given both), and "silent on a good take". About 2 days, mostly prompt work and its checks.
- **Riskiest part.** It can feel like a quiz, or slow, if it asks too often. Speech recognition has
  to catch a mumbled half-answer from someone holding a bass. And silence after a take must never
  be mistaken for the app being stuck: the click has to come at once.
- **One evening.** One prompt line: "After the first take of a new exercise, ask how it felt before
  you give the verdict." Run `scripts/coach-replies`, then play 20 minutes. Count the times your
  guess matched. If you start guessing right, it is working.

### 4. Yesterday's spot, cold

> The lesson opens. No "what shall we do today". "Yesterday the jump to fret 5 was late at 70.
> One go, cold." Click. The player plays it. "On time. That stuck overnight." Or: "Still late, and
> that's normal the day after. Two minutes on it, then the chorus." At the end: "Tomorrow we open
> with bar 12. When will you play?"

- **Why.** Skills settle overnight, and a cold try the next day is the honest test of what was
  learned ([sleep and spacing][sleep]). It gives each lesson a first minute with no decisions, and
  a reason to come back that isn't a streak: finding out whether it stuck. Saying when you'll next
  play is the cheapest proven habit trick there is ([if-then plans][ifthen]).
- **Screen.** Adds nothing. It replaces the opening question whenever there was a last lesson.
- **What exists.** The last lesson, the weak spots and the song plan are saved, and the opening
  line is already built from them. With the audit's fix A6 the last lesson survives a closed tab.
  Missing: saving the spot as notes and a tempo, not only as words, and the comparison with
  yesterday's numbers. About 2 days.
- **Riskiest part.** Opening with a failure. The line for "still late" matters more than the line
  for "it stuck", and it must never sound like a mark. It also needs yesterday's verdict to have
  been right.
- **One evening.** Three evenings, no code. Write down the hardest spot at the end of each session.
  Start the next one by playing it once, cold, to the click, before anything else. Did you look
  forward to finding out?

### 5. Drums, not a click

> "Same bar, with the drummer." A kick and a snare come in. The player's notes sit on the kick.
> "Hear the kick? You and it are one sound now. Your second note is ahead of it."

- **Why.** This is the answer to the bored player after three clean takes. Bass teachers describe
  the job as locking with the kick drum ([Yamaha][yamaha]), most new players say they want songs,
  not exercises ([Fender survey][fender]), and the best-liked bass course is play-along from the
  first lesson ([BassBuzz][bassbuzz]). Be honest about the evidence: **no controlled study was found
  that drums teach timing better than a click.** This is about wanting to play, not a proven gain.
- **Screen.** Adds nothing. Asked for by voice ("with drums").
- **What exists.** The click's scheduler and the take matcher don't care what the click sounds
  like. Missing: a drum sound (there is none in the app; a kick, snare and hat made in the browser
  is about 100 lines) and a pattern, either a plain one or the song's own drum part if the song
  file carries one, which was not checked. About 2 to 3 days.
- **Riskiest part.** A busy pattern hides the beat from a beginner, who then plays worse and is
  told so. It needs to start as kick and snare only.
- **One evening.** No code. Put a plain drum loop on at 70 bpm from any drum machine or video,
  play the current exercise over it for 15 minutes with the coach off. Then the same with the
  click. Which did you want to keep doing?

**Order.** 1 first: it changes what the coach does with a mistake, and nothing else here matters
more. Then 3, which is nearly free. 4 once lessons are saved after every take. 2 and 5 are the
larger builds and the ones only real playing can judge.

## The other fifteen, and why not

| Idea | Why not, or not yet |
| --- | --- |
| Tune up by voice at the start ("play your open E") | Worth doing, but it is a fix for audit finding C3, not a new idea. |
| Streaks, points, badges | A visible broken streak makes people play less, and rewards wear down wanting to play ([streaks][streaks], [rewards][rewards]). Adds to the screen. |
| "You against you": the same eight bars recorded each Sunday, first and latest played back | Good for coming back. Needs recordings kept and a place to find them. Try after 4. |
| The coach asks when you want feedback ("tell me when you want to know") | Asking for feedback helps ([study][selfcontrol]). Kept inside idea 3 rather than built alone. |
| Aim every exercise at four good takes in five | A fair target ([challenge point][challenge]; the [85% rule][eighty] was worked out for simpler tasks). Needs "clean" fixed first: audit top change 1. |
| Mix three spots in random order at the end of a lesson | Better two days later, worse on the day, and people believe the opposite ([study][random]). A beginner alone may just feel worse. After 1. |
| Learn it by ear: the coach plays, no tab on screen | The bold form of idea 2, and it removes something from the screen. Too hard on day one. Try as "hide the tab" once 2 exists. |
| Coaching note length and muting ("make it shorter") | It is what separates solid players ([Premier Guitar][length]), but the checks for note endings were set on three clips. Wait for recordings. |
| Free jam over drums, with one true remark at the end | Nothing to measure against, so the model would have to invent, which breaks the first rule. |
| The camera watches the plucking hand | Hand checks are off until proven on real video, and the live model's own docs say video can miss brief movements. |
| The coach claps or sings the rhythm | A speaking voice can't keep time. Playing the example already does this better. |
| Reminders between lessons | Needs notifications. "Come back" nudges after a break mostly fail ([streaks][streaks]). Idea 4's last question does the same job from inside the lesson. |
| A two-minute lesson: one spot, one take, done | Adults quit over time ([study][adults]). Good, but it is idea 4 with an early exit. Add as a spoken "that's all I have time for". |
| Performance day: on the goal date, the whole song once, no stopping, recorded | A good ending for a goal. Later: it needs the song plan to be trusted first. |
| A more colourful personality, or a choice of famous teachers | Tone isn't the problem. Sarcasm put learners off in [Duolingo's own trials][videocall]. The audit suggests fewer personalities, not more. |

## What other products show

- Apps that grade notes get their worst reviews for marking right playing wrong ([review roundup][yousician]).
  That is audit finding B2. Fix the listening before adding anything a player has to trust.
- No conversational coach for bass was found, and none for guitar with independent accuracy tests
  ([one example][soundgate]). Voice models alone do not follow pitch or timing
  ([users asking for it][voiceusers]; [LLaQo][llaqo] can't say where a mistake was). Measuring in
  the browser and letting the model talk is the right split, and uncommon.
- Replies slower than about four seconds feel bad, and a slow first reply reads as being judged
  ([study][latency]). The app's 10 seconds from words to first note is worth shortening before any
  new feature.

[duke]: https://www.structural-learning.com/research-briefings/practise-the-hard-bit
[guidance]: https://pmc.ncbi.nlm.nih.gov/articles/PMC1780106
[estimate]: https://scilit.com/publications/4e891ab9dd4b33e137d827f0994b5489
[selfcontrol]: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4237043/
[hewitt]: https://journals.sagepub.com/doi/10.2307/3345614
[green]: https://discovery-pp.ucl.ac.uk/id/eprint/1479500/1/RB19_Playing_by_Ear_in_the_Instrumental_Lesson_Green.pdf
[sleep]: https://pubmed.ncbi.nlm.nih.gov/12123620/
[ifthen]: https://www.socmot.uni-konstanz.de/publications/implementation-intentions-and-goal-achievement-meta-analysis-effects-and-processes
[random]: https://pubmed.ncbi.nlm.nih.gov/23508339/
[challenge]: https://en.wikipedia.org/wiki/Challenge_point_framework
[eighty]: https://pmc.ncbi.nlm.nih.gov/articles/PMC6831579
[fender]: https://prnewswire.com/news-releases/guitar-isnt-dead-research-shows-learning-to-play-helps-us-live-better-lives-300731477.html
[adults]: https://eprints.whiterose.ac.uk/id/eprint/101249/1/-BME-S0265051716000152a.pdf
[rewards]: https://pubmed.ncbi.nlm.nih.gov/10589297/
[streaks]: https://www.colorado.edu/business/faculty-research/2023/04/19/or-track-how-broken-streaks-affect-consumer-decisions
[yamaha]: https://hub.yamaha.com/guitars/bass/getting-your-bass-into-the-groove
[length]: https://www.premierguitar.com/articles/25543-the-space-between-a-bassists-guide-to-note-length
[bassbuzz]: https://www.bassbuzz.com/our-story
[videocall]: https://blog.duolingo.com/ai-and-video-call
[yousician]: https://unstar.app/blog/yousician-simply-piano-flowkey-fender-play-music-learning-apps-ranked-2026
[soundgate]: https://www.producthunt.com/products/soundgate-guitar-app
[voiceusers]: https://community.openai.com/t/live-chat-musical-comprehension-in-voice/1390427
[llaqo]: https://arxiv.org/abs/2409.08795
[latency]: https://arxiv.org/html/2507.22352v1

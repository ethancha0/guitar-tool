# The voice coach (`/coach`): read this first

You talk, it sets something to play, counts you in, measures the take and answers
out loud. Server half: `lib/coach/` (`live*`, `openaiVoice`, `access`, `pricing`)
and `app/api/coach/{live,review,voice,usage}`. The tip card in Play Along is a
different thing (`docs/coach.md`).

| Need | Read |
| --- | --- |
| How it works, every file, the rules and why | `docs/ai-coach.md` |
| Known holes and what was measured | `docs/ai-coach-audit.md` |
| Second audit: the lesson followed moment by moment, what to merge | `docs/ai-coach-audit-2.md` |
| Where it's going, the research, the build order | `docs/ai-coach-plan.md` |

Check the audit before auditing again or proposing an improvement. When you fix an
item, change its Status there in the same commit, and correct `ai-coach.md` if the
behaviour it describes changed.

## The path of one turn

```
mic  -> useVoice (browser speech) or liveVoice (GPT-Live) -> intents.ts -> useCoachSession
bass -> BassInput -> PluckDetector -> useCoachSession -> analyzeTake -> takeSummary
cam  -> handTracker (MediaPipe) -> posture -> analyzeTake, or stills for a question
useCoachSession -> /api/coach/live (Claude, streamed) -> mouth() -> click -> next take
```

`useCoachSession.ts` runs it all. Everything that can be pure is in its own tested file.

## Don't break these

- The browser measures, Claude talks. Never let a model invent a measurement.
- One or two short sentences, enforced in code (`capSentences`), not only in prompts.
- Speak at `text_end`, never at `done`. Never put a cache mark on this turn's data.
- Everything spoken goes through `mouth()`, and the count-in waits for its `flush()`.
- Every tool carries its words in `say`, first in its schema. Without it newer models go silent.
- Progress on a song is counted in `songPlan.ts` from measured takes. Claude reports it, never decides it.
- One thing at a time, and a simple screen: extras go under Options or More.
- Anything played for them (example, replay) ends in a count-in.
- Bass audio and video stay on the machine. Only numbers and up to 4 stills are sent.
- Never commit `public/local-models/` or any recording: the licence forbids sharing them.
- Live mode never starts by itself, and refuses when the month's cost can't be read.
- `PluckDetector` is shared with Play Along and drills: run `scripts/bass-bench`
  before and after touching it. `scripts/bass-clips` does the same for real recordings.
- Finger and thumb checks are off (`HAND_CHECKS`) until proven on real video. Don't turn them on to fix a test.

## Check your work

After changing a prompt, a tool or the model: `scripts/coach-replies/run.mjs` (real Claude,
about 5 to 20 cents; the command is at the top of the file).

After changing the matcher, a verdict or the tempo rules: `scripts/coach-lab` (made-up students,
free, 10 seconds), before and after.

`useCoachSession.test.ts` plays whole lessons through the real hook: `testing/lesson.ts` has the
pretend player. Add a case there when you change what happens between takes.

`npx vitest run features/coach lib/coach app/api/coach`. Tests use stand-ins for
Claude, OpenAI, the mic and the camera, so passing says nothing about how it feels
or how fast it is. Say so if you didn't try it with a real bass.

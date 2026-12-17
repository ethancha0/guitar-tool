# The coach

Turns one stretch of playing into a tip, and answers questions about it.

## How it flows

1. An **attempt** ends: the song finishes, Play Along stops you, or a loop pass
   wraps. Pausing by hand makes no attempt, so no tip.
2. `patterns.ts` looks for groups of notes that went worse than the rest.
3. `coach.ts` picks one focus, the buttons and a local tip. This works offline.
4. `report.ts` builds a numeric report. `/api/coach/tip` asks Claude to reword the
   local tip, and the card swaps the text in. Any failure keeps the local tip.
5. Questions go to `/api/coach/chat` with the same report.

## Rules

- **A tip is two short sentences:** what happened, then the one thing to do next.
  A complete beginner has to get it in a glance while holding a bass. No
  milliseconds, percentages or jargon. Practice steps sit behind "How do I
  practise this?". The owner asked for this explicitly; don't let tips grow back.
  - The local wording is in `coach.ts`, with a test that checks every case.
  - Claude's brief is in `lib/coach/prompts.ts`. `TIP_LIMITS` in `report.ts`
    rejects a long reply, and the local tip stays.
- **Claude only changes words.** The focus and buttons come from the local rules,
  so a reply can't change what a button does.
- **Claude can't hear.** Its API takes text and images, not audio (checked against
  Anthropic's docs, December 2026). Anything about the sound has to be measured in
  the app first. See [take-recording-plan.md](take-recording-plan.md), steps 3-5.
- **No audio leaves the device.** Only numbers go in the report.
- The report is checked again on the server, since a request body is untrusted. A
  new field needs its check in `isAttemptReport`.

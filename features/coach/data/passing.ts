/**
 * What they're working on and what it takes to pass, in one plain line and three dots. The rules
 * themselves are `isClean` and `songPlan.ts`; this only says them. A lesson that never says what
 * "good enough" is feels endless. Pure.
 */

import { CLEAN_RUN } from "./songPlan";

export interface Goal {
  /** "Verse 1", "Hard notes", "Fret 2 to 4". */
  what: string;
  how: string;
  /** Clean takes in a row, when that is what's being counted now. */
  dots: { done: number; of: number } | null;
}

export function goalNow(o: { what: string; looping: boolean; bpm: number; goalBpm: number | null; cleanRun: number }): Goal {
  if (o.looping) return { what: "Just the tricky notes", how: "Play them clean once, then back to the whole thing.", dots: null };
  // Rounding a percent of the tempo can land a beat short of the goal.
  if (o.goalBpm !== null && o.bpm < o.goalBpm - 1) return { what: o.what, how: `Every clean take gets faster. Speed ${o.bpm}, goal ${o.goalBpm}.`, dots: null };
  return { what: o.what, how: `Play it clean ${CLEAN_RUN} times in a row to pass.`, dots: { done: Math.min(CLEAN_RUN, o.cleanRun), of: CLEAN_RUN } };
}

/** Said once, when the lesson's first notes are set. */
export const goalSaid = (atGoalSpeed: boolean) => (atGoalSpeed ? "Play it clean three times in a row and you've passed." : "Every clean take gets a bit faster.");

/** How the last take did against that. */
export function takeResult(s: { clean: boolean; hits: number; expected: number }): string {
  return s.clean ? "Clean!" : `${s.hits} of ${s.expected} notes right and on time.`;
}

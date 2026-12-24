/** The fixed waits of a lesson, in one place: the session uses them and `scripts/coach-lab` adds them up. */

/**
 * Bars of click before the first note: two for notes they haven't played yet, one when they're
 * going round again. Never under three beats, or there's no beat to catch: a bar of 2/4 is doubled.
 */
export function countInBars(beatsPerBar: number, playedBefore: boolean): number {
  return playedBefore && beatsPerBar >= 3 ? 1 : 2;
}
/** After the last note should have ended, the take keeps listening this long. */
export const CLICK_TAIL_SEC = 0.35;
/** After the coach stops talking, before the click: time to put hands on the bass. */
export const READY_PAUSE_MS = 1500;

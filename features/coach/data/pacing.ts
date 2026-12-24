/** The fixed waits of a lesson, in one place: the session uses them and `scripts/coach-lab` adds them up. */

/** Bars of click before the first note. */
export const COUNT_IN_BARS = 2;
/** After the last note should have ended, the take keeps listening this long. */
export const CLICK_TAIL_SEC = 0.35;
/** After the coach stops talking, before the click: time to put hands on the bass. */
export const READY_PAUSE_MS = 1500;

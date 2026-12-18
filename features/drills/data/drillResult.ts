/**
 * What a drill's grades mean for that drill: the finger gap for the finger
 * check, and one line per graded check. Pure.
 */

import { CHECKS, type Check, type TakeAnalysis } from "@/features/player/data/playAlong/takeAnalysis";
import { DRILLS, type DrillScore } from "./drills";

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const MIN_PER_FINGER = 3;

/** Finger check: index minus middle finger loudness, dB. Null on other drills. */
export function fingerGapDb(score: DrillScore, a: TakeAnalysis): number | null {
  if (score.id !== "finger-check" || !a.soundReliable) return null;
  const finger = new Map(score.notes.map((n) => [n.id, n.finger]));
  const level = (f: "index" | "middle") =>
    a.notes.filter((n) => finger.get(n.id) === f && n.levelDb !== null).map((n) => n.levelDb!);
  const index = level("index");
  const middle = level("middle");
  if (index.length < MIN_PER_FINGER || middle.length < MIN_PER_FINGER) return null;
  return Math.round(10 * (median(index) - median(middle))) / 10;
}

export interface CheckLine {
  check: Check;
  /** Graded in this drill, or only measured. */
  focus: boolean;
  /** Share of graded notes that were green, 0..100; null when not measured. */
  goodPct: number | null;
}

/** Each check's share of good notes, the drill's own checks first. */
export function checkLines(score: DrillScore | null, a: TakeAnalysis): CheckLine[] {
  const focus = new Set<Check>(score ? DRILLS[score.id].graded : CHECKS);
  return [...CHECKS]
    .sort((x, y) => Number(focus.has(y)) - Number(focus.has(x)))
    .map((check) => {
      const s = a.checks[check];
      const n = s.green + s.yellow + s.red;
      return { check, focus: focus.has(check), goodPct: n ? Math.round((100 * s.green) / n) : null };
    });
}

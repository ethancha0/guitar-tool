/**
 * "Line up for me": how much earlier or later the whole bass should sit so its
 * notes fall where they are written. The timing between notes is left alone.
 * Pure.
 */

import { PluckDetector } from "@/features/player/data/playAlong/pluckDetector";

/** Fewer notes than this could agree by chance. */
export const MIN_NOTES = 8;
/** Looked for this far either way. */
const REACH_SEC = 0.25;
const STEP_SEC = 0.002;
/** A pluck this close to a note, once shifted, is that note. */
const NEAR_SEC = 0.045;
/** At least this share of the notes has to be found at the same shift. */
const MIN_SHARE = 0.5;

/** When each string was struck, seconds into the samples: the same ears that score Play Along. */
export function pluckTimes(samples: Float32Array, sampleRate: number): number[] {
  const out: number[] = [];
  const ear = new PluckDetector({ sampleRate, minFreq: 30, onOnset: (t) => out.push(t) });
  for (let i = 0; i + 128 <= samples.length; i += 128) ear.process(samples.subarray(i, i + 128), i / sampleRate);
  return out;
}

export type LineUp = { ok: true; laterMs: number; notes: number } | { ok: false; reason: "few" | "unclear" };

/** How much later the bass should be moved; negative for earlier. Both lists in order. */
export function lineUp(plucks: readonly number[], notes: readonly number[]): LineUp {
  // Chords are one pluck.
  const due = notes.filter((t, i) => i === 0 || t - notes[i - 1] > 0.02);
  if (due.length < MIN_NOTES || plucks.length < MIN_NOTES) return { ok: false, reason: "few" };

  const nearest = (t: number): number => {
    let lo = 0;
    let hi = plucks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (plucks[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    const after = plucks[lo] ?? Infinity;
    const before = plucks[lo - 1] ?? -Infinity;
    return after - t < t - before ? after : before;
  };
  /** Bass that comes `shift` late, after its notes. */
  const score = (shift: number) =>
    due.reduce((s, t) => s + Math.max(0, 1 - Math.abs(nearest(t + shift) - t - shift) / NEAR_SEC), 0);
  let best = 0;
  let top = score(0);
  for (let k = 1; k * STEP_SEC <= REACH_SEC; k++) {
    for (const shift of [k * STEP_SEC, -k * STEP_SEC]) {
      const s = score(shift);
      // Nearly as good and nearer to where it is: leave it there.
      if (s > top * 1.02) {
        top = s;
        best = shift;
      }
    }
  }
  const late = due
    .map((t) => nearest(t + best) - t)
    .filter((d) => Math.abs(d - best) <= NEAR_SEC)
    .sort((a, b) => a - b);
  if (late.length < MIN_NOTES) return { ok: false, reason: "few" };
  if (late.length < due.length * MIN_SHARE) return { ok: false, reason: "unclear" };
  const mid = late.length >> 1;
  const middle = late.length % 2 ? late[mid] : (late[mid - 1] + late[mid]) / 2;
  return { ok: true, laterMs: -Math.round(middle * 1000) || 0, notes: late.length };
}

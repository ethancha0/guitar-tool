/** The plan of a practice loop: which speed each pass has, and its count-in. Pure. */

import type { SongGrid } from "./songGrid";

export interface PracticePlan {
  /** Bars played each side of the join. */
  bars: number;
  startPercent: number;
  /** 0 stays at the start speed. */
  stepPercent: number;
  targetPercent: number;
  /** Passes at a speed before the next one. */
  passesPerStep: number;
  countIn: boolean;
}

export const DEFAULT_PRACTICE: PracticePlan = {
  bars: 2,
  startPercent: 60,
  stepPercent: 5,
  targetPercent: 100,
  passesPerStep: 2,
  countIn: true,
};

/** Speed of pass `n`, from 0. It stays at the target once it is there. */
export function passPercent(plan: PracticePlan, n: number): number {
  const steps = Math.floor(n / Math.max(1, plan.passesPerStep));
  const percent = plan.startPercent + steps * Math.max(0, plan.stepPercent);
  // A target under the start speed means there is nothing to speed up to.
  return Math.min(percent, Math.max(plan.startPercent, plan.targetPercent));
}

export interface CountInClick {
  /** Seconds before the pass starts. */
  leadSec: number;
  accent: boolean;
}

/** One bar of clicks in the time of the bar that follows, at the speed it will be played. */
export function passCountIn(grid: SongGrid, songBar: number, rate: number): CountInClick[] {
  const bar = grid.bars[songBar];
  if (!bar) return [];
  const beat = (bar.audioEnd - bar.audioStart) / bar.beats / rate;
  return Array.from({ length: bar.beats }, (_, i) => ({ leadSec: (bar.beats - i) * beat, accent: i === 0 }));
}

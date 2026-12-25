/**
 * Finds the cleanest place near a bar line to switch from one part to the next, by looking at
 * the recording on both sides. Pure.
 *
 * Good places are quiet, or right before a hit that covers the switch. Bad ones chop a sound
 * that just started, let through the first notes of what the song would have played next, or
 * lose the next part's first beat.
 */

import type { Pcm } from "./cutMix";
import { NUDGE_LIMIT_MS, TIMING_LIMIT_MS } from "./cutTypes";

const HOP_SEC = 0.005;
const EARLIEST_SEC = 0.35;
const LATEST_SEC = 0.06;
/** Which way the downbeats lie is only looked for this near the bar line. */
const HIT_SEC = 0.07;
/** Smaller timing errors than this aren't heard, or aren't sure. */
const TIMING_MIN_MS = 8;

export interface Nudge {
  nudgeMs: number;
  timingMs: number;
}

/**
 * `out` is where the first part's bar line is in the recording: the end of its last bar. `into`
 * is where the next part's first bar starts. `beatSec` keeps the search within a beat.
 */
export function findCleanJoin(
  pcm: Pcm,
  out: number,
  into: number,
  beatSec: number,
): Nudge {
  const reach = Math.min(EARLIEST_SEC, beatSec * 0.75);
  const a = listen(pcm, out);
  const b = listen(pcm, into);

  // Put the next part's first hit where the song's own next one would have been.
  const hitA = a.hit();
  const hitB = b.hit();
  let timingMs = hitA !== null && hitB !== null ? Math.round((hitA - hitB) * 1000) : 0;
  if (Math.abs(timingMs) < TIMING_MIN_MS || Math.abs(timingMs) > TIMING_LIMIT_MS) timingMs = 0;
  const shift = timingMs / 1000;

  let best = { at: 0, cost: Infinity };
  const steps = (from: number, to: number) =>
    Array.from({ length: Math.max(0, Math.round((to - from) / HOP_SEC)) }, (_, i) => from + i * HOP_SEC);
  for (const at of steps(-reach, LATEST_SEC + HOP_SEC / 2)) {
    // Sound that is there at the switch gets cut off, on both sides.
    let cost = a.level(at) + b.level(at - shift);
    // A hit in the first part right before the switch is chopped.
    for (const t of steps(at - 0.06, at)) cost += 1.5 * a.onset(t);
    // Hits after the switch cover it.
    cost -= 0.5 * Math.min(1, steps(at, at + 0.025).reduce((s, t) => s + b.onset(t - shift), 0));
    // The next part's downbeat is lost, or the first part's next one is let through.
    if (hitB !== null && hitB + shift < at) cost += 2;
    if (hitA !== null && hitA < at) cost += 1.5;
    if (at > 0) {
      for (const t of steps(0, at)) cost += 1.5 * a.onset(t) + 2 * b.onset(t - shift);
    } else {
      // Starting early lets in the end of what came before the next part, and loses ours.
      for (const t of steps(at, -0.03)) cost += 1.2 * b.onset(t - shift) + 0.6 * a.onset(t);
    }
    cost += (0.6 * Math.abs(at)) / reach;
    if (cost < best.cost - 1e-9) best = { at, cost };
  }
  const nudgeMs = Math.round((best.at * 1000) / 5) * 5;
  return { nudgeMs: Math.max(-NUDGE_LIMIT_MS, Math.min(NUDGE_LIMIT_MS, nudgeMs)) || 0, timingMs };
}

/** Level and onsets around a moment, both 0 to about 1 against what is loudest near it. */
function listen({ channels, sampleRate }: Pcm, center: number) {
  const SPAN = 0.5;
  const n = Math.round((2 * SPAN) / HOP_SEC);
  const hop = HOP_SEC * sampleRate;
  const start = (center - SPAN) * sampleRate;
  const sound = (k: number) => channels.reduce((s, x) => s + (x[k] ?? 0), 0);
  const level = new Float32Array(n);
  /** What changes fast: hits show up here, held bass notes don't. */
  const edge = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let diff = 0;
    const from = Math.round(start + i * hop);
    const to = Math.round(start + (i + 1) * hop);
    let last = sound(from - 1);
    for (let k = from; k < to; k++) {
      const x = sound(k);
      const d = x - last;
      last = x;
      sum += x * x;
      diff += d * d;
    }
    level[i] = Math.sqrt(sum / (to - from));
    edge[i] = Math.sqrt(diff / (to - from));
  }
  const onset = Float32Array.from(edge, (e, i) => Math.max(0, e - Math.max(edge[i - 1] ?? e, edge[i - 2] ?? e)));
  const loudest = Math.max(1e-6, ...level);
  const sharpest = Math.max(1e-6, ...onset);
  const typical = [...onset].sort((x, y) => x - y)[Math.floor(n * 0.75)];
  // Anything small next to the biggest hit isn't one.
  const clear = Math.max(sharpest * 0.15, typical * 4);
  const at = (t: number) => Math.max(0, Math.min(n - 1, Math.floor((t + SPAN) / HOP_SEC + 1e-6)));
  return {
    level: (t: number) => level[at(t)] / loudest,
    onset: (t: number) => (onset[at(t)] >= clear ? onset[at(t)] / sharpest : 0),
    /** When the hit on the bar line really is, if there is a clear one. */
    hit: (): number | null => {
      let best = -1;
      for (let i = at(-HIT_SEC); i <= at(HIT_SEC); i++) if (best < 0 || onset[i] > onset[best]) best = i;
      if (best < 0 || onset[best] < Math.max(clear, sharpest * 0.4)) return null;
      return best * HOP_SEC - SPAN;
    },
  };
}

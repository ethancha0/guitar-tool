/**
 * One long sound isn't many notes. A growl, a buzz or a shaky hum held into the input
 * wobbles, and the note detector hears each wobble as a new pluck: held near the
 * tab's note, one of them always landed on the beat. Pure.
 *
 * A pluck jumps out of what was there: on a real bass the level falls after the last one
 * and rises 10 to 25 dB with the next. Wobbles in a held sound move it by 1 to 3 dB.
 */

import { MATCH_WINDOW_MS, type PlayedNote } from "./match";
import { attackDbAt, median } from "./soundDescriptors";
import type { ExpectedNote } from "./exercise";

export interface NoteLevel {
  /** Loudest just after the onset, dB. */
  at: number;
  /** Loudest just before it, dB. */
  before: number;
}

/** Audio needed either side of an onset, seconds. */
export const LEVEL_BEFORE_SEC = 0.035;
export const LEVEL_AFTER_SEC = 0.1;

export function noteLevel(samples: Float32Array, sr: number, startSec: number): NoteLevel {
  let peak = 0;
  for (let i = Math.max(0, Math.round((startSec - LEVEL_BEFORE_SEC) * sr)); i < Math.min(samples.length, (startSec - 0.004) * sr); i++) peak = Math.max(peak, Math.abs(samples[i]));
  return { at: attackDbAt(samples, sr, startSec), before: 20 * Math.log10(Math.max(peak, 1e-6)) };
}

/** Judged over this many plucks in a row, so one odd note never counts as held. */
const RUN = 7;
/** Under this the plucks in a run aren't plucks: fall after the last plus rise into the next, dB. */
const JUMP_DB = 5;
/** Fast notes on one string barely fall either. But then there are as many as written, not this many times more. */
const CROWD = 1.5;

/** The plucks that are only a held sound wobbling, by id. */
export function heldSounds(played: readonly PlayedNote[], levels: ReadonlyMap<number, NoteLevel>, expected: readonly ExpectedNote[]): Set<number> {
  const plucks = played.filter((n) => n.kind === "pluck" && levels.has(n.id));
  const jumps = plucks.map((n, i) => {
    const { at, before } = levels.get(n.id)!;
    return at - before + (i ? Math.max(0, levels.get(plucks[i - 1].id)!.at - before) : 0);
  });
  const held = new Set<number>();
  plucks.forEach((n, i) => {
    const from = Math.max(0, Math.min(i - (RUN >> 1), plucks.length - RUN));
    const run = plucks.slice(from, from + RUN);
    if (run.length < RUN || median(jumps.slice(from, from + RUN)) >= JUMP_DB) return;
    const written = expected.filter((e) => e.timeMs >= run[0].timeMs - MATCH_WINDOW_MS && e.timeMs <= run[RUN - 1].timeMs + MATCH_WINDOW_MS).length;
    if (RUN >= written * CROWD) held.add(n.id);
  });
  return held;
}

/** A wobble has no note of its own, so it can't be a right one. */
export function withoutHeld<T extends PlayedNote>(played: readonly T[], held: ReadonlySet<number>): T[] {
  return played.map((n) => (held.has(n.id) ? { ...n, midi: null } : n));
}

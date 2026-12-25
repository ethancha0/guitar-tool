/**
 * Splits a song into the passages Claude is asked for one at a time.
 *
 * A whole song in one request came back a bar too long, and one bad bar would
 * mean asking for all of it again. About 16 bars at a time is enough to write
 * phrases, and lets the browser show progress and keep what is done.
 */

import type { BassPart } from "./bars";

export interface Section {
  /** 0-based first bar. */
  from: number;
  /** 0-based bar after the last. */
  to: number;
  /** Index of an earlier section with exactly the same bars, which is reused. */
  same: number | null;
}

const IDEAL = 16;
/** Four versions of more bars than this might not be written in the time a request has. */
const MOST = 20;
const FEWEST = 8;
/** What it is worth not to write a bar again, against the costs in `sectionCost`. */
const REPEATED_BAR = 0.5;
/** This many bars without the bass are left out, not arranged. */
const LONG_REST = 4;

/** What it costs to make one section of `length` bars that starts at `from`. */
function sectionCost(from: number, length: number, named: Set<number>, start: number): number {
  let cost = (length - IDEAL) ** 2 / IDEAL;
  if (length < FEWEST) cost += 6;
  if (from !== start && !named.has(from)) cost += 3;
  for (let i = from + 1; i < from + length; i++) if (named.has(i)) cost += 0.5;
  return cost;
}

/** The cheapest way to cut bars `start` to `end`: at section names, else every 4 bars. */
function cut(
  start: number,
  end: number,
  named: Set<number>,
  repeats: (from: number, to: number) => boolean,
): [number, number][] {
  const cost = [0];
  const cameFrom = [0];
  for (let to = start + 1; to <= end; to++) {
    cost[to - start] = Infinity;
    for (let from = Math.max(start, to - MOST); from < to; from++) {
      let own = sectionCost(from, to - from, named, start);
      if (to !== end && !named.has(to) && (to - from) % 4) own += 4;
      if (repeats(from, to)) own -= (to - from) * REPEATED_BAR;
      if (cost[from - start] + own < cost[to - start]) {
        cost[to - start] = cost[from - start] + own;
        cameFrom[to - start] = from;
      }
    }
  }
  const cuts: [number, number][] = [];
  for (let to = end; to > start; to = cameFrom[to - start]) cuts.unshift([cameFrom[to - start], to]);
  return cuts;
}

export function planSections(part: BassPart): Section[] {
  const named = new Set(part.sections.flatMap((name, i) => (name ? [i] : [])));
  const total = part.bars.length;
  const ranges: [number, number][] = [];
  let start: number | null = null;
  let lastPlayed = -1;
  for (let i = 0; i < total; i++) {
    // A note held over from the bar before still counts as playing.
    if (!part.bars[i].length) continue;
    if (start === null) start = i;
    else if (i - lastPlayed - 1 >= LONG_REST) {
      ranges.push([start, lastPlayed + 1]);
      start = i;
    }
    lastPlayed = i;
  }
  if (start !== null) ranges.push([start, lastPlayed + 1]);

  const bars = part.bars.map((bar, i) => JSON.stringify([bar, part.grids[i], part.bpm[i]]));
  const keyOf = (from: number, to: number) => bars.slice(from, to).join();

  // A chorus that comes back bar for bar is cut out whole each time: it is then
  // written once, and stays the same for the player.
  const marks = [...new Set([...named, ...ranges.flat()])];
  const times = new Map<string, number>();
  for (const from of marks) {
    for (const to of marks) {
      if (to - from < FEWEST || to - from > MOST) continue;
      const key = keyOf(from, to);
      times.set(key, (times.get(key) ?? 0) + 1);
    }
  }
  const repeats = (from: number, to: number) =>
    marks.includes(from) && marks.includes(to) && (times.get(keyOf(from, to)) ?? 0) > 1;

  const seen = new Map<string, number>();
  return ranges
    .flatMap(([from, to]) => cut(from, to, named, repeats))
    .map(([from, to], index) => {
      const key = keyOf(from, to);
      const same = seen.get(key) ?? null;
      if (same === null) seen.set(key, index);
      return { from, to, same };
    });
}

/** The part of a song one section covers. */
export function slicePart(part: BassPart, { from, to }: Pick<Section, "from" | "to">): BassPart {
  return {
    tuning: part.tuning,
    bars: part.bars.slice(from, to),
    grids: part.grids.slice(from, to),
    bpm: part.bpm.slice(from, to),
    sections: part.sections.slice(from, to),
  };
}

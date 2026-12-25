/**
 * Bars made by rule, without Claude.
 *
 * `ruleEasy` is a whole Easy version: the note that sounds on each beat, moved
 * into the first five frets. It is what the app offers when there is no Claude
 * key, and what stands in for a bar Claude got wrong twice.
 */

import {
  barStarts,
  placeNotes,
  type Bar,
  type BarNote,
  type BassPart,
  type Level,
  type PlacedNote,
} from "./bars";
import { MAX_FRET, barFits, barLimits, checkVersion } from "./rules";

const EPS = 1e-6;

/** One plucked note of the easy part, on the song's timeline in quarter notes. */
interface Pick {
  bar: number;
  slot: number;
  start: number;
  end: number;
  source: PlacedNote;
  pitch: number;
}

/** The note a beginner should play in one window of the original. */
function noteFor(notes: PlacedNote[], from: number, to: number): PlacedNote | null {
  let sounding: PlacedNote | null = null;
  let next: PlacedNote | null = null;
  for (const note of notes) {
    if (note.start <= from + EPS) {
      if (note.end > from + EPS) sounding = note;
    } else if (note.start < to - EPS) {
      next = note;
      break;
    } else break;
  }
  // A note pushed ahead of the beat and held over it is played on that beat.
  if (next && next.end > to + EPS) next = null;
  // A note from before that stops right after the beat gives way to the new one.
  const goesOn = sounding && (sounding.start >= from - EPS || sounding.end >= (from + to) / 2 - EPS);
  return goesOn ? sounding : (next ?? sounding);
}

function pickNotes(part: BassPart): Pick[] {
  const notes = placeNotes(part.bars, part.grids);
  const starts = barStarts(part.grids);
  const picks: Pick[] = [];
  let first = 0;
  part.grids.forEach((grid, bar) => {
    if (!grid.slots) return;
    const { step } = barLimits("easy", grid, part.bpm[bar]);
    for (let slot = 0; slot < grid.slots; slot += step) {
      const from = starts[bar] + slot / grid.perQuarter;
      const to = Math.min(starts[bar + 1], from + step / grid.perQuarter);
      // Notes that ended before this beat never matter again.
      while (first < notes.length && notes[first].end <= from + EPS) first++;
      const source = noteFor(notes.slice(first, first + 64), from, to);
      if (!source) continue;
      const last = picks[picks.length - 1];
      // The original holds this note, so the easy part does too.
      if (last && last.source === source && Math.abs(last.end - from) < EPS) last.end = to;
      else {
        const pitch = part.tuning[source.string - 1] + source.fret;
        picks.push({ bar, slot, start: from, end: to, source, pitch });
      }
    }
  });
  return picks;
}

/**
 * Strings and frets for the picks: near the original's pitch, with the hand and
 * the string changing as little as possible (cheapest path over all of them).
 */
function placeOnNeck(picks: Pick[], tuning: number[], maxFret: number): { string: number; fret: number }[] {
  const choices = picks.map(({ pitch }) =>
    tuning.flatMap((open, i) => {
      const lowest = (((pitch - open) % 12) + 12) % 12;
      return lowest <= maxFret ? [{ string: i + 1, fret: lowest, off: Math.abs(open + lowest - pitch) / 12 }] : [];
    }),
  );
  let costs: number[] = [];
  const from: number[][] = [];
  choices.forEach((options, n) => {
    const before = choices[n - 1];
    const cameFrom: number[] = [];
    costs = options.map((o) => {
      const own = o.off * 3 + o.fret * 0.1;
      if (!before) return own;
      let best = Infinity;
      let bestAt = 0;
      before.forEach((b, k) => {
        const move = costs[k] + Math.abs(b.string - o.string) + (b.fret && o.fret ? Math.abs(b.fret - o.fret) * 0.3 : 0);
        if (move < best) {
          best = move;
          bestAt = k;
        }
      });
      cameFrom.push(bestAt);
      return best + own;
    });
    from.push(cameFrom);
  });
  const path: { string: number; fret: number }[] = [];
  let at = costs.indexOf(Math.min(...costs));
  for (let n = choices.length - 1; n >= 0; n--) {
    path.unshift(choices[n][at]);
    at = from[n][at] ?? 0;
  }
  return path;
}

export function ruleEasy(part: BassPart): Bar[] {
  const picks = pickNotes(part);
  const places = placeOnNeck(picks, part.tuning, MAX_FRET.easy);
  const bars: Bar[] = part.bars.map(() => []);
  picks.forEach((pick, i) => {
    const length = Math.max(1, Math.round((pick.end - pick.start) * part.grids[pick.bar].perQuarter));
    bars[pick.bar].push([pick.slot, places[i].string, places[i].fret, length]);
  });
  return bars;
}

/** The bar to use where a version has none that passes the checks. */
function safeBar(level: Level, part: BassPart, easy: Bar[], i: number): Bar {
  const own = level === "hard" || level === "solo" || (level === "medium" && barFits(level, part, i));
  return (own ? part.bars[i] : easy[i]).map((note) => [...note] as BarNote);
}

/**
 * Makes a version that keeps every rule: a bar that is missing or breaks one is
 * replaced by a safe one. Returns the 0-based bars that were replaced.
 */
export function settleVersion(
  level: Level,
  draft: (Bar | null)[],
  part: BassPart,
  easy: Bar[],
): { bars: Bar[]; replaced: number[] } {
  const replaced = new Set<number>();
  const bars = draft.map((bar, i) => {
    if (bar) return bar;
    replaced.add(i);
    return safeBar(level, part, easy, i);
  });
  // Replacing one bar can leave a jump into or out of its neighbour, so look again.
  for (let round = 0; round < bars.length; round++) {
    const wrong = checkVersion(level, bars, part).map(({ bar }) =>
      // Where the safe bar is the later one, the bar before it has to give way.
      replaced.has(bar) ? bar - 1 : bar,
    );
    const next = [...new Set(wrong)].filter((bar) => bar >= 0 && !replaced.has(bar));
    if (!next.length) break;
    for (const bar of next) {
      replaced.add(bar);
      bars[bar] = safeBar(level, part, easy, bar);
    }
  }
  return { bars, replaced: [...replaced].sort((a, b) => a - b) };
}

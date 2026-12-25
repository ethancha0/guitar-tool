/**
 * What each version may contain, and the checks that say whether a bar keeps
 * to it. Claude is told the same limits in words; this is what makes them hold.
 *
 * Limits follow the length of the bar and the tempo, so they mean the same in
 * 3/4 as in 4/4 and at 100 as at 200 BPM.
 */

import {
  LEVELS,
  isEighth,
  isWritable,
  oneAtATime,
  placeNotes,
  quartersIn,
  type Bar,
  type BassPart,
  type Grid,
  type Level,
  type PlacedNote,
} from "./bars";

/** Notes a second at which each level tops out. */
const EASY_PER_SEC = 3.4;
const MEDIUM_PER_SEC = 6.7;
const HARD_PER_SEC = 10;

/** Faster than this many notes a second only comes in short groups. */
export const FAST_PER_SEC = 9;
const FAST_GROUP = 4;

/** Frets a second the hand can travel once it has to leave its four-fret window. */
export const HAND_FRETS_PER_SEC = 25;
const HAND_WINDOW = 3;

export const MAX_FRET: Record<Level, number> = { easy: 5, medium: 9, hard: 14, solo: 20 };

export interface BarLimits {
  /** Most notes that may start in the bar. */
  notes: number;
  maxFret: number;
  /** Slots a note may start on. */
  startsOn: (slot: number) => boolean;
  /** For easy: slots between the places a note may start. */
  step: number;
}

export function barLimits(level: Level, grid: Grid, bpm: number): BarLimits {
  const quarters = quartersIn(grid);
  const seconds = (quarters * 60) / bpm;
  const maxFret = MAX_FRET[level];
  if (level === "easy") {
    const beatSec = ((grid.beat / grid.perQuarter) * 60) / bpm;
    // Past about 200 BPM a note on every beat is no longer a beginner's part.
    const step = beatSec * EASY_PER_SEC < 1 ? grid.beat * 2 : grid.beat;
    return { notes: Math.ceil(grid.slots / step), maxFret, step, startsOn: (s) => s % step === 0 };
  }
  if (level === "medium") {
    return {
      notes: Math.max(1, Math.min(Math.ceil(quarters * 2), Math.floor(seconds * MEDIUM_PER_SEC))),
      maxFret,
      step: 1,
      startsOn: (s) => isEighth(s, grid),
    };
  }
  return {
    notes: Math.max(1, Math.min(Math.ceil(quarters * 3.5), Math.floor(seconds * HARD_PER_SEC))),
    maxFret,
    step: 1,
    startsOn: (s) => isWritable(s, grid),
  };
}

export interface Problem {
  /** 0-based bar within the part that was checked. */
  bar: number;
  /** Said to Claude as is when the bar is asked for again. */
  text: string;
}

/** Seconds between two notes of a part. */
function secondsBetween(a: PlacedNote, b: PlacedNote, bpm: number[]): number {
  return ((b.start - a.start) * 60) / Math.max(bpm[a.bar], bpm[b.bar]);
}

/** The longest group of very fast notes a version may have: what the original asks for, or 4. */
export function longestFastGroup(part: BassPart): number {
  const notes = placeNotes(part.bars, part.grids);
  let longest = FAST_GROUP;
  let group = 1;
  for (let i = 1; i < notes.length; i++) {
    group = secondsBetween(notes[i - 1], notes[i], part.bpm) < 1 / FAST_PER_SEC ? group + 1 : 1;
    longest = Math.max(longest, group);
  }
  return longest;
}

/**
 * Everything wrong with one version of a part. `part.bars` is the original,
 * which hard may match where it is busier, higher or faster than the limits.
 */
export function checkVersion(level: Level, bars: Bar[], part: BassPart): Problem[] {
  const problems: Problem[] = [];
  const strings = part.tuning.length;
  const original = placeNotes(part.bars, part.grids);
  const topFret = Math.max(0, ...original.map((n) => n.fret));

  bars.forEach((bar, i) => {
    const grid = part.grids[i];
    const limits = barLimits(level, grid, part.bpm[i]);
    const own = level === "hard" ? part.bars[i].length : 0;
    const most = Math.max(limits.notes, own);
    const maxFret = level === "hard" ? Math.max(limits.maxFret, topFret) : limits.maxFret;
    if (bar.length > most) {
      problems.push({ bar: i, text: `${bar.length} notes, and at most ${most} are allowed` });
    }
    for (const [slot, string, fret, length] of bar) {
      if (slot < 0 || slot >= grid.slots) {
        problems.push({ bar: i, text: `a note starts on slot ${slot}, outside the bar` });
      } else if (!limits.startsOn(slot)) {
        problems.push({ bar: i, text: `a note starts on slot ${slot}, which this version does not use` });
      }
      if (string < 1 || string > strings) problems.push({ bar: i, text: `there is no string ${string}` });
      if (fret < 0 || fret > maxFret) problems.push({ bar: i, text: `fret ${fret} is above ${maxFret}` });
      if (length < 1) problems.push({ bar: i, text: `the note on slot ${slot} has no length` });
    }
  });
  // What follows compares notes with each other, so bars that are already wrong
  // are left out of it.
  const wrong = new Set(problems.map((p) => p.bar));
  const notes = placeNotes(bars, part.grids);
  // A move the original makes is one people play, so hard may keep it.
  const at = (n: PlacedNote) => `${n.bar}:${n.slot}:${n.string}:${n.fret}`;
  const kept = new Set(level === "hard" ? original.map(at) : []);
  let hand: PlacedNote | null = null;
  for (const note of notes) {
    if (wrong.has(note.bar)) {
      hand = null;
      continue;
    }
    // An open string needs no hand, and gives it time to move.
    if (note.fret === 0) continue;
    if (hand) {
      const reach = Math.max(0, Math.abs(note.fret - hand.fret) - HAND_WINDOW);
      const seconds = secondsBetween(hand, note, part.bpm);
      const own = kept.has(at(hand)) && kept.has(at(note));
      if (reach / seconds > HAND_FRETS_PER_SEC && !own) {
        problems.push({
          bar: note.bar,
          text: `fret ${hand.fret} to fret ${note.fret} at slot ${note.slot} is too far to move in that time`,
        });
      }
    }
    hand = note;
  }

  const allowed = longestFastGroup(part);
  let group = 1;
  for (let i = 1; i < notes.length; i++) {
    const fast =
      !wrong.has(notes[i].bar) &&
      !wrong.has(notes[i - 1].bar) &&
      secondsBetween(notes[i - 1], notes[i], part.bpm) < 1 / FAST_PER_SEC;
    group = fast ? group + 1 : 1;
    if (group === allowed + 1) {
      problems.push({
        bar: notes[i].bar,
        text: `more than ${allowed} very fast notes in a row, ending at slot ${notes[i].slot}`,
      });
    }
  }
  return problems;
}

/** Whether one bar of the original already keeps to a level's limits. */
export function barFits(level: Level, part: BassPart, i: number): boolean {
  const limits = barLimits(level, part.grids[i], part.bpm[i]);
  const bar = part.bars[i];
  return bar.length <= limits.notes && bar.every(([s, , fret]) => limits.startsOn(s) && fret <= limits.maxFret);
}

/** How many of the bars with notes must fit a level for the tab to count as it. */
const LEVEL_SHARE = 0.9;

/** How hard the tab already is: the easiest level most of its bars fit. */
export function rateOriginal(part: BassPart): "easy" | "medium" | "hard" {
  const played = part.bars.map((bar) => bar.length > 0);
  const total = played.filter(Boolean).length;
  for (const level of ["easy", "medium"] as const) {
    const fits = played.filter((yes, i) => yes && barFits(level, part, i)).length;
    if (total && fits / total >= LEVEL_SHARE) return level;
  }
  return "hard";
}

/** The versions worth making: all but the level the tab is already at. */
export function levelsFor(part: BassPart): Level[] {
  const own = rateOriginal(part);
  // "Hard" means harder than the original, whatever the original is.
  return LEVELS.filter((level) => level === "hard" || level !== own);
}

/** Puts a version's notes in order and one at a time, before it is checked. */
export const tidyVersion = (bars: Bar[], part: BassPart): Bar[] => oneAtATime(bars, part.grids);

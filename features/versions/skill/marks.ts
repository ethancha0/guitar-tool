/**
 * How a note is played, as a fifth value behind its length: hammer-ons, slides,
 * dead, slapped and popped notes. What the Versions button makes is plain notes;
 * the skill reads these marks from the tab and may write them.
 */

import type * as alphaTab from "@coderline/alphatab";
import { barStarts, type Bar, type Grid } from "@/features/versions/data/bars";
import type { Problem } from "@/features/versions/data/rules";

type Track = alphaTab.model.Track;
type Note = alphaTab.model.Note;

export type MarkedNote = [start: number, string: number, fret: number, length: number, marks?: string];
export type MarkedBar = MarkedNote[];

export const MARKS_TEXT = `MARKS
A fifth value says how a note is played, like [4, 2, 7, 2, "h"]. Leave it out for a plain note.
- h: hammer-on or pull-off from the note right before it, on the same string at another fret
- s: slide from the note right before it, on the same string at another fret
- x: dead note
- t: slapped with the thumb, p: popped. "tx" is a slapped dead note.`;

const LETTERS = "tphsx";
/** alphaTab's ticks in a quarter note. */
const QUARTER = 960;
/** `SlideOutType`: into the next note, plucking it again (1) or not (2). */
const SHIFT = 1;
const LEGATO = 2;

export const isMarked = (x: unknown): x is MarkedBar =>
  Array.isArray(x) &&
  x.every(
    (n) =>
      Array.isArray(n) &&
      (n.length === 4 || (n.length === 5 && typeof n[4] === "string" && [...n[4]].every((c) => LETTERS.includes(c)))) &&
      n.slice(0, 4).every(Number.isInteger),
  );

export const has = (note: MarkedNote, letter: string): boolean => note[4]?.includes(letter) ?? false;

/** A note with its marks in a fixed order, each once, and none at all on a plain note. */
const mark = ([slot, string, fret, length]: MarkedNote, marks = ""): MarkedNote => {
  const tidy = [...LETTERS].filter((letter) => marks.includes(letter)).join("");
  return tidy ? [slot, string, fret, length, tidy] : [slot, string, fret, length];
};

/** The notes alone, as the app's own functions take them. */
export const plain = (bar: MarkedBar): Bar => bar.map(([slot, string, fret, length]) => [slot, string, fret, length]);

/** The notes as those functions return them, with the marks they had before. */
export const remark = (bar: Bar, before: MarkedBar): MarkedBar =>
  bar.map((note) => mark(note, before.find(([slot, string]) => slot === note[0] && string === note[1])?.[4]));

const barsOf = (track: Track) => track.staves.find((s) => !s.isPercussion && s.tuning.length > 0)!.bars;

/** The bars of a part with their marks, and with the dead notes that `readBass` leaves out. */
export function readMarks(track: Track, bars: Bar[], grids: Grid[]): MarkedBar[] {
  const written = barsOf(track);
  return bars.map((bar, i) => {
    const { slots, perQuarter } = grids[i];
    if (!slots) return bar;
    const slotOf = (ticks: number) => Math.round((ticks * perQuarter) / QUARTER);
    const marks = new Map<string, string>();
    const dead = new Map<number, MarkedNote>();
    for (const beat of written[i].voices.flatMap((v) => v.beats)) {
      if ((beat.graceType as number) !== 0) continue;
      const start = slotOf(beat.playbackStart);
      for (const note of beat.notes) {
        if (note.isTieDestination || !note.isStringed || start >= slots) continue;
        const slide = note.slideOrigin?.slideOutType as number | undefined;
        const letters = [
          note.hammerPullOrigin ? "h" : "",
          slide === SHIFT || slide === LEGATO ? "s" : "",
          note.isDead ? "x" : "",
          beat.slap ? "t" : "",
          beat.pop ? "p" : "",
        ].join("");
        if (!note.isDead) marks.set(`${start} ${note.string}`, letters);
        else if (!dead.has(start)) {
          dead.set(start, mark([start, note.string, Math.max(0, note.fret), Math.max(1, slotOf(beat.playbackDuration))], letters));
        }
      }
    }
    const taken = new Set(bar.map(([start]) => start));
    const all = [
      ...bar.map((note) => mark(note, marks.get(`${note[0]} ${note[1]}`))),
      ...[...dead.values()].filter(([start]) => !taken.has(start)),
    ].sort((a, b) => a[0] - b[0]);
    all.forEach((note, n) => {
      if (all[n + 1]) note[3] = Math.min(note[3], all[n + 1][0] - note[0]);
    });
    return all;
  });
}

/** Puts the marks of a version on the notes that were written for it. */
export function writeMarks(track: Track, bars: MarkedBar[], grids: Grid[]): void {
  /** The note before, or its last piece when it is tied. */
  let before: Note | null = null;
  barsOf(track).forEach((bar, i) => {
    for (const beat of bar.voices[0].beats) {
      const note = beat.notes[0];
      if (!note) continue;
      if (note.isTieDestination) {
        // A dead note doesn't ring on.
        if (before?.isDead) {
          before.tieDestination = null;
          beat.removeNote(note);
        } else before = note;
        continue;
      }
      const slot = Math.round((beat.playbackStart * grids[i].perQuarter) / QUARTER);
      const own = bars[i].find(([start]) => start === slot);
      if (own && before && has(own, "h")) {
        before.isHammerPullOrigin = true;
        before.hammerPullDestination = note;
        note.hammerPullOrigin = before;
      }
      if (own && before && has(own, "s")) {
        before.slideOutType = LEGATO as alphaTab.model.SlideOutType;
        before.slideTarget = note;
        note.slideOrigin = before;
      }
      if (own) {
        note.isDead = has(own, "x");
        beat.slap = has(own, "t");
        beat.pop = has(own, "p");
      }
      before = note;
    }
  });
}

/** Hammer-ons and slides that have no note to come from. */
export function checkMarks(bars: MarkedBar[], grids: Grid[]): Problem[] {
  const starts = barStarts(grids);
  const problems: Problem[] = [];
  let before: { note: MarkedNote; end: number } | null = null;
  bars.forEach((bar, i) => {
    for (const note of bar) {
      const [slot, string, fret, length] = note;
      const at = starts[i] + slot / grids[i].perQuarter;
      const from = before?.note;
      const linked = has(note, "h") || has(note, "s");
      const fits = from && from[1] === string && from[2] !== fret && before!.end > at - 1e-6 && !has(from, "x") && !has(note, "x");
      if (linked && !fits) {
        problems.push({
          bar: i,
          text: `the "${note[4]}" on slot ${slot} needs a note right before it, on the same string at another fret`,
        });
      }
      before = { note, end: at + length / grids[i].perQuarter };
    }
  });
  return problems;
}

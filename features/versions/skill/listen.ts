/**
 * What Claude can't hear: the chords of the other parts, a version as note
 * names on the beat, and notes that are likely wrong. Pure.
 */

import { barStarts, noteName, pitchOf, placeNotes, type Bar, type BassPart } from "@/features/versions/data/bars";
import { has, type MarkedBar, type MarkedNote } from "./marks";
import type { Draft, Tab } from "./tool";

/** For every bar how long each of the twelve notes sounds in the other parts, in halves where its beats are even. */
function otherNotes({ score, others }: Tab): Map<number, number>[][] {
  const staves = others.flatMap((t) => t.staves.filter((s) => !s.isPercussion));
  return score.masterBars.map((master, i) => {
    const count = master.timeSignatureNumerator % 2 ? 1 : 2;
    const length = master.calculateDuration() / count;
    const times = Array.from({ length: count }, () => new Map<number, number>());
    for (const beat of staves.flatMap((s) => s.bars[i]?.voices.flatMap((v) => v.beats) ?? [])) {
      const names = new Set(beat.notes.filter((n) => !n.isDead).map((n) => n.realValue % 12));
      times.forEach((time, h) => {
        const from = Math.max(beat.playbackStart, h * length);
        const to = Math.min(beat.playbackStart + beat.playbackDuration, (h + 1) * length);
        if (to > from) for (const name of names) time.set(name, (time.get(name) ?? 0) + to - from);
      });
    }
    return times;
  });
}

/**
 * The notes that sound longest in the other parts, for each bar: a plain bass
 * line doesn't say whether a chord is major or minor. Chords often change in
 * the middle of a bar, so both halves are named where they differ.
 */
export function harmony(tab: Tab): string[] {
  return otherNotes(tab).map((halves) => {
    const chords = halves.map((time) => {
      const longest = [...time].sort((a, b) => b[1] - a[1]);
      return longest.filter(([, t], n) => n < 4 && t >= longest[0][1] / 4).map(([name]) => noteName(name)).join(" ");
    });
    return [...new Set(chords.filter(Boolean))].join(", then ");
  });
}

/** Each bar as note names on its slots, beat by beat: "-" while a note rings on, "." for silence. */
export function noteLines({ tuning, grids }: BassPart, bars: MarkedBar[]): string[] {
  const starts = barStarts(grids);
  const cells = grids.map((grid) => Array<string>(grid.slots).fill("."));
  bars.forEach((bar, i) =>
    bar.forEach(([slot, string, fret, length, marks = ""]) => {
      const end = starts[i] + (slot + length) / grids[i].perQuarter;
      for (let k = i; k < bars.length && starts[k] < end - 1e-6; k++) {
        const to = Math.min(grids[k].slots, Math.round((end - starts[k]) * grids[k].perQuarter));
        cells[k].fill("-", k === i ? slot : 0, to);
      }
      const midi = pitchOf(tuning, string, fret);
      const name = tuning[string - 1] === undefined ? "?" : `${noteName(midi)}${Math.floor(midi / 12) - 1}`;
      cells[i][slot] = (marks.includes("x") ? "" : name) + marks;
    }),
  );
  return cells.map((slots, i) => {
    const beats = slots.flatMap((_, s) => (s % grids[i].beat ? [] : [slots.slice(s, s + grids[i].beat).join(" ")]));
    return beats.join(" | ");
  });
}

/** Notes that sound in each bar, a note held over the bar line included, as pitch classes. */
function sounding(part: BassPart, bars: Bar[]): Set<number>[] {
  const starts = barStarts(part.grids);
  const sets = bars.map(() => new Set<number>());
  for (const { bar, end, string, fret } of placeNotes(bars, part.grids)) {
    for (let i = bar; i < bars.length && (i === bar || starts[i] < end - 1e-6); i++) {
      sets[i].add(pitchOf(part.tuning, string, fret) % 12);
    }
  }
  return sets;
}

/** The notes played in each bar, by the bass and the other parts. */
const playedIn = (tab: Tab, bass = sounding(tab.part, tab.part.bars)): number[][] =>
  otherNotes(tab).map((halves, i) => [...new Set([...bass[i], ...halves.flatMap((half) => [...half.keys()])])]);

/** The twelve major scales, each also that of the minor key three frets below. */
const SCALES = Array.from({ length: 12 }, (_, key) => [0, 2, 4, 5, 7, 9, 11].map((step) => (key + step) % 12));

/** The scales that hold most of the notes in these bars; more than one where that leaves it open. */
function scalesOf(bars: number[][], among = SCALES): number[][] {
  const count = Array<number>(12).fill(0);
  for (const name of bars.flat()) count[name]++;
  const held = among.map((scale) => scale.reduce((sum, name) => sum + count[name], 0));
  return among.filter((_, i) => held[i] === Math.max(...held));
}

/** The key as far as the notes tell: "G major / E minor". */
export const keyOf = (tab: Tab): string =>
  scalesOf(playedIn(tab)).map(([key]) => `${noteName(key)} major / ${noteName(key + 9)} minor`).join(", or ");

/** How many bars before and after a bar tell its key. */
const NEAR = 4;

/**
 * The notes that fit each bar: what the original parts play in it and right
 * beside it, and the scale of the bars around it. A bass with power chords
 * leaves several scales open, and then the rest of the song decides.
 */
function fitting(tab: Tab, bass: Set<number>[]): Set<number>[] {
  const played = playedIn(tab, bass);
  return played.map((_, i) => {
    const near = scalesOf(played.slice(Math.max(0, i - NEAR), i + NEAR + 1));
    return new Set([...played.slice(Math.max(0, i - 1), i + 2), ...scalesOf(played, near)].flat());
  });
}

/** Bars that keep the rules but have a note that is likely wrong, one line for each. */
export function offNotes(tab: Tab, drafts: Draft[]): string[] {
  const { part } = tab;
  const own = sounding(part, part.bars);
  const fits = fitting(tab, own);
  const pitch = ([, string, fret]: MarkedNote) => pitchOf(part.tuning, string, fret);
  return drafts.flatMap(({ level, bars }) =>
    bars.flatMap((bar, i) => {
      const { beat } = part.grids[i];
      const notes = (bar ?? []).filter((note) => !has(note, "x") && note[1] >= 1 && note[1] <= part.tuning.length);
      const at = `${level} bar ${i + 1}`;
      if (notes.length && level !== "solo" && own[i].size && !own[i].has(pitch(notes[0]) % 12)) {
        return [`${at} starts on ${noteName(pitch(notes[0]))}, the original has ${[...own[i]].map(noteName).join(" ")}`];
      }
      // A short note between the beats may pass through anything.
      const odd = notes.find((note) => (note[3] >= beat || note[0] % (2 * beat) === 0) && !fits[i].has(pitch(note) % 12));
      return odd ? [`${at} has ${noteName(pitch(odd))} on slot ${odd[0]}, which is not in the key or in the parts around it`] : [];
    }),
  );
}

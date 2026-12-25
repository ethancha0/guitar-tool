/**
 * How the versions feature writes a bass part down: bars of notes on a grid of
 * slots. The same form is sent to Claude, comes back, gets checked, is stored,
 * and is turned into a part the player can show.
 *
 * Everything here is plain data, shared by the browser and the server.
 */

export const LEVELS = ["easy", "medium", "hard", "solo"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_NAMES: Record<Level, string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
  solo: "Solo",
};

/**
 * One note: the slot it starts on, its string (1 = lowest), its fret, and its
 * length in slots. A length may run past the end of the bar: the note is then
 * held into the next one.
 */
export type BarNote = [start: number, string: number, fret: number, length: number];
export type Bar = BarNote[];

/**
 * The slots of one bar. Sixteenths fit most bars; a bar written in triplets
 * needs three to a quarter note, sixteenth triplets six, and a bar that mixes
 * triplets with sixteenths twelve.
 */
export interface Grid {
  /** Slots in the bar. 0 = the bar's length fits no grid (an odd pickup): it is left as written. */
  slots: number;
  /** Slots in one beat as it is counted: a quarter note, or a dotted one in 6/8. */
  beat: number;
  /** Slots in a quarter note. */
  perQuarter: number;
}

/** In the order they are tried: the first that fits a bar is used. */
export const PER_QUARTER = [4, 3, 6, 12] as const;

/** A bass part as bars, with what is needed to judge and arrange it. */
export interface BassPart {
  /** The open strings as MIDI pitches, lowest string first. */
  tuning: number[];
  bars: Bar[];
  grids: Grid[];
  /** Quarter notes a minute in each bar, the fastest where it changes inside one. */
  bpm: number[];
  /** The name of the section that starts at a bar, where the file has one. */
  sections: (string | null)[];
}

/** All versions of one song, as stored. */
export interface SongVersions {
  v: 1;
  /** Epoch ms; the newest copy wins when the device and the account differ. */
  madeAt: number;
  /** The part in the file they were made from. */
  track: number;
  /** Fingerprint of that part. Versions that no longer fit the tab are not shown. */
  part: string;
  levels: Partial<Record<Level, Bar[]>>;
  /** 1-based bars where Claude's bar broke a rule twice and a safe one stands in. */
  replaced: Partial<Record<Level, number[]>>;
  /** What all requests for this song have cost, or null when Claude was never asked. */
  usd: number | null;
}

/** A note on the song's timeline, in quarter notes from the first bar. */
export interface PlacedNote {
  /** 0-based bar the note starts in. */
  bar: number;
  slot: number;
  start: number;
  end: number;
  string: number;
  fret: number;
}

/** Quarter notes in a bar. */
export const quartersIn = (grid: Grid): number => (grid.slots ? grid.slots / grid.perQuarter : 0);

/** Where each bar starts, in quarter notes; one more entry than bars, for the end. */
export function barStarts(grids: Grid[]): number[] {
  const starts = [0];
  for (const grid of grids) starts.push(starts[starts.length - 1] + quartersIn(grid));
  return starts;
}

export function placeNotes(bars: Bar[], grids: Grid[]): PlacedNote[] {
  const starts = barStarts(grids);
  return bars.flatMap((bar, i) =>
    bar.map(([slot, string, fret, length]) => {
      const start = starts[i] + slot / grids[i].perQuarter;
      return { bar: i, slot, start, end: start + length / grids[i].perQuarter, string, fret };
    }),
  );
}

/**
 * Notes in order, one at a time: sorted, doubles dropped, and every note cut
 * short where the next one starts, across the bar line too.
 */
export function oneAtATime(bars: Bar[], grids: Grid[]): Bar[] {
  const sorted = bars.map((bar) => {
    const seen = new Set<number>();
    return [...bar]
      .sort((a, b) => a[0] - b[0])
      .filter(([slot]) => (seen.has(slot) ? false : (seen.add(slot), true)))
      .map((note) => [...note] as BarNote);
  });
  const starts = barStarts(grids);
  let next: number | null = null;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const per = grids[i].perQuarter;
    for (let k = sorted[i].length - 1; k >= 0; k--) {
      const note = sorted[i][k];
      const start = starts[i] + note[0] / per;
      const room = (next ?? starts[starts.length - 1]) - start;
      note[3] = Math.max(1, Math.min(note[3], Math.floor(room * per + 1e-6)));
      next = start;
    }
  }
  return sorted;
}

/** Twelfths of a quarter note a slot sits after the quarter it belongs to. */
export const twelfthOf = (slot: number, grid: Grid): number =>
  (slot % grid.perQuarter) * (12 / grid.perQuarter);

/** Eighth notes and eighth triplets. */
export function isEighth(slot: number, grid: Grid): boolean {
  const t = twelfthOf(slot, grid);
  return t % 6 === 0 || t % 4 === 0;
}

/** A place in the beat that can be written as a sixteenth or a triplet. */
export function isWritable(slot: number, grid: Grid): boolean {
  const t = twelfthOf(slot, grid);
  return t % 3 === 0 || t % 2 === 0;
}

/** The pitch of a note, given the open strings lowest first. */
export const pitchOf = (tuning: number[], string: number, fret: number): number =>
  tuning[string - 1] + fret;

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (midi: number): string => NAMES[((midi % 12) + 12) % 12];

/** A short fingerprint of a part, to tell whether stored versions still fit it. */
export function partKey(part: Pick<BassPart, "tuning" | "bars" | "grids">): string {
  const text = JSON.stringify([
    part.tuning,
    part.bars,
    part.grids.map((g) => [g.slots, g.beat, g.perQuarter]),
  ]);
  // FNV-1a. Not for security: it only has to change when the tab does.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

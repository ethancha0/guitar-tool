/**
 * The counting line under the tab: "1 & 2 & 3 & 4 &", with the counts where a
 * note is plucked picked out, so a beginner can see which click a note lands
 * on, which "and" between clicks, and where to wait.
 *
 * The numbers are the metronome's clicks (`buildClickGrid` uses `meterOf` too),
 * so what you read is what you hear.
 *
 * Pure: ticks in, labels and x positions out. `CountingOverlay.tsx` reads the
 * ticks and positions from alphaTab.
 */

/** alphaTab's MIDI ticks per quarter note. */
export const QUARTER_TICKS = 960;

export interface Meter {
  /** Clicks in a bar. */
  beats: number;
  /** Ticks per click. */
  beatTicks: number;
  /** Counts per click: 2 ("1 &") or 3 in compound time ("1 & a"). */
  sub: 2 | 3;
  /** 6/8, 9/8, 12/8: felt in dotted quarters, each split in three. */
  compound: boolean;
}

/**
 * How a time signature is counted. The click is the bottom number (a quarter
 * in 4/4, a half in 2/2), except in 6/8, 9/8 and 12/8, where it is every third
 * 8th: musicians feel 6/8 as two beats, not six.
 */
export function meterOf(numerator: number, denominator: number): Meter {
  const unit = (QUARTER_TICKS * 4) / (denominator > 0 ? denominator : 4);
  const n = numerator > 0 ? numerator : 4;
  if (denominator === 8 && n >= 6 && n % 3 === 0) {
    return { beats: n / 3, beatTicks: unit * 3, sub: 3, compound: true };
  }
  return { beats: n, beatTicks: unit, sub: 2, compound: false };
}

export interface CountSlot {
  tick: number;
  label: string;
  /** On a click: the beat number. */
  main: boolean;
  /** A note is plucked here. */
  played: boolean;
}

/** Ticks a pluck may sit off a count and still be on it. */
const TOLERANCE_TICKS = 10;

/** The word for a pluck between the counts: 16ths and triplets. */
function extraLabel(meter: Meter, fraction: number): string {
  const near = (f: number) => Math.abs(fraction - f) < 0.02;
  if (!meter.compound) {
    if (near(1 / 4)) return "e";
    if (near(3 / 4)) return "a";
    if (near(1 / 3)) return "trip";
    if (near(2 / 3)) return "let";
  }
  return "·";
}

/**
 * Every count in a bar: the beat numbers and their "ands" always, and a
 * 16th ("e", "a") or triplet ("trip", "let") only where a note starts on it.
 * `plucks` are the ticks from the bar's start where a note is plucked; tied
 * notes and rests are not plucks. `barTicks` trims a short pickup bar.
 */
export function countSlots(meter: Meter, plucks: readonly number[], barTicks?: number): CountSlot[] {
  const end = barTicks ?? meter.beats * meter.beatTicks;
  const isPlucked = (tick: number) => plucks.some((p) => Math.abs(p - tick) <= TOLERANCE_TICKS);
  const slots: CountSlot[] = [];
  for (let b = 0; b < meter.beats; b++) {
    for (let s = 0; s < meter.sub; s++) {
      const tick = b * meter.beatTicks + (s * meter.beatTicks) / meter.sub;
      if (tick >= end - TOLERANCE_TICKS && tick > 0) continue;
      const label = s === 0 ? String(b + 1) : s === 1 ? "&" : "a";
      slots.push({ tick, label, main: s === 0, played: isPlucked(tick) });
    }
  }
  for (const p of plucks) {
    if (p < 0 || p >= end) continue;
    if (slots.some((s) => Math.abs(s.tick - p) <= TOLERANCE_TICKS)) continue;
    const beat = Math.floor(p / meter.beatTicks);
    const fraction = (p - beat * meter.beatTicks) / meter.beatTicks;
    slots.push({ tick: p, label: extraLabel(meter, fraction), main: false, played: true });
  }
  // A beat split in three has no "and": "1 trip & let" would read wrong.
  const tripletBeats = new Set(
    slots.filter((s) => s.label === "trip" || s.label === "let").map((s) => Math.floor(s.tick / meter.beatTicks)),
  );
  return slots
    .filter((s) => !(s.label === "&" && !s.played && tripletBeats.has(Math.floor(s.tick / meter.beatTicks))))
    .sort((a, b) => a.tick - b.tick);
}

export interface Anchor {
  tick: number;
  x: number;
}

/**
 * An x for each tick, read off known points: where alphaTab drew each beat,
 * and the bar's right edge at its last tick. Between two points the position
 * is interpolated; alphaTab spaces notes by length, so this is exact on the
 * notes and close between them.
 */
export function placeTicks(ticks: readonly number[], anchors: readonly Anchor[]): number[] {
  const pts = [...anchors].sort((a, b) => a.tick - b.tick);
  const dedup: Anchor[] = [];
  for (const p of pts) {
    if (dedup.length && Math.abs(dedup[dedup.length - 1].tick - p.tick) <= TOLERANCE_TICKS) continue;
    dedup.push(p);
  }
  if (!dedup.length) return ticks.map(() => 0);
  return ticks.map((t) => {
    if (dedup.length === 1 || t <= dedup[0].tick) return dedup[0].x;
    for (let i = 0; i < dedup.length - 1; i++) {
      const a = dedup[i];
      const b = dedup[i + 1];
      if (t <= b.tick) return a.x + ((t - a.tick) / (b.tick - a.tick)) * (b.x - a.x);
    }
    return dedup[dedup.length - 1].x;
  });
}

/**
 * Where the "and" falls for alphaTab's `TripletFeel` on 8ths: swing (2/3),
 * dotted (3/4) or Scottish (1/4). Other feels change 16ths only.
 */
export function andAtFromTripletFeel(feel: number | undefined): number | undefined {
  switch (feel) {
    case 2: // Triplet8th
      return 2 / 3;
    case 4: // Dotted8th
      return 3 / 4;
    case 6: // Scottish8th
      return 1 / 4;
    default:
      return undefined;
  }
}

/**
 * Which counts to draw when some sit too close to read. Counts you pluck and
 * beat numbers stay; a faint "&" or "a" goes when it is nearer than `minGap`
 * to a neighbour. alphaTab gives rests little room, so this is where it bites.
 * Returns the indices to keep, in order.
 */
export function thinCrowded(slots: readonly CountSlot[], xs: readonly number[], minGap: number): number[] {
  const keep = slots.map(() => true);
  const optional = (i: number) => !slots[i].played && !slots[i].main;
  const neighbour = (i: number, step: -1 | 1) => {
    for (let j = i + step; j >= 0 && j < slots.length; j += step) if (keep[j]) return j;
    return -1;
  };
  for (let i = 0; i < slots.length; i++) {
    if (!optional(i)) continue;
    const prev = neighbour(i, -1);
    const next = neighbour(i, 1);
    if ((prev >= 0 && xs[i] - xs[prev] < minGap) || (next >= 0 && xs[next] - xs[i] < minGap)) keep[i] = false;
  }
  return keep.flatMap((k, i) => (k ? [i] : []));
}

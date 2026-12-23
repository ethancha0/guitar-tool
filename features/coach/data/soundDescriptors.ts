/**
 * "Why does this sound like that?", answered from numbers. Claude can't hear,
 * so each note of a take is measured here and compared with the player's own
 * clean notes, recorded at setup. Pure: samples in, numbers out.
 *
 * Heuristics, good enough to name the likely problem, not perfect (see
 * docs/ai-coach.md). Every threshold lives in `SOUND` so it can be tuned
 * against real takes; a trained classifier can replace this after v1.
 *
 *  - buzz: the pitch gives most of it away (`fretBuzz.ts`); here, extra high, noisy
 *    energy in the first 200 ms that clean notes lack, which only catches heavy buzz
 *  - dead: the note collapses within ~150 ms of the pluck. Not "short": a note
 *    stopped early on purpose holds its level until it is stopped
 *  - ringing: an older note still sounding; measured in `lingering.ts`
 *  - weak: plucked far softer than the rest of the take
 *  - clank (slap): a hard bright click with little pitch under it
 *
 * Better to miss a problem than to name one that isn't there: anything that
 * can't be measured is null, and null never flags.
 */

import { yinPitch } from "@/features/player/data/playAlong/pluckDetector";

export const SOUND = {
  hpHz: 1800,
  /** Window for buzz, after the onset, seconds. */
  buzzFrom: 0.02,
  buzzTo: 0.2,
  /** Buzz: high-frequency share this many times the reference... */
  buzzFactor: 3,
  /** ...and at least this share of the energy. */
  buzzMin: 0.006,
  attackWindow: 0.06,
  envHop: 0.01,
  /** Sustain ends when the level is this far below its peak. */
  sustainDropDb: 20,
  maxSustain: 2,
  /** Dead: this much more collapse than a clean note, dB... */
  deadDb: 7,
  /** ...and at least this much in all, 90-160 ms after the pluck against its first 50 ms. */
  deadMinDb: 14,
  /** Weak: attack this far under the take's typical note. */
  weakDb: 9,
  /** Slap: share of energy above `hpHz` in the first 25 ms. */
  slapBrightness: 0.12,
  /** Clank: slap-bright with pitch clarity under this... */
  clankClarity: 0.55,
  /** ...or with the note's body this far under the click. */
  clankBodyDb: -18,
  /** A clank is a click: clean sampled slaps, bridge pickup included, stay under 0.09. */
  clankBrightness: 0.12,
  /** With no clear pitch, a body this far under the click is enough. */
  clankUnpitchedDb: -12,
} as const;

export interface NoteSoundInput {
  id: number;
  /** Onset, seconds from the first sample. */
  startSec: number;
  /** Where the next note starts, seconds, or null for the last. */
  nextSec: number | null;
  /** Expected (or heard) pitch, MIDI. */
  midi: number | null;
  string: number | null;
}

export interface NoteSoundStats {
  id: number;
  attackDb: number;
  hfRatio: number;
  brightness: number;
  sustainSec: number;
  /** The next note started before this one decayed. */
  cutByNext: boolean;
  clarity: number | null;
  /** The note's body (40-200 ms) against its attack peak, dB: very low = all click, no note. */
  bodyDb: number;
  /** How far the level falls from the first 50 ms to 90-160 ms, dB; null when cut off before that. */
  collapseDb: number | null;
}

export type SoundFlag = "buzz" | "dead" | "ringing" | "weak" | "clank";

export interface StringReference {
  attackDb: number;
  hfRatio: number;
  sustainSec: number;
  /** Missing in references saved before it was measured. */
  collapseDb?: number;
  /** How many clean notes it is the median of. */
  count: number;
}

/** Per string, from the clean notes played at setup. Keys are string numbers. */
export type SoundReference = Record<number, StringReference>;

const toDb = (x: number) => (x > 1e-7 ? 20 * Math.log10(x) : -140);

/** One-pole high-pass, so cymbal-like fret noise stands apart from the note. */
export function highPass(x: Float32Array, sr: number, hz: number): Float32Array {
  const rc = 1 / (2 * Math.PI * hz);
  const a = rc / (rc + 1 / sr);
  const y = new Float32Array(x.length);
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < x.length; i++) {
    prevY = a * (prevY + x[i] - prevX);
    prevX = x[i];
    y[i] = prevY;
  }
  // Two passes for a steeper slope.
  let px = 0;
  let py = 0;
  for (let i = 0; i < y.length; i++) {
    const v = y[i];
    py = a * (py + v - px);
    px = v;
    y[i] = py;
  }
  return y;
}

function energy(x: Float32Array, from: number, to: number): number {
  let e = 0;
  for (let i = Math.max(0, from); i < Math.min(x.length, to); i++) e += x[i] * x[i];
  return e;
}

/** Every 4th sample after a crude low-pass: enough for bass pitch, 16x cheaper YIN. */
function decimate(x: Float32Array, from: number, to: number, factor: number): Float32Array {
  const a = Math.max(0, from);
  const b = Math.min(x.length, to);
  const out = new Float32Array(Math.max(0, Math.floor((b - a) / factor)));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += x[a + i * factor + k];
    out[i] = s / factor;
  }
  return out;
}

/** Pitch clarity (YIN, 1 = a clean period) over a stretch, or null when too short. */
export function pitchAt(
  x: Float32Array,
  sr: number,
  fromSec: number,
  toSec: number,
  minHz = 30,
): { freq: number; clarity: number } | null {
  const factor = Math.max(1, Math.round(sr / 12000));
  const seg = decimate(x, Math.round(fromSec * sr), Math.round(toSec * sr), factor);
  return yinPitch(seg, sr / factor, minHz, 450, 0.35);
}

/** How loud a note starts, dB: its peak just after the onset. */
export function attackDbAt(samples: Float32Array, sr: number, startSec: number): number {
  const s0 = Math.round(startSec * sr);
  let peak = 0;
  for (let i = Math.max(0, s0); i < Math.min(samples.length, s0 + SOUND.attackWindow * sr); i++) peak = Math.max(peak, Math.abs(samples[i]));
  return toDb(peak);
}

export function measureNote(samples: Float32Array, sr: number, note: NoteSoundInput, hp?: Float32Array): NoteSoundStats {
  const high = hp ?? highPass(samples, sr, SOUND.hpHz);
  const s0 = Math.round(note.startSec * sr);
  const endSec = Math.min(note.nextSec ?? Infinity, note.startSec + SOUND.maxSustain, samples.length / sr);
  const s1 = Math.round(endSec * sr);

  const attackDb = attackDbAt(samples, sr, note.startSec);

  const b0 = s0 + Math.round(SOUND.buzzFrom * sr);
  const b1 = Math.min(s1, s0 + Math.round(SOUND.buzzTo * sr));
  const total = energy(samples, b0, b1);
  const hfRatio = total > 1e-12 ? energy(high, b0, b1) / total : 0;
  const a1 = Math.min(s1, s0 + Math.round(0.025 * sr));
  const totA = energy(samples, s0, a1);
  const brightness = totA > 1e-12 ? energy(high, s0, a1) / totA : 0;

  // Sustain: 10 ms RMS envelope, until it falls far below its peak.
  const hop = Math.round(SOUND.envHop * sr);
  let envPeak = -Infinity;
  let sustainSec = endSec - note.startSec;
  let decayed = false;
  for (let i = s0; i + hop <= s1; i += hop) {
    const db = toDb(Math.sqrt(energy(samples, i, i + hop) / hop));
    if (db > envPeak) envPeak = db;
    if (i > s0 + 3 * hop && db < envPeak - SOUND.sustainDropDb) {
      sustainSec = (i - s0) / sr;
      decayed = true;
      break;
    }
  }

  const clarityPitch = pitchAt(samples, sr, note.startSec + 0.04, Math.min(endSec, note.startSec + 0.2));
  const c0 = s0 + Math.round(0.04 * sr);
  const c1 = Math.min(s1, s0 + Math.round(0.2 * sr));
  const bodyRms = c1 > c0 ? Math.sqrt(energy(samples, c0, c1) / (c1 - c0)) : 0;

  // Collapse: RMS over at least a couple of low periods each side.
  const rmsDb = (from: number, to: number) => {
    const i0 = s0 + Math.round(from * sr);
    const i1 = s0 + Math.round(to * sr);
    return toDb(Math.sqrt(energy(samples, i0, i1) / Math.max(1, i1 - i0)));
  };
  let early = -140;
  for (let t = 0; t <= 0.03; t += 0.01) early = Math.max(early, rmsDb(t, t + 0.025));
  const collapseDb = endSec - note.startSec >= 0.17 ? Math.round((early - rmsDb(0.09, 0.16)) * 10) / 10 : null;

  return {
    id: note.id,
    attackDb: Math.round(attackDb * 10) / 10,
    hfRatio: Math.round(hfRatio * 1000) / 1000,
    brightness: Math.round(brightness * 1000) / 1000,
    sustainSec: Math.round(sustainSec * 100) / 100,
    cutByNext: !decayed && note.nextSec !== null && note.nextSec < note.startSec + SOUND.maxSustain,
    clarity: clarityPitch ? Math.round(clarityPitch.clarity * 100) / 100 : null,
    bodyDb: Math.round((toDb(bodyRms) - attackDb) * 10) / 10,
    collapseDb,
  };
}

export function measureNotes(samples: Float32Array, sr: number, notes: readonly NoteSoundInput[]): NoteSoundStats[] {
  const high = highPass(samples, sr, SOUND.hpHz);
  return notes.map((n) => measureNote(samples, sr, n, high));
}

/** What this take's own notes sound like, for judging each against the rest. */
export interface TakeTypical {
  attackDb: number;
  collapseDb: number | null;
}

export function typicalOf(stats: readonly NoteSoundStats[]): TakeTypical | null {
  if (stats.length < 4) return null;
  const falls = stats.map((s) => s.collapseDb).filter((x): x is number => x !== null);
  return { attackDb: median(stats.map((s) => s.attackDb)), collapseDb: falls.length >= 4 ? median(falls) : null };
}

/**
 * The flags for one note. Buzz comes from its pitch (`opts.buzz`) or, with the player's
 * clean notes for that string, from its tone;
 * loudness is judged against the take, since the gain may have changed since
 * setup; a dead note is judged against whichever clean example there is.
 */
export function soundFlags(
  stats: NoteSoundStats,
  ref: StringReference | undefined,
  opts: { slap?: boolean; noAttack?: boolean; unnamed?: boolean; buzz?: boolean; typical?: TakeTypical | null } = {},
): SoundFlag[] {
  const flags: SoundFlag[] = [];
  if (opts.slap) {
    const thin = stats.bodyDb < SOUND.clankBodyDb || ((stats.clarity ?? 0) < SOUND.clankClarity && stats.bodyDb < SOUND.clankUnpitchedDb);
    if (thin && stats.brightness >= SOUND.clankBrightness) flags.push("clank");
  } else if (opts.buzz || (ref && stats.hfRatio >= SOUND.buzzMin && stats.hfRatio >= ref.hfRatio * SOUND.buzzFactor)) {
    flags.push("buzz");
  }
  const cleanFall = ref?.collapseDb ?? opts.typical?.collapseDb ?? null;
  if (!opts.slap && !opts.noAttack && cleanFall !== null && stats.collapseDb !== null) {
    if (stats.collapseDb >= SOUND.deadMinDb && stats.collapseDb >= cleanFall + SOUND.deadDb) flags.push("dead");
  }
  if (!opts.noAttack && !opts.unnamed && opts.typical && stats.attackDb < opts.typical.attackDb - SOUND.weakDb) flags.push("weak");
  return flags;
}

/** A sound problem is only worth a word when it happens on at least this many notes, and this share. */
const PATTERN_NOTES = 3;
const PATTERN_SHARE = 0.25;

export function isSoundPattern(count: number | undefined, notes: number): boolean {
  return (count ?? 0) >= PATTERN_NOTES && (count ?? 0) >= notes * PATTERN_SHARE;
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A string's reference from the clean notes played on it at setup. */
export function buildReference(stats: readonly NoteSoundStats[]): StringReference | null {
  if (!stats.length) return null;
  return {
    attackDb: Math.round(median(stats.map((s) => s.attackDb)) * 10) / 10,
    hfRatio: Math.round(median(stats.map((s) => s.hfRatio)) * 1000) / 1000,
    sustainSec: Math.round(median(stats.map((s) => s.sustainSec)) * 100) / 100,
    collapseDb: Math.round(median(stats.map((s) => s.collapseDb ?? 0)) * 10) / 10,
    count: stats.length,
  };
}

/** Any string with no reference borrows the nearest one that has one. */
export function referenceFor(ref: SoundReference, string: number | null): StringReference | undefined {
  if (string !== null && ref[string]) return ref[string];
  const keys = Object.keys(ref).map(Number);
  if (!keys.length) return undefined;
  const near = keys.sort((a, b) => Math.abs(a - (string ?? 2)) - Math.abs(b - (string ?? 2)))[0];
  return ref[near];
}

/** Spread of attack levels across notes, dB: how uneven the plucking is. */
export function attackSpreadDb(stats: readonly NoteSoundStats[]): number | null {
  if (stats.length < 3) return null;
  const xs = stats.map((s) => s.attackDb);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.round(Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length) * 10) / 10;
}

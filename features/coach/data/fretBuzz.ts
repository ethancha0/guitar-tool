/**
 * Fret buzz, heard from the pitch. A string that isn't held down well rattles on the
 * next fret: for the first moment it sounds one fret too high, then it drops to the
 * fret being held and stays there while it's still ringing. A clean note keeps one
 * pitch until it is let go. Measured on real clean and buzzing takes, see
 * docs/ai-coach.md, "Buzz from the pitch".
 *
 * It needs no clean notes to compare with. It can't hear buzz that only rattles
 * without moving the pitch, or on notes shorter than about 0.3 s.
 */

import { openMidi } from "./exercise";
import type { PlayedNote } from "./match";
import { pitchAt } from "./soundDescriptors";

export const BUZZ = {
  /** The first pitch is read here, seconds after the pluck. */
  from: 0.03,
  to: 0.11,
  window: 0.08,
  hop: 0.03,
  maxSec: 0.7,
  /** The drop, semitones: about one fret. On loud plucks it can stay up to half a fret sharp. */
  dropMin: 0.5,
  dropMax: 1.35,
  /** This many readings in a row there... */
  steady: 3,
  /** ...this close together. A finger letting go slides past instead. */
  spread: 0.25,
  /** ...and still ringing: no further than this under the start, dB. A let-go string is 20 or more down. */
  ringDb: 14,
  /** Louder again by this much, dB, is a new pluck: the next fret down, played. */
  riseDb: 2,
} as const;

const midiOf = (freq: number) => 69 + 12 * Math.log2(freq / 440);

function levelDb(x: Float32Array, sr: number, from: number, to: number): number {
  let e = 0;
  const a = Math.max(0, Math.round(from * sr));
  const b = Math.min(x.length, Math.round(to * sr));
  for (let i = a; i < b; i++) e += x[i] * x[i];
  return 10 * Math.log10(e / Math.max(1, b - a) + 1e-14);
}

/**
 * The pitch a buzzing note settles on, one below `midi` (what it was heard as), and
 * when, seconds after the pluck; null when it doesn't. `endSec` is where the next
 * note starts, or the end.
 */
export function buzzSettles(x: Float32Array, sr: number, startSec: number, midi: number, endSec: number): { midi: number; atSec: number } | null {
  // Nothing far below the note is looked for, which makes this several times quicker.
  const floor = 440 * 2 ** ((midi - 2.5 - 69) / 12);
  const first = pitchAt(x, sr, startSec + BUZZ.from, startSec + BUZZ.to, floor);
  if (!first) return null;
  const top = midiOf(first.freq);
  // The first reading has to be the note that was heard, or nothing here can be trusted.
  if (Math.abs(top - midi) > 0.7) return null;
  const loud = levelDb(x, sr, startSec + BUZZ.from, startSec + BUZZ.to);
  const stop = Math.min(endSec, startSec + BUZZ.maxSec, x.length / sr);
  let run: number[] = [];
  let quietest = loud;
  for (let t = startSec + BUZZ.to; t + BUZZ.window <= stop; t += BUZZ.hop) {
    const db = levelDb(x, sr, t, t + BUZZ.window);
    if (db > quietest + BUZZ.riseDb) return null;
    quietest = Math.min(quietest, db);
    const p = db >= loud - BUZZ.ringDb ? pitchAt(x, sr, t, t + BUZZ.window, floor) : null;
    const drop = p ? midi - midiOf(p.freq) : 0;
    if (drop < BUZZ.dropMin || drop > BUZZ.dropMax) {
      run = [];
      continue;
    }
    run.push(drop);
    const last = run.slice(-BUZZ.steady);
    if (last.length === BUZZ.steady && Math.max(...last) - Math.min(...last) <= BUZZ.spread) {
      return { midi: midi - 1, atSec: t - (BUZZ.steady - 1) * BUZZ.hop - startSec };
    }
  }
  return null;
}

export interface Buzzing {
  id: number;
  /** The fret it settled on: what was really held. */
  midi: number;
  /** When, on the notes' own clock, ms. */
  atMs: number;
}

/**
 * Which plucks buzzed. A drop to an open string is the finger being lifted, unless that
 * pitch is written there as a fretted note. A drop to a note written about then is that
 * note. Neither counts.
 *
 * @param startSec where a note starts in `x`, by id
 */
export function findBuzz(
  x: Float32Array,
  sr: number,
  played: readonly PlayedNote[],
  startSec: ReadonlyMap<number, number>,
  written: ReadonlyArray<{ midi: number; fret: number; timeMs: number }>,
): Buzzing[] {
  const out: Buzzing[] = [];
  played.forEach((n, i) => {
    const at = startSec.get(n.id);
    if (n.midi === null || n.kind !== "pluck" || at === undefined) return;
    const to = n.midi - 1;
    const fretted = written.some((w) => w.midi === to && w.fret > 0 && Math.abs(w.timeMs - n.timeMs) < 150);
    if (!fretted && [1, 2, 3, 4].some((s) => openMidi(s) === to)) return;
    // The drop itself is often heard as a note of its own; the note ends at the next other one.
    const next = played.slice(i + 1).find((q) => q.midi !== to && startSec.has(q.id));
    const r = buzzSettles(x, sr, at, n.midi, next ? startSec.get(next.id)! - 0.02 : Infinity);
    if (!r) return;
    const atMs = n.timeMs + r.atSec * 1000;
    if (written.some((w) => w.timeMs > n.timeMs + 100 && Math.abs(w.timeMs - atMs) < 150 && (w.midi - to) % 12 === 0)) return;
    out.push({ id: n.id, midi: to, atMs });
  });
  return out;
}

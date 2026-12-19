/**
 * Notes let go too soon. Beginners lift the finger to get ready for the next note, so
 * the line comes out choppy. A plucked string also fades by itself, so quietness alone
 * proves nothing: only a sudden drop, well before the note should end, counts. Pure.
 */

export const CUT = {
  /** Stopped before this share of the written length... */
  before: 0.6,
  /** ...by a drop this big, this fast, that doesn't come back. */
  dropDb: 14,
  dropSec: 0.1,
  /** Later drops only: a note that dies right after the pluck is "dead", not short. */
  afterSec: 0.12,
  /** Shorter notes than this are meant to be short. */
  minLengthSec: 0.35,
  winSec: 0.03,
  hopSec: 0.01,
  /** A habit, not one slip. */
  minNotes: 3,
  minShare: 0.25,
} as const;

export interface CutInput {
  id: number;
  startSec: number;
  nextSec: number | null;
  /** Written length at the speed played. */
  lengthSec: number;
}

export interface CutShort {
  notes: number;
  /** How much of its length a cut note was typically held, percent. */
  heldPct: number;
}

/** The share of its length each cut note was held, by id. */
export function findCut(samples: Float32Array, sampleRate: number, notes: readonly CutInput[]): Map<number, number> {
  const out = new Map<number, number>();
  const win = Math.round(CUT.winSec * sampleRate);
  const level = (sec: number) => {
    const a = Math.round(sec * sampleRate);
    if (a < 0 || a + win > samples.length) return null;
    let sum = 0;
    for (let i = a; i < a + win; i++) sum += samples[i] * samples[i];
    return 10 * Math.log10(sum / win + 1e-12);
  };
  for (const n of notes) {
    if (n.lengthSec < CUT.minLengthSec) continue;
    const end = n.startSec + n.lengthSec;
    const until = Math.min(n.nextSec ?? Infinity, end) - CUT.winSec - 0.01;
    for (let t = n.startSec + CUT.afterSec; t < n.startSec + CUT.before * n.lengthSec; t += CUT.hopSec) {
      const from = level(t);
      const to = level(t + CUT.dropSec);
      if (from === null || to === null || t + CUT.dropSec > until) break;
      if (from - to < CUT.dropDb) continue;
      let stays = true;
      for (let u = t + CUT.dropSec; u <= until && stays; u += CUT.hopSec) stays = (level(u) ?? -120) < from - CUT.dropDb + 3;
      if (!stays) continue;
      out.set(n.id, (t + CUT.dropSec / 2 - n.startSec) / n.lengthSec);
      break;
    }
  }
  return out;
}

export function cutShortOf(cut: ReadonlyMap<number, number>, judged: number): CutShort | null {
  if (cut.size < CUT.minNotes || cut.size < CUT.minShare * judged) return null;
  const held = [...cut.values()].sort((a, b) => a - b);
  return { notes: cut.size, heldPct: Math.round(100 * held[held.length >> 1]) };
}

"use client";

/** What the whole band plays in each bar, from the tab's notes: all pitched tracks. */

export interface BarHarmony {
  /** How long each pitch class sounds, in quarter notes times instruments. C is 0. */
  chroma: number[];
}

/** One for each written bar. */
export async function extractHarmony(bytes: Uint8Array): Promise<BarHarmony[]> {
  const alphaTab = await import("@coderline/alphatab");
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
  const bars = score.masterBars.map((): BarHarmony => ({ chroma: Array(12).fill(0) }));
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      if (staff.isPercussion || track.playbackInfo.primaryChannel === 9) continue;
      for (const bar of staff.bars) {
        const { chroma } = bars[bar.index] ?? {};
        if (!chroma) continue;
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            for (const note of beat.notes) {
              // A muted string has no pitch to speak of.
              if (note.isDead) continue;
              chroma[((note.realValue % 12) + 12) % 12] += beat.playbackDuration / 960;
            }
          }
        }
      }
    }
  }
  return bars;
}

export const sumChroma = (bars: ReadonlyArray<BarHarmony | undefined>): number[] => {
  const out = Array<number>(12).fill(0);
  for (const b of bars) b?.chroma.forEach((v, i) => (out[i] += v));
  return out;
};

// --- key ---------------------------------------------------------------------

/** Krumhansl and Kessler's ratings of how much each note belongs in a key. */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SCALE = [0, 2, 4, 5, 7, 9, 11];

export interface Key {
  /** Pitch class of the major key with these notes. A minor's is C's. */
  scale: number;
  /** Lead over the best key with other notes, as a correlation. */
  margin: number;
}

/** The key these notes are in, or null when there are too few to tell. */
export function findKey(chroma: readonly number[]): Key | null {
  const total = chroma.reduce((a, b) => a + b, 0);
  const heard = chroma.filter((v) => v > total * 0.02).length;
  if (total < 4 || heard < 4) return null;
  const best = Array<number>(12).fill(-1);
  for (let tonic = 0; tonic < 12; tonic++) {
    const turned = chroma.map((_, i) => chroma[(i + tonic) % 12]);
    best[tonic] = Math.max(best[tonic], correlation(turned, MAJOR));
    const relative = (tonic + 3) % 12;
    best[relative] = Math.max(best[relative], correlation(turned, MINOR));
  }
  const scale = best.indexOf(Math.max(...best));
  return { scale, margin: best[scale] - Math.max(...best.filter((_, i) => i !== scale)) };
}

/** How much of the sound is notes of a major scale. */
export function fitsScale(chroma: readonly number[], scale: number): number {
  const total = chroma.reduce((a, b) => a + b, 0);
  return total ? SCALE.reduce((sum, s) => sum + chroma[(s + scale) % 12], 0) / total : 0;
}

export function similarity(a: readonly number[], b: readonly number[]): number {
  const dot = a.reduce((s, v, i) => s + v * b[i], 0);
  const size = Math.sqrt(a.reduce((s, v) => s + v * v, 0) * b.reduce((s, v) => s + v * v, 0));
  return size ? dot / size : 0;
}

function correlation(a: readonly number[], b: readonly number[]): number {
  const mean = (x: readonly number[]) => x.reduce((s, v) => s + v, 0) / x.length;
  const ma = mean(a);
  const mb = mean(b);
  return similarity(a.map((v) => v - ma), b.map((v) => v - mb));
}

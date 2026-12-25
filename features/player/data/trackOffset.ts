/**
 * Lines another version of a recording up with the original: one with an instrument taken out,
 * which may start a little earlier or later because the file was made by another program. Pure.
 */

import { fft } from "./complexFft";

/** What has to be true of two tracks for one to stand in for the other. */
export type TrackMatch =
  | { ok: true; /** The other track has every sound this many frames later. */ offsetFrames: number }
  | { ok: false; why: "different" | "speed" };

/** 2^17 frames is 3 s: enough music in one look, and offsets up to 1.5 s are found. */
const SIZE = 1 << 18;
const LOOK = SIZE / 2;
const MAX_LAG = SIZE / 4;
const LOOKS = 9;
/** Below this the bass is most of the sound, and one of the two has none. */
const LOWEST_HZ = 250;
/** How far the best match has to stand out of the rest, in standard deviations. */
const CLEAR = 12;
const AGREE_SEC = 0.004;

export function matchTracks(
  original: readonly Float32Array[],
  other: readonly Float32Array[],
  sampleRate: number,
): TrackMatch {
  const length = Math.min(original[0]?.length ?? 0, other[0]?.length ?? 0);
  const lags: number[] = [];
  let heard = 0;
  for (let i = 0; i < LOOKS; i++) {
    const from = Math.round(((i + 0.5) / LOOKS) * Math.max(0, length - LOOK));
    const found = lagAt(original, other, from, sampleRate);
    if (found === "silent") continue;
    heard++;
    if (found !== null) lags.push(found);
  }
  // Most of the places looked at have to match, and to say the same.
  if (lags.length < Math.max(2, heard * 0.6)) return { ok: false, why: "different" };
  const middle = [...lags].sort((a, b) => a - b)[Math.floor(lags.length / 2)];
  const agree = lags.filter((l) => Math.abs(l - middle) <= AGREE_SEC * sampleRate).length;
  if (agree >= lags.length * 0.75) return { ok: true, offsetFrames: middle };
  // Lags that only ever grow, or only shrink, are a copy that runs faster or slower.
  const up = lags.slice(1).filter((l, i) => l >= lags[i]).length;
  const steady = up === lags.length - 1 || up === 0;
  return { ok: false, why: steady ? "speed" : "different" };
}

/** How many frames later `other` is around `from`. Null when nothing matches clearly. */
function lagAt(
  original: readonly Float32Array[],
  other: readonly Float32Array[],
  from: number,
  sampleRate: number,
): number | "silent" | null {
  // One transform does both: the original as the real part, the other as the imaginary one.
  const re = new Float32Array(SIZE);
  const im = new Float32Array(SIZE);
  const load = (channels: readonly Float32Array[], into: Float32Array) => {
    let loud = 0;
    for (const x of channels) for (let i = 0; i < LOOK; i++) into[i] += x[from + i] ?? 0;
    for (let i = 0; i < LOOK; i++) loud = Math.max(loud, Math.abs(into[i]));
    return loud >= 1e-3;
  };
  if (!load(original, re) || !load(other, im)) return "silent";
  fft(re, im);
  // Only the phases count, so one loud instrument can't drown out the match.
  const lowest = Math.ceil((LOWEST_HZ * SIZE) / sampleRate);
  const highest = Math.min(SIZE / 2, Math.floor((8000 * SIZE) / sampleRate));
  for (let k = 0; k <= SIZE / 2; k++) {
    const m = (SIZE - k) % SIZE;
    let x = 0;
    let y = 0;
    if (k >= lowest && k < highest) {
      const aRe = re[k] + re[m];
      const aIm = im[k] - im[m];
      const bRe = im[k] + im[m];
      const bIm = re[m] - re[k];
      x = aRe * bRe + aIm * bIm;
      y = aIm * bRe - aRe * bIm;
      const size = Math.hypot(x, y) || 1;
      x /= size;
      y /= size;
    }
    re[k] = re[m] = x;
    im[k] = y;
    im[m] = -y;
  }
  // A forward transform does for the inverse here: it only turns the lags round, and the
  // cross spectrum above was taken the other way about for it.
  fft(re, im);
  let best = 0;
  let sum = 0;
  for (let lag = -MAX_LAG; lag <= MAX_LAG; lag++) {
    const v = re[(lag + SIZE) % SIZE];
    sum += v * v;
    if (v > re[(best + SIZE) % SIZE]) best = lag;
  }
  const spread = Math.sqrt(sum / (2 * MAX_LAG + 1));
  return re[(best + SIZE) % SIZE] > CLEAR * spread ? best : null;
}

/** `track` with its first `offset` frames dropped (or silence put before it), `length` long. */
export function shiftTrack(track: Float32Array, offset: number, length: number): Float32Array {
  const out = new Float32Array(length);
  const from = Math.max(0, offset);
  const at = Math.max(0, -offset);
  if (at < length) out.set(track.subarray(from, from + length - at), at);
  return out;
}

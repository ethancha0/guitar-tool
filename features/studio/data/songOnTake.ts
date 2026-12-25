/**
 * The song laid out under a take: which moment of the recording was playing at
 * each moment of the take, at the speed it was played. After this, bass and song
 * share one clock. Pure.
 */

import { changeSpeed } from "@/features/player/data/playAlong/slowDown";
import type { TakeAudio } from "@/features/player/data/playAlong/takeRecorder";

/** A stretch of the take under one steady run of the song. */
export interface SongPiece {
  from: number;
  to: number;
  /** Where the song is at `from`; before its start when negative. */
  media: number;
  rate: number;
}

/** A marker this close to where the song would be anyway is the same run, measured again. */
const SAME_RUN_SEC = 0.012;
/**
 * One this soon after another, and this near it, is not a jump either: the first
 * was a guess made as the song started or landed, and this is where it really was.
 */
const CORRECTION_SEC = 0.25;
/** A slowed song's drums can be off by this much at most, before the slowing. */
const SONG_SEARCH_SEC = 0.01;
/** Heard either side of a jump, so it doesn't click. */
const EDGE_SEC = 0.004;

export function songPieces(take: Pick<TakeAudio, "markers" | "startCtx" | "latencySec">, lengthSec: number): SongPiece[] {
  const out: SongPiece[] = [];
  let marked = -Infinity;
  for (const m of take.markers) {
    if (!m.running) continue;
    // What was played at `ctxTime` reached the samples one input delay later.
    const at = m.ctxTime - take.startCtx + take.latencySec;
    const last = out[out.length - 1];
    const soon = at - marked < CORRECTION_SEC;
    marked = at;
    if (!last) {
      // The song is heard leading in to the first note, though it hadn't started yet.
      out.push({ from: 0, to: lengthSec, media: m.mediaTime - at * m.rate, rate: m.rate });
      continue;
    }
    const expected = last.media + (at - last.from) * last.rate;
    const off = m.mediaTime - expected;
    if (Math.abs(m.rate - last.rate) < 1e-6) {
      if (Math.abs(off) < SAME_RUN_SEC) continue;
      if (soon && Math.abs(off) < CORRECTION_SEC) {
        last.media += off;
        continue;
      }
    }
    if (at >= lengthSec) break;
    if (at <= last.from) out.pop();
    else last.to = at;
    const from = Math.max(at, out.length ? out[out.length - 1].to : 0);
    out.push({ from, to: lengthSec, media: m.mediaTime + (from - at) * m.rate, rate: m.rate });
  }
  return out;
}

/** The song as heard during the take, `length` samples long. `song` has the take's sample rate. */
export function songOnTake(
  take: Pick<TakeAudio, "markers" | "startCtx" | "latencySec" | "sampleRate">,
  song: readonly Float32Array[],
  length: number,
): Float32Array[] {
  const sr = take.sampleRate;
  const stereo = song.slice(0, 2);
  const out = stereo.map(() => new Float32Array(length));
  const pieces = songPieces(take, length / sr);
  pieces.forEach((p, k) => {
    const from = Math.round(p.from * sr);
    const to = Math.min(length, Math.round(p.to * sr));
    const media = Math.round(p.media * sr);
    const span = Math.ceil((to - from) * p.rate);
    const cut = stereo.map((x) => {
      const y = new Float32Array(span);
      const a = Math.max(0, media);
      const b = Math.min(x.length, media + span);
      if (b > a) y.set(x.subarray(a, b), a - media);
      return y;
    });
    const edge = Math.min(Math.round(EDGE_SEC * sr), (to - from) >> 1);
    changeSpeed(cut, sr, p.rate, SONG_SEARCH_SEC).forEach((x, c) => {
      const y = x.subarray(0, to - from);
      out[c].set(y, from);
      if (!edge) return;
      for (let i = 0; i < edge; i++) {
        if (k > 0) out[c][from + i] *= i / edge;
        if (k < pieces.length - 1) out[c][to - 1 - i] *= i / edge;
      }
    });
  });
  return out;
}

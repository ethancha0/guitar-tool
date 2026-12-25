/**
 * How loud each piece of a cut is at each moment: the crossfades and the ending. Live
 * playback (`cutTransport.ts`) and the exported file read the same functions, so what is
 * exported is what was heard. Also renders a cut to samples. Pure.
 */

import type { CutEnding } from "./cutTypes";
import type { CutPiece, CutTimeline } from "./cutTimeline";
import { RING_SEC } from "./cutTimeline";

/** Fades this short only stop a click where sound starts or stops. */
export const DECLICK_SEC = 0.008;

/** Cut time piece `i` is heard, crossfades included. */
export function pieceWindow(tl: CutTimeline, i: number): { from: number; to: number } {
  const p = tl.pieces[i];
  const next = tl.pieces[i + 1];
  return { from: p.start - p.fadeIn / 2, to: next ? p.end + next.fadeIn / 2 : tl.duration };
}

/** Song time of a moment in a piece. Runs on past its ends, for the crossfades. */
export const songTimeIn = (p: CutPiece, cutSec: number) => p.songStart + (cutSec - p.start);

/**
 * Loudness of piece `i` at a cut time. The two sides of a crossfade keep the same power
 * between them: they are different music, so a straight fade would dip in the middle.
 */
export function pieceGain(tl: CutTimeline, i: number, cutSec: number): number {
  const p = tl.pieces[i];
  const next = tl.pieces[i + 1];
  return fade(cutSec, p.start, p.fadeIn, true) * (next ? fade(cutSec, next.start, next.fadeIn, false) : 1);
}

function fade(t: number, at: number, length: number, rising: boolean): number {
  if (length <= 0) return t >= at === rising ? 1 : 0;
  const x = Math.max(0, Math.min(1, (t - at) / length + 0.5));
  return rising ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2);
}

/** Loudness of the recording as the cut ends. */
export function endingGain(tl: CutTimeline, ending: CutEnding, cutSec: number): number {
  const down = (from: number, to: number) =>
    to <= from ? (cutSec < to ? 1 : 0) : Math.max(0, Math.min(1, (to - cutSec) / (to - from)));
  if (ending.type === "fade") {
    const x = down(Math.max(0, tl.musicEnd - ending.fadeSec), tl.musicEnd);
    return x * x * (3 - 2 * x);
  }
  if (ending.type === "song" && tl.duration > tl.musicEnd) return down(tl.duration - 1, tl.duration);
  return down(tl.musicEnd - DECLICK_SEC, tl.musicEnd);
}

/** Cut times where the ending's loudness changes, to draw it as a curve. */
export function endingWindow(tl: CutTimeline, ending: CutEnding): { from: number; to: number } {
  if (ending.type === "fade") return { from: Math.max(0, tl.musicEnd - ending.fadeSec), to: tl.musicEnd };
  if (ending.type === "song" && tl.duration > tl.musicEnd) return { from: tl.duration - 1, to: tl.duration };
  return { from: tl.musicEnd - DECLICK_SEC, to: tl.musicEnd };
}

/** The recording's samples, one array a channel. */
export interface Pcm {
  channels: Float32Array[];
  sampleRate: number;
}

/**
 * What is left ringing after the last moment before `songSec`: its sound, held and dying
 * away, high notes first. Made by repeating its spectrum with the phases shuffled, so it is
 * a smooth tail and not a loop.
 */
export function ringTail(pcm: Pcm, songSec: number, seconds = RING_SEC): Pcm {
  const { sampleRate } = pcm;
  const N = 8192;
  const hop = N / 4;
  const length = Math.round(seconds * sampleRate);
  const from = Math.round(songSec * sampleRate) - N;
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const random = noise(1);
  const spectra = pcm.channels.map((x) => {
    const re = Float32Array.from({ length: N }, (_, i) => (x[from + i] ?? 0) * win[i]);
    const im = new Float32Array(N);
    fft(re, im);
    return { re, im };
  });
  const out = pcm.channels.map(() => new Float32Array(length));
  for (let at = -N + hop; at < length; at += hop) {
    // One shuffle for both channels, so the sound stays where it was between the speakers.
    const turn = Float32Array.from({ length: N / 2 + 1 }, () => random() * 2 * Math.PI);
    const t = Math.max(0, at + N / 2) / sampleRate;
    spectra.forEach((s, c) => {
      const re = new Float32Array(N);
      const im = new Float32Array(N);
      for (let k = 1; k < N / 2; k++) {
        const hz = (k * sampleRate) / N;
        const g = Math.exp(-t / (0.2 + 0.6 / (1 + hz / 800)));
        const cos = Math.cos(turn[k]) * g;
        const sin = Math.sin(turn[k]) * g;
        re[k] = s.re[k] * cos - s.im[k] * sin;
        im[k] = s.re[k] * sin + s.im[k] * cos;
        re[N - k] = re[k];
        im[N - k] = -im[k];
      }
      // The inverse is the same transform with the imaginary part turned over.
      for (let i = 0; i < N; i++) im[i] = -im[i];
      fft(re, im);
      for (let i = 0; i < N; i++) {
        const n = at + i;
        if (n >= 0 && n < length) out[c][n] += (re[i] / N) * win[i];
      }
    });
  }
  const level = (x: Float32Array, a: number, b: number) => {
    let sum = 0;
    for (let i = Math.max(0, a); i < b; i++) sum += (x[i] ?? 0) ** 2;
    return Math.sqrt(sum / Math.max(1, b - a));
  };
  const was = Math.max(...pcm.channels.map((x) => level(x, from + N / 2, from + N)));
  const is = Math.max(...out.map((x) => level(x, 0, N / 2)));
  const gain = is > 1e-6 ? was / is : 0;
  for (const x of out) {
    for (let i = 0; i < length; i++) x[i] *= gain * Math.min(1, (length - i) / (0.4 * length));
  }
  return { channels: out, sampleRate };
}

/** The whole cut as samples. `offsetSec` is how much later this recording runs than the song's. */
export function renderCut(
  pcm: Pcm,
  tl: CutTimeline,
  ending: CutEnding,
  offsetSec = 0,
): Pcm {
  const { sampleRate } = pcm;
  const length = Math.ceil(tl.duration * sampleRate);
  const out = pcm.channels.map(() => new Float32Array(length));
  tl.pieces.forEach((p, i) => {
    const w = pieceWindow(tl, i);
    const from = Math.max(0, Math.ceil(w.from * sampleRate));
    const to = Math.min(length, Math.ceil(w.to * sampleRate));
    const shift = (p.songStart - p.start + offsetSec) * sampleRate;
    const flat = {
      from: (p.start + p.fadeIn / 2) * sampleRate,
      to: (p.end - (tl.pieces[i + 1]?.fadeIn ?? 0) / 2) * sampleRate,
    };
    out.forEach((y, c) => {
      const x = pcm.channels[c];
      for (let n = from; n < to; n++) {
        const g = n >= flat.from && n < flat.to ? 1 : pieceGain(tl, i, n / sampleRate);
        const at = n + shift;
        const k = Math.floor(at);
        const f = at - k;
        y[n] += g * ((x[k] ?? 0) * (1 - f) + (x[k + 1] ?? 0) * f);
      }
    });
  });
  const start = Math.round(DECLICK_SEC * sampleRate);
  const fadeFrom = Math.max(0, Math.floor(endingWindow(tl, ending).from * sampleRate));
  for (const y of out) {
    for (let n = 0; n < Math.min(start, length); n++) y[n] *= n / start;
    for (let n = fadeFrom; n < length; n++) y[n] *= endingGain(tl, ending, n / sampleRate);
  }
  if (ending.type === "ring") {
    const last = tl.pieces[tl.pieces.length - 1];
    const tail = ringTail(pcm, songTimeIn(last, tl.musicEnd) + offsetSec);
    const at = Math.round((tl.musicEnd - DECLICK_SEC) * sampleRate);
    out.forEach((y, c) => {
      const x = tail.channels[c];
      for (let n = Math.max(0, -at); n < x.length && at + n < length; n++) {
        y[at + n] += x[n] * Math.min(1, n / start);
      }
    });
  }
  return { channels: out, sampleRate };
}

/** In place, size a power of two. */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((-2 * Math.PI * k) / size);
      const s = Math.sin((-2 * Math.PI * k) / size);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/** The same "random" numbers every time, so a cut sounds and exports the same. */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

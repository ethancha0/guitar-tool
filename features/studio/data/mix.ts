/**
 * The finished sound of one part: bass and song with their volumes, cuts joined,
 * fades, and a limit so the file never clips. Made a second at a time, so an hour
 * of video needs no more memory than a minute. Pure.
 */

import { fadeAt, keptSpans, type Edit, type EditPart, type Span } from "./edit";

/** Joins are blended over this much, or they would click. */
export const JOIN_SEC = 0.01;
/** Nothing in a saved file goes over this. */
export const CEILING_DB = -1;
const LOOK_AHEAD_SEC = 0.005;
const RELEASE_SEC = 0.12;
const BLOCK_SEC = 0.5;

export const dbToGain = (db: number) => 10 ** (db / 20);
export const gainToDb = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

/** One sound that goes into the mix. */
export interface Lane {
  gain: number;
  /** One or two channels from sample `from` up to `to`, silent past its ends. Asked for in order. */
  read: (from: number, to: number) => Float32Array[] | Promise<Float32Array[]>;
  /** Nothing more will be read. */
  close?: () => void;
}

/** Reads from sound held in memory, `shift` samples further on. */
export function memoryLane(channels: readonly Float32Array[], gain: number, shift = 0): Lane {
  return {
    gain,
    read: (from, to) =>
      channels.map((x) => {
        const out = new Float32Array(to - from);
        const a = Math.max(0, from + shift);
        const b = Math.min(x.length, to + shift);
        if (b > a) out.set(x.subarray(a, b), a - from - shift);
        return out;
      }),
  };
}

/** Kept stretches in samples, and how long the file will be. */
export function samplesOf(part: Pick<EditPart, "from" | "to" | "cuts">, sampleRate: number): { spans: Span[]; length: number } {
  const spans = keptSpans(part).map((s) => ({ from: Math.round(s.from * sampleRate), to: Math.round(s.to * sampleRate) }));
  return { spans, length: spans.reduce((n, s) => n + s.to - s.from, 0) };
}

export interface MixOptions {
  lanes: readonly Lane[];
  part: Pick<EditPart, "from" | "to" | "cuts">;
  fades: Pick<Edit, "fadeIn" | "fadeOut">;
  sampleRate: number;
  channels: 1 | 2;
}

/** The sound before the limit, in blocks of `channels` arrays. */
async function* plainMix(o: MixOptions): AsyncGenerator<Float32Array[]> {
  const { sampleRate: sr } = o;
  const { spans, length } = samplesOf(o.part, sr);
  const half = Math.round((JOIN_SEC * sr) / 2);
  const block = Math.round(BLOCK_SEC * sr);
  let done = 0;

  const read = async (from: number, to: number): Promise<Float32Array[]> => {
    const out = Array.from({ length: o.channels }, () => new Float32Array(to - from));
    for (const lane of o.lanes) {
      const got = await lane.read(from, to);
      out.forEach((y, c) => {
        if (o.channels === 1 && got.length > 1) {
          for (let i = 0; i < y.length; i++) y[i] += ((got[0][i] + got[1][i]) / 2) * lane.gain;
          return;
        }
        const x = got[Math.min(c, got.length - 1)];
        for (let i = 0; i < y.length; i++) y[i] += x[i] * lane.gain;
      });
    }
    return out;
  };
  const faded = (x: Float32Array[]): Float32Array[] => {
    const n = x[0].length;
    const plain = [done, done + n].every((s) => fadeAt(s / sr, length / sr, o.fades) === 1);
    if (!plain) {
      for (let i = 0; i < n; i++) {
        const g = fadeAt((done + i) / sr, length / sr, o.fades);
        for (const y of x) y[i] *= g;
      }
    }
    done += n;
    return x;
  };

  for (let k = 0; k < spans.length; k++) {
    const { from, to } = spans[k];
    const last = k === spans.length - 1;
    const stop = last ? to : to - half;
    for (let at = k ? from + half : from; at < stop; at += block) yield faded(await read(at, Math.min(stop, at + block)));
    if (last) break;
    const a = await read(to - half, to + half);
    const b = await read(spans[k + 1].from - half, spans[k + 1].from + half);
    a.forEach((x, c) => {
      for (let i = 0; i < x.length; i++) {
        const t = ((i + 0.5) / x.length) * (Math.PI / 2);
        x[i] = x[i] * Math.cos(t) + b[c][i] * Math.sin(t);
      }
    });
    yield faded(a);
  }
}

/** Turns loud moments down just before they come, all channels together. Quieter sound is left exactly as it is. */
export class Limiter {
  private held: Float32Array[] | null = null;
  private gain = 1;
  private readonly ahead: number;
  private readonly release: number;
  /** Loudest sample it was given. */
  peak = 0;

  constructor(
    sampleRate: number,
    private readonly ceiling = dbToGain(CEILING_DB),
  ) {
    this.ahead = Math.round(LOOK_AHEAD_SEC * sampleRate);
    this.release = 1 - Math.exp(-1 / (RELEASE_SEC * sampleRate));
  }

  push(x: readonly Float32Array[]): Float32Array[] {
    const all = this.held ? x.map((y, c) => join(this.held![c], y)) : x.map((y) => y);
    return this.run(all, Math.max(0, all[0].length - this.ahead));
  }

  flush(): Float32Array[] {
    return this.held ? this.run(this.held, this.held[0].length) : [];
  }

  private run(x: Float32Array[], out: number): Float32Array[] {
    const n = x[0].length;
    const g = new Float32Array(n);
    let next = 1;
    let quiet = this.gain === 1;
    for (let i = n - 1; i >= 0; i--) {
      let v = 0;
      for (const y of x) v = Math.max(v, Math.abs(y[i]));
      if (v > this.peak) this.peak = v;
      next = Math.min(v > this.ceiling ? this.ceiling / v : 1, next + 1 / this.ahead);
      g[i] = next;
      if (next < 1) quiet = false;
    }
    this.held = x.map((y) => y.slice(out));
    if (quiet) return x.map((y) => y.slice(0, out));
    const done = x.map((y) => y.slice(0, out));
    for (let i = 0; i < out; i++) {
      this.gain = g[i] < this.gain ? g[i] : this.gain + (g[i] - this.gain) * this.release;
      if (this.gain > 0.99999) this.gain = 1;
      for (const y of done) y[i] = Math.max(-this.ceiling, Math.min(this.ceiling, y[i] * this.gain));
    }
    return done;
  }
}

function join(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** The finished sound, in blocks. Together they are exactly `samplesOf(part).length` long. */
export async function* mixPart(o: MixOptions, limiter = new Limiter(o.sampleRate)): AsyncGenerator<Float32Array[]> {
  try {
    for await (const x of plainMix(o)) {
      const y = limiter.push(x);
      if (y[0].length) yield y;
    }
  } finally {
    for (const lane of o.lanes) lane.close?.();
  }
  const rest = limiter.flush();
  if (rest[0]?.length) yield rest;
}

/** The loudest moment before the limit, in dB of full scale. */
export async function loudestDb(o: MixOptions): Promise<number> {
  let peak = 0;
  for await (const x of plainMix(o)) for (const y of x) for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
  return gainToDb(peak);
}

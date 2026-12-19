/**
 * A small trained model that hears *how* a note was played: finger, muted, pick,
 * slap thumb, pop, dead or harmonic. It looks at a picture of the note's first
 * quarter second (loudness per pitch band over time) through three small
 * convolution layers. Pure, no library: about 33,000 numbers.
 *
 * The trained file is `public/local-models/bass-technique.json`. It is git-ignored
 * on purpose: the recordings it learned from may not be shared, nor may anything
 * made from them. Without it the coach uses the simple rules in `techniques.ts`.
 * Trained by `scripts/bass-model/`; the maths here must stay the same as its `feat.py`.
 */

export const NOTE_CLASSES = ["finger", "muted", "pick", "slap", "pop", "dead", "harmonic"] as const;
export type NoteClass = (typeof NOTE_CLASSES)[number];
export type NoteStyle = Record<NoteClass, number>;

const SR = 22050;
const WIN = 512;
const FFT = 1024;
const HOP = 128;
const BANDS = 40;
const PRE_SEC = 0.015;
const POST_SEC = 0.235;
const FRAMES = Math.floor(((PRE_SEC + POST_SEC) * SR) / HOP);

interface Conv {
  from: number;
  to: number;
  weight: Float32Array;
  bias: Float32Array;
}
export interface NoteModel {
  convs: Conv[];
  out: Float32Array;
  outBias: Float32Array;
}

function floats(x: unknown, length: number): Float32Array | null {
  if (typeof x !== "string") return null;
  try {
    const bytes = Uint8Array.from(atob(x), (c) => c.charCodeAt(0));
    if (bytes.length !== length * 4) return null;
    const f = new Float32Array(bytes.buffer);
    return f.every(Number.isFinite) ? f : null;
  } catch {
    return null;
  }
}

/** Null unless every layer has the size it says it has. */
export function parseNoteModel(raw: unknown): NoteModel | null {
  const o = raw as { classes?: unknown; convs?: unknown; out?: unknown; outBias?: unknown } | null;
  if (!o || typeof o !== "object" || JSON.stringify(o.classes) !== JSON.stringify(NOTE_CLASSES)) return null;
  if (!Array.isArray(o.convs) || o.convs.length !== 3) return null;
  const convs: Conv[] = [];
  let from = 1;
  for (const c of o.convs as Array<{ to?: unknown; weight?: unknown; bias?: unknown }>) {
    const to = c?.to;
    if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to > 256) return null;
    const weight = floats(c.weight, to * from * 9);
    const bias = floats(c.bias, to);
    if (!weight || !bias) return null;
    convs.push({ from, to, weight, bias });
    from = to;
  }
  const out = floats(o.out, NOTE_CLASSES.length * from * (BANDS >> 3));
  const outBias = floats(o.outBias, NOTE_CLASSES.length);
  return out && outBias ? { convs, out, outBias } : null;
}

let loading: Promise<NoteModel | null> | null = null;
/** The trained model, or null when this copy of the app doesn't have one. */
export function loadNoteModel(): Promise<NoteModel | null> {
  loading ??= fetch("/local-models/bass-technique.json")
    .then(async (r) => (r.ok ? parseNoteModel(await r.json()) : null))
    .catch(() => null);
  return loading;
}

const KERNEL_STEPS = 256;
let kernel: { sr: number; half: number; at: Float32Array } | null = null;
/** The low-pass filter for this sample rate, worked out once: it's most of the cost otherwise. */
function kernelFor(sr: number) {
  if (kernel?.sr === sr) return kernel;
  const cut = Math.min(1, SR / sr) * 0.95;
  const half = Math.ceil(12 / cut);
  const at = Float32Array.from({ length: half * KERNEL_STEPS + 2 }, (_, i) => {
    const d = i / KERNEL_STEPS;
    if (d >= half) return 0;
    const a = Math.PI * cut * d;
    return (0.5 + 0.5 * Math.cos((Math.PI * d) / half)) * cut * (i === 0 ? 1 : Math.sin(a) / a);
  });
  return (kernel = { sr, half, at });
}

/** `n` samples at 22,050 a second from `fromSec`, with what's above its range filtered out first. */
function resample(x: Float32Array, sr: number, fromSec: number, n: number): Float32Array {
  const { half, at } = kernelFor(sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = fromSec * sr + (i * sr) / SR;
    const last = Math.min(x.length - 1, Math.floor(pos + half));
    let sum = 0;
    for (let k = Math.max(0, Math.ceil(pos - half)); k <= last; k++) sum += x[k] * at[(Math.abs(k - pos) * KERNEL_STEPS + 0.5) | 0];
    out[i] = sum;
  }
  return out;
}

const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
const unmel = (m: number) => 700 * (10 ** (m / 2595) - 1);

/** Per band: which FFT bins it takes, and how much of each. */
const FILTERS = (() => {
  const p = Array.from({ length: BANDS + 2 }, (_, i) => unmel(mel(30) + ((mel(10000) - mel(30)) * i) / (BANDS + 1)));
  const bins = Array.from({ length: FFT / 2 + 1 }, (_, i) => (i * SR) / FFT);
  return Array.from({ length: BANDS }, (_, b) => {
    const [lo, mid, hi] = [p[b], p[b + 1], p[b + 2]];
    let w = bins.map((f) => Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid))));
    const sum = w.reduce((s, v) => s + v, 0);
    if (sum === 0) {
      const near = bins.reduce((best, f, i) => (Math.abs(f - mid) < Math.abs(bins[best] - mid) ? i : best), 0);
      w = w.map((_, i) => (i === near ? 1 : 0));
    } else w = w.map((v) => v / sum);
    const first = w.findIndex((v) => v > 0);
    return { first, w: Float32Array.from(w.slice(first, w.findLastIndex((v) => v > 0) + 1)) };
  });
})();
const HANN = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1)));

const COS = Float64Array.from({ length: FFT / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / FFT));
const SIN = Float64Array.from({ length: FFT / 2 }, (_, k) => -Math.sin((2 * Math.PI * k) / FFT));

/** In-place radix-2 FFT of `FFT` points. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= n; len <<= 1) {
    for (let k = 0; k < len / 2; k++) {
      const c = COS[(k * FFT) / len];
      const s = SIN[(k * FFT) / len];
      for (let a = k; a < n; a += len) {
        const b = a + len / 2;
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

/** The picture the model looks at: bands by frames, loudest = 1, 80 dB under it = -1. */
export function notePicture(samples: Float32Array, sr: number, onsetSec: number): Float32Array {
  const clip = resample(samples, sr, onsetSec - PRE_SEC - WIN / 2 / SR, FRAMES * HOP + WIN);
  const pic = new Float32Array(BANDS * FRAMES);
  let top = -Infinity;
  for (let t = 0; t < FRAMES; t++) {
    const re = new Float64Array(FFT);
    const im = new Float64Array(FFT);
    for (let i = 0; i < WIN; i++) re[i] = clip[t * HOP + i] * HANN[i];
    fft(re, im);
    for (let b = 0; b < BANDS; b++) {
      const { first, w } = FILTERS[b];
      let e = 0;
      for (let i = 0; i < w.length; i++) e += w[i] * (re[first + i] ** 2 + im[first + i] ** 2);
      const db = 10 * Math.log10(e + 1e-10);
      pic[b * FRAMES + t] = db;
      if (db > top) top = db;
    }
  }
  return pic.map((v) => Math.max(v - top, -80) / 40 + 1);
}

/** Convolve 3x3, drop the negatives, keep the largest of each 2x2. */
function layer(x: Float32Array, h: number, w: number, c: Conv): Float32Array {
  const oh = h >> 1;
  const ow = w >> 1;
  const out = new Float32Array(c.to * oh * ow);
  const acc = new Float32Array(h * w);
  // A border of zeros, so the inner loop has no edges to check.
  const pw = w + 2;
  const plane = (h + 2) * pw;
  const pad = new Float32Array(c.from * plane);
  for (let i = 0; i < c.from; i++) {
    for (let y = 0; y < h; y++) pad.set(x.subarray((i * h + y) * w, (i * h + y + 1) * w), i * plane + (y + 1) * pw + 1);
  }
  for (let o = 0; o < c.to; o++) {
    acc.fill(c.bias[o]);
    for (let i = 0; i < c.from; i++) {
      const [a, b, d, e, f, g, j, k, l] = c.weight.subarray((o * c.from + i) * 9, (o * c.from + i) * 9 + 9);
      for (let y = 0; y < h; y++) {
        const to = y * w;
        const r0 = i * plane + y * pw;
        const r1 = r0 + pw;
        const r2 = r1 + pw;
        for (let t = 0; t < w; t++) {
          acc[to + t] +=
            a * pad[r0 + t] + b * pad[r0 + t + 1] + d * pad[r0 + t + 2] +
            e * pad[r1 + t] + f * pad[r1 + t + 1] + g * pad[r1 + t + 2] +
            j * pad[r2 + t] + k * pad[r2 + t + 1] + l * pad[r2 + t + 2];
        }
      }
    }
    for (let y = 0; y < oh; y++) {
      for (let xx = 0; xx < ow; xx++) {
        const a = 2 * y * w + 2 * xx;
        out[(o * oh + y) * ow + xx] = Math.max(0, acc[a], acc[a + 1], acc[a + w], acc[a + w + 1]);
      }
    }
  }
  return out;
}

/** How likely each way of playing is, 0 to 1, adding up to 1. */
export function noteStyle(model: NoteModel, samples: Float32Array, sr: number, onsetSec: number): NoteStyle {
  let x = notePicture(samples, sr, onsetSec);
  let h = BANDS;
  let w = FRAMES;
  for (const c of model.convs) {
    x = layer(x, h, w, c);
    h >>= 1;
    w >>= 1;
  }
  const rows = x.length / w;
  const scores = NOTE_CLASSES.map((_, k) => {
    let s = model.outBias[k];
    for (let r = 0; r < rows; r++) {
      let mean = 0;
      for (let t = 0; t < w; t++) mean += x[r * w + t];
      s += (model.out[k * rows + r] * mean) / w;
    }
    return s;
  });
  const top = Math.max(...scores);
  const e = scores.map((s) => Math.exp(s - top));
  const sum = e.reduce((a, b) => a + b, 0);
  return Object.fromEntries(NOTE_CLASSES.map((c, k) => [c, e[k] / sum])) as NoteStyle;
}

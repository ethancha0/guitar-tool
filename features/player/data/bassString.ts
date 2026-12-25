/**
 * The sound of one plucked, picked, thumped or popped bass string, worked out
 * from how a string moves instead of from recordings. Pure: numbers in, samples
 * out, so it can be measured in a test.
 *
 * A string is a stack of overtones. How it is struck decides how loud each one
 * starts, and the string decides how fast each one fades (higher is faster):
 *
 *  - pulled aside and let go (finger, pick, pop), overtone h starts at 1/h;
 *  - hit (a slap), they all start about equally loud until the width of the
 *    thumb smooths them off, which is why a slap is so much brighter;
 *  - the place it is struck, and the place of the pickup, silence the overtones
 *    that stand still there.
 *
 * Two layers come back because the player can set their balance while a note
 * rings: `body` is the note, `attack` is everything that is over in a blink
 * (finger noise, pick click, the string smacking the frets).
 */

export type Stroke = "finger" | "pick" | "muted" | "slap" | "pop" | "legato" | "dead";

export interface BassNote {
  body: Float32Array;
  attack: Float32Array;
}

interface StrokeModel {
  /** Struck this far along the string, and the pickup's place, 0..1. */
  at: number;
  pickup: number;
  /** Overtone h starts at 1/h^tilt before the rest is applied. */
  tilt: number;
  /** Above this many Hz the finger, thumb or pickup smooths the sound off. */
  softHz: number;
  /** Fading in nepers per second: `fade` for all, plus `fadeHigh` at 1 kHz, see {@link fading}. */
  fade: number;
  fadeHigh: number;
  /** Seconds for the note to come in. */
  rise: number;
  /** The attack layer: noise between two pitches, a low knock, string on fret. */
  noise: { level: number; lowHz: number; highHz: number; sec: number };
  knock: { level: number; hz: number; sec: number };
  /** The string rattling on the frets: high overtones that die at once. */
  clank: { level: number; fromHz: number; toHz: number; sec: number };
}

/**
 * Set by ear-free means: each was adjusted until its loudness by pitch band,
 * its fade and its punch sat in the range real basses show (see
 * docs/bass-synth.md). Change one and re-measure.
 */
const STROKES: Record<Exclude<Stroke, "dead">, StrokeModel> = {
  finger: {
    at: 0.22, pickup: 0.14, tilt: 1.15, softHz: 900, fade: 0.32, fadeHigh: 4, rise: 0.003,
    noise: { level: 0.05, lowHz: 300, highHz: 1500, sec: 0.012 },
    knock: { level: 0.12, hz: 85, sec: 0.03 },
    clank: { level: 0, fromHz: 0, toHz: 0, sec: 1 },
  },
  pick: {
    at: 0.13, pickup: 0.14, tilt: 1, softHz: 2400, fade: 0.34, fadeHigh: 4, rise: 0.0012,
    noise: { level: 0.14, lowHz: 1400, highHz: 4500, sec: 0.006 },
    knock: { level: 0.05, hz: 110, sec: 0.02 },
    clank: { level: 0.05, fromHz: 1800, toHz: 5000, sec: 0.02 },
  },
  muted: {
    at: 0.2, pickup: 0.16, tilt: 1.3, softHz: 750, fade: 1.5, fadeHigh: 32, rise: 0.003,
    noise: { level: 0.04, lowHz: 250, highHz: 1200, sec: 0.012 },
    knock: { level: 0.2, hz: 80, sec: 0.035 },
    clank: { level: 0, fromHz: 0, toHz: 0, sec: 1 },
  },
  slap: {
    at: 0.3, pickup: 0.12, tilt: 0.7, softHz: 2300, fade: 0.32, fadeHigh: 4, rise: 0.001,
    noise: { level: 0.14, lowHz: 1500, highHz: 5000, sec: 0.007 },
    knock: { level: 0.38, hz: 85, sec: 0.025 },
    clank: { level: 0.3, fromHz: 1100, toHz: 5500, sec: 0.026 },
  },
  pop: {
    at: 0.12, pickup: 0.12, tilt: 0.85, softHz: 2900, fade: 0.36, fadeHigh: 4, rise: 0.0008,
    noise: { level: 0.15, lowHz: 1800, highHz: 6000, sec: 0.006 },
    knock: { level: 0.2, hz: 130, sec: 0.02 },
    clank: { level: 0.3, fromHz: 1500, toHz: 7000, sec: 0.03 },
  },
  // Hammered, pulled or slid into: the same string, already moving.
  legato: {
    at: 0.3, pickup: 0.14, tilt: 1.25, softHz: 800, fade: 0.34, fadeHigh: 4, rise: 0.012,
    noise: { level: 0, lowHz: 300, highHz: 1800, sec: 0.01 },
    knock: { level: 0, hz: 85, sec: 0.03 },
    clank: { level: 0, fromHz: 0, toHz: 0, sec: 1 },
  },
};

/** The body's loudness (RMS over its first quarter second), whatever the stroke. */
export const BODY_LEVEL = 0.2;
const ATTACK_SEC = 0.16;
/** Below this a fading overtone is not worth computing. */
const SILENT = 2e-4;

export function renderBassNote(stroke: Stroke, midi: number, seconds: number, sampleRate: number): BassNote {
  if (stroke === "dead") return deadNote(sampleRate);
  const m = STROKES[stroke];
  const f0 = 440 * 2 ** ((midi - 69) / 12);
  const body = new Float32Array(Math.max(1, Math.ceil(seconds * sampleRate)));
  const top = Math.min(9000, sampleRate * 0.42);

  for (let h = 1; ; h++) {
    const f = overtoneHz(f0, h);
    if (f > top) break;
    const amp = overtoneLevel(m, h, f);
    if (amp < SILENT) continue;
    addOvertone(body, f, amp, fading(m, f), sampleRate);
    // A string also swings up and down, a hair out of tune with itself. The slow
    // beating between the two is what stops a held note sounding like an organ.
    if (h <= 10) addOvertone(body, f + 0.35 + 0.06 * h, amp * 0.14, fading(m, f) * 0.7, sampleRate);
  }

  const window = body.subarray(0, Math.min(body.length, Math.round(0.25 * sampleRate)));
  const gain = BODY_LEVEL / (rms(window) || 1);
  const rise = Math.max(1, Math.round(m.rise * sampleRate));
  for (let i = 0; i < body.length; i++) body[i] *= gain * Math.min(1, i / rise);
  fadeEnd(body, sampleRate);

  const attack = new Float32Array(Math.ceil(ATTACK_SEC * sampleRate));
  if (m.clank.level > 0) {
    for (let h = 1; ; h++) {
      const f = overtoneHz(f0, h);
      if (f > Math.min(m.clank.toHz, top)) break;
      if (f < m.clank.fromHz) continue;
      // Uneven on purpose: a rattle is not a chord.
      const uneven = 0.4 + 0.6 * Math.abs(Math.sin(h * 2.4));
      addOvertone(attack, f, uneven, 1 / m.clank.sec, sampleRate, h * 1.7);
    }
    scaleTo(attack, m.clank.level);
  }
  addNoise(attack, m.noise, sampleRate);
  addKnock(attack, m.knock, sampleRate);
  fadeEnd(attack, sampleRate);
  return { body, attack };
}

/** High overtones die faster than their pitch alone would suggest. */
function fading(m: StrokeModel, f: number): number {
  return m.fade + m.fadeHigh * (f / 1000) ** 1.4;
}

/** Stiff strings ring slightly sharp of exact multiples, more so higher up. */
function overtoneHz(f0: number, h: number): number {
  return f0 * h * Math.sqrt(1 + 0.00009 * h * h);
}

function overtoneLevel(m: StrokeModel, h: number, f: number): number {
  const struck = Math.abs(Math.sin(Math.PI * h * m.at));
  // Real hands and pickups have width, so no overtone is ever fully silent.
  const heard = 0.15 + 0.85 * Math.abs(Math.sin(Math.PI * h * m.pickup));
  const smooth = 1 / (1 + (f / m.softHz) ** 4) ** 0.5;
  // Pickups give up some of the very lowest sound.
  const low = f / Math.hypot(f, 60);
  return ((0.12 + 0.88 * struck) * heard * smooth * low) / h ** m.tilt;
}

/** A fading sine, stopped once inaudible. Two multiplications a sample. */
function addOvertone(out: Float32Array, hz: number, amp: number, fade: number, sr: number, phase = 0): void {
  const n = Math.min(out.length, Math.ceil((Math.log(amp / SILENT) / fade) * sr));
  const w = (2 * Math.PI * hz) / sr;
  const r = Math.exp(-fade / sr);
  const c = 2 * r * Math.cos(w);
  const rr = r * r;
  let y2 = (amp * Math.sin(phase - w)) / r;
  let y1 = amp * Math.sin(phase);
  for (let i = 0; i < n; i++) {
    out[i] += y1;
    const y = c * y1 - rr * y2;
    y2 = y1;
    y1 = y;
  }
}

/** The same "random" noise every time, so a note renders the same everywhere. */
function noiseSource(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2147483648 - 1;
  };
}

function addNoise(out: Float32Array, m: StrokeModel["noise"], sr: number): void {
  if (m.level <= 0) return;
  const next = noiseSource(7919);
  const kLow = 1 - Math.exp((-2 * Math.PI * m.lowHz) / sr);
  const kHigh = 1 - Math.exp((-2 * Math.PI * m.highHz) / sr);
  const burst = new Float32Array(Math.min(out.length, Math.ceil(m.sec * 7 * sr)));
  let low = 0;
  let high = 0;
  for (let i = 0; i < burst.length; i++) {
    high += kHigh * (next() - high);
    low += kLow * (high - low);
    burst[i] = (high - low) * Math.exp(-i / (m.sec * sr)) * Math.min(1, i / (0.0005 * sr));
  }
  scaleTo(burst, m.level);
  for (let i = 0; i < burst.length; i++) out[i] += burst[i];
}

/** The thumb or finger landing: a low thump that drops in pitch. */
function addKnock(out: Float32Array, m: StrokeModel["knock"], sr: number): void {
  if (m.level <= 0) return;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    phase += (2 * Math.PI * m.hz * (1 + 0.8 * Math.exp(-t / 0.012))) / sr;
    out[i] += m.level * Math.exp(-t / m.sec) * Math.min(1, t / 0.0015) * Math.sin(phase);
  }
}

/**
 * A muted (x) note: a thump and a click with no pitch to find on the neck. It is
 * all attack; the body is empty.
 */
function deadNote(sr: number): BassNote {
  const attack = new Float32Array(Math.ceil(0.12 * sr));
  // Overtones of no note in particular, choked by the hand.
  for (const [hz, amp, sec] of [[97, 0.3, 0.02], [231, 0.2, 0.014], [417, 0.13, 0.01], [903, 0.09, 0.007]]) {
    addOvertone(attack, hz, amp, 1 / sec, sr);
  }
  addNoise(attack, { level: 0.22, lowHz: 700, highHz: 4200, sec: 0.007 }, sr);
  addKnock(attack, { level: 0.35, hz: 70, sec: 0.022 }, sr);
  fadeEnd(attack, sr);
  return { body: new Float32Array(1), attack };
}

function rms(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, x.length));
}

function scaleTo(x: Float32Array, peak: number): void {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
}

/** Ends at exactly zero, so a buffer that runs out never clicks. */
function fadeEnd(x: Float32Array, sr: number): void {
  const n = Math.min(x.length, Math.round(0.02 * sr));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
}

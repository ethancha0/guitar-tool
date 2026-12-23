/**
 * Pluck and pitch detection for a bass guitar signal. Pure, framework-free and
 * fed with raw mono samples, so it runs unchanged inside tests, an
 * AudioWorklet message handler, or the main thread.
 *
 *   - Onsets: spectral flux. A pluck puts new energy in many bands at once,
 *     while a ringing string, a note swelling after its attack and two notes
 *     beating against each other don't, which is what fooled the loudness-based
 *     detector this replaced. An attack is confirmed about 25 ms after it
 *     happens, but carries its own time.
 *   - Pitch: YIN on a decimated copy, using only sound from after the attack,
 *     voted over several readings. A low E has a 24 ms period, so naming the
 *     note takes 60-120 ms. A pluck whose readings don't agree is never
 *     reported as some note: it goes to `onUnclear` instead.
 *   - Legato: a lasting change of pitch with no attack is a "change". Octaves
 *     and other overtones of the note already sounding are not changes: that is
 *     the same string fading.
 *
 * Measured against sampled basses with known notes; see docs/ai-coach.md before
 * changing a threshold.
 */

import { RealFft } from "./fft";

export interface PluckEvent {
  /** Onset time, in the same clock as the `time` passed to `process`, seconds. */
  time: number;
  /** MIDI note number (nearest semitone). */
  midi: number;
  /** Deviation from `midi` in cents, -50..50. */
  cents: number;
  freq: number;
  /** "pluck" = a new attack; "change" = stable pitch change with no new attack. */
  kind: "pluck" | "change";
}

export interface PitchReading {
  time: number;
  freq: number;
  midi: number;
  cents: number;
}

export interface DetectorOptions {
  sampleRate: number;
  /** Lowest fundamental to find, Hz. Low B is 30.9. */
  minFreq?: number;
  maxFreq?: number;
  /** Peak level below which nothing counts as playing. */
  gate?: number;
  /** An attack was heard at `time` (onset clock), before its pitch is known. */
  onOnset?: (time: number) => void;
  /** A pluck at `time` whose pitch could not be named (cut off, or never clear). */
  onUnclear?: (time: number) => void;
}

const HOP = 256;
const TARGET_RATE = 12000;
const YIN_THRESHOLD = 0.25;
const OCTAVE_SLACK = 0.12;
/** How long after an onset a pitch is waited for before the pluck is called unclear. */
export const GIVE_UP_SEC = 0.35;

export function freqToMidi(freq: number): { midi: number; cents: number } {
  const exact = 69 + 12 * Math.log2(freq / 440);
  const midi = Math.round(exact);
  return { midi, cents: Math.round((exact - midi) * 100) };
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * YIN fundamental frequency of `x` (cumulative-mean-normalised difference with
 * parabolic interpolation). Returns null when no clear period is found.
 */
export function yinPitch(
  x: Float32Array,
  sampleRate: number,
  minFreq: number,
  maxFreq: number,
  threshold = YIN_THRESHOLD,
): { freq: number; clarity: number } | null {
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.ceil(sampleRate / minFreq);
  const w = x.length - maxTau;
  if (w < maxTau / 2 || w < 16) return null;

  const cmnd = new Float32Array(maxTau + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    let d = 0;
    for (let j = 0; j < w; j++) {
      const diff = x[j] - x[j + tau];
      d += diff * diff;
    }
    running += d;
    cmnd[tau] = running > 0 ? (d * tau) / running : 1;
  }

  // The shortest period that fits nearly as well as the best one. Taking the
  // first dip under the threshold instead reads a rough attack an octave low.
  let lowest = Infinity;
  for (let t = minTau; t < maxTau; t++) lowest = Math.min(lowest, cmnd[t]);
  if (lowest >= threshold) return null;
  const good = lowest + OCTAVE_SLACK;
  let tau = -1;
  for (let t = minTau; t < maxTau; t++) {
    if (cmnd[t] <= good) {
      while (t + 1 < maxTau && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;

  let refined = tau;
  if (tau > 1 && tau < maxTau) {
    const a = cmnd[tau - 1];
    const b = cmnd[tau];
    const c = cmnd[tau + 1];
    const denom = a - 2 * b + c;
    if (Math.abs(denom) > 1e-12) refined = tau + (a - c) / (2 * denom);
  }
  return { freq: sampleRate / refined, clarity: 1 - cmnd[tau] };
}

/** Spectral flux settings, tuned on the rendered basses. */
const FLUX = {
  frame: 1024,
  bands: 36,
  loHz: 60,
  hiHz: 9000,
  /** Compare with this many hops back, so a slow attack still shows... */
  lag: 2,
  /**
   * ...and with the loudest of this many before that. The frame is shorter than
   * a low string's period, so its level ripples; an attack has to beat the
   * ripple. Set from the note that is sounding, or `ripple` until it is named:
   * longer hides fast repeats, shorter hears one low note as many.
   */
  ripple: 5,
  minRipple: 3,
  /** Magnitudes under this share of the recent peak are treated as noise. */
  floorShare: 0.02,
  /** An attack must rise this far above the recent flux... */
  delta: 0.025,
  ratio: 2.2,
  /** ...and be the highest for this many hops either side. */
  peakHops: 2,
  history: 24,
} as const;
/** Two attacks closer than this are one, whose time is the stronger one's. */
const MIN_GAP_SEC = 0.045;
/** An attack this much stronger than one just before it replaces it: a finger landing, then the pluck. */
const SUPERSEDE_RATIO = 1.3;
const SUPERSEDE_SEC = 0.08;
/** Pitch readings start this long after the onset, past the click of the attack. */
const SKIP_ATTACK_SEC = 0.012;
/** Votes a name needs, and its share of all of them. */
const NAME_VOTES = 3;
const NAME_SHARE = 0.6;
/** Pitch moving more than this over four readings hasn't settled yet. */
const SETTLED_CENTS = 6;
/** Readings kept for the vote: the newest ones, once the pitch has settled. */
const VOTES_KEPT = 8;
/** This soon after a pluck, a half-step change is the note settling, not legato. */
const SETTLE_SEC = 0.18;
/** Readings in a row before a new pitch counts as legato. */
const CHANGE_COUNT = 6;

interface Pending {
  time: number;
  strength: number;
  /** Peak level right after it, and whether it made the sound louder. */
  after: number;
  sounded: boolean;
  /** `decTotal` at the onset. */
  since: number;
  votes: Array<{ midi: number; cents: number; freq: number; clarity: number }>;
}

export class PluckDetector {
  private readonly sr: number;
  private readonly decim: number;
  private readonly decRate: number;
  private readonly minFreq: number;
  private readonly maxFreq: number;
  private readonly gate: number;
  private readonly lpAlpha: number;
  private readonly maxTau: number;
  private readonly onOnset?: (time: number) => void;
  private readonly onUnclear?: (time: number) => void;

  // Raw history: enough to look back over an attack once it is confirmed.
  private readonly raw = new Float32Array(FLUX.frame * 4);
  private rawTotal = 0;
  private readonly frame = new Float32Array(FLUX.frame);
  private readonly fft = new RealFft(FLUX.frame);
  private readonly bandEdges: number[] = [];
  /** Compressed band levels of recent hops, newest last. */
  private bandHist: Float32Array[] = [];
  /** Linear band levels, for the running peak. */
  private refPeak = 0;
  private flux: Array<{ v: number; time: number; total: number }> = [];

  private lp1 = 0;
  private lp2 = 0;
  private decAcc = 0;
  private decAccN = 0;
  private readonly dec: Float32Array;
  private decTotal = 0;
  private hopN = 0;
  private hopPeak = 0;
  private readonly peaks: number[] = [];
  private lastDecTime = 0;

  private lastOnset = -Infinity;
  private pending: Pending | null = null;
  private current: { midi: number; since: number; peak: number } | null = null;
  private changeCand: { midi: number; count: number; time: number } | null = null;
  private tick = 0;

  /** Peak level over the last few hops, 0..1-ish. */
  level = 0;
  /** Latest confident pitch, cleared once the note dies away. */
  reading: PitchReading | null = null;

  constructor(opts: DetectorOptions) {
    this.sr = opts.sampleRate;
    this.decim = Math.max(1, Math.round(this.sr / TARGET_RATE));
    this.decRate = this.sr / this.decim;
    this.minFreq = opts.minFreq ?? 30;
    this.maxFreq = opts.maxFreq ?? 500;
    this.gate = opts.gate ?? 0.012;
    this.onOnset = opts.onOnset;
    this.onUnclear = opts.onUnclear;
    this.lpAlpha = 1 - Math.exp((-2 * Math.PI * 1200) / this.sr);
    this.maxTau = Math.ceil(this.decRate / this.minFreq);
    this.dec = new Float32Array(Math.ceil(this.decRate));
    const hzPerBin = this.sr / FLUX.frame;
    let last = 0;
    for (let b = 0; b <= FLUX.bands; b++) {
      const hz = FLUX.loHz * (FLUX.hiHz / FLUX.loHz) ** (b / FLUX.bands);
      last = Math.max(last + 1, Math.round(hz / hzPerBin));
      this.bandEdges.push(Math.min(last, FLUX.frame / 2 - 1));
    }
  }

  /** Forget everything, e.g. when the input device changes. */
  reset(): void {
    this.raw.fill(0);
    this.dec.fill(0);
    this.rawTotal = this.decTotal = this.decAcc = this.decAccN = 0;
    this.lp1 = this.lp2 = this.hopN = this.hopPeak = this.refPeak = 0;
    this.bandHist = [];
    this.flux = [];
    this.peaks.length = 0;
    this.lastOnset = -Infinity;
    this.pending = null;
    this.current = null;
    this.changeCand = null;
    this.level = 0;
    this.reading = null;
  }

  /**
   * Feed samples. `time` is the clock time of `samples[0]`, seconds. Returns the
   * plucks completed by this call (usually none).
   */
  process(samples: Float32Array, time: number): PluckEvent[] {
    const out: PluckEvent[] = [];
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      this.raw[this.rawTotal++ % this.raw.length] = x;
      this.hopPeak = Math.max(this.hopPeak, Math.abs(x));
      this.lp1 += this.lpAlpha * (x - this.lp1);
      this.lp2 += this.lpAlpha * (this.lp1 - this.lp2);
      this.decAcc += this.lp2;
      if (++this.decAccN === this.decim) {
        this.dec[this.decTotal++ % this.dec.length] = this.decAcc / this.decim;
        this.lastDecTime = time + (i + 1) / this.sr;
        this.decAcc = this.decAccN = 0;
      }
      if (++this.hopN === HOP) {
        this.onHop(out, time + (i + 1) / this.sr);
        this.hopN = this.hopPeak = 0;
      }
    }
    return out;
  }

  /** `t`: clock time just after this hop's last sample. */
  private onHop(out: PluckEvent[], t: number): void {
    this.peaks.push(this.hopPeak);
    if (this.peaks.length > 6) this.peaks.shift();
    this.level = Math.max(...this.peaks);

    this.flux.push({ v: this.nextFlux(), time: t, total: this.rawTotal });
    if (this.flux.length > FLUX.history + 2 * FLUX.peakHops + 1) this.flux.shift();
    this.pickOnset(t, out);

    this.tick++;
    if (this.pending) this.tryName(out, t);
    else if (this.level < this.gate * 0.6) {
      this.current = null;
      this.reading = null;
      this.changeCand = null;
    } else if (this.current && this.tick % 2 === 0) this.watchForChange(out, t);
  }

  /** How much new energy this hop brought, averaged over the bands, 0..~2. */
  private nextFlux(): number {
    const n = this.raw.length;
    const from = this.rawTotal - FLUX.frame;
    for (let i = 0; i < FLUX.frame; i++) this.frame[i] = from + i < 0 ? 0 : this.raw[(from + i) % n];
    const mags = this.fft.magnitudes(this.frame);
    const lin = new Float32Array(FLUX.bands);
    let top = 0;
    for (let b = 0; b < FLUX.bands; b++) {
      let m = 0;
      for (let k = this.bandEdges[b]; k < this.bandEdges[b + 1]; k++) m = Math.max(m, mags[k]);
      lin[b] = m;
      top = Math.max(top, m);
    }
    // Compression relative to how loud the playing has been, so gain doesn't matter.
    this.refPeak = Math.max(top, this.refPeak * 0.9985, this.gate * 0.5);
    const eps = this.refPeak * FLUX.floorShare;
    const cur = lin.map((m) => Math.log10(1 + m / eps));
    const hist = this.bandHist;
    const ready = hist.length >= FLUX.lag;
    const old = new Float32Array(FLUX.bands);
    const period = this.reading && this.current ? this.sr / this.reading.freq / HOP : null;
    const ripple = period === null ? FLUX.ripple : Math.max(FLUX.minRipple, Math.ceil(period) - 1);
    for (let h = Math.max(0, hist.length - FLUX.lag - ripple + 1); h <= hist.length - FLUX.lag; h++) for (let b = 0; b < FLUX.bands; b++) old[b] = Math.max(old[b], hist[h][b]);
    hist.push(cur);
    if (hist.length > FLUX.lag + 8) hist.shift();
    if (!ready) return 0;
    let sum = 0;
    for (let b = 0; b < FLUX.bands; b++) {
      // The highest neighbour a moment ago: a pitch wobbling between bands isn't new energy.
      const before = Math.max(old[b], old[b - 1] ?? 0, old[b + 1] ?? 0);
      sum += Math.max(0, cur[b] - before);
    }
    return sum / FLUX.bands;
  }

  private pickOnset(now: number, out: PluckEvent[]): void {
    const w = FLUX.peakHops;
    const i = this.flux.length - 1 - w;
    if (i < w) return;
    const c = this.flux[i];
    for (let k = i - w; k <= i + w; k++) if (k !== i && (this.flux[k].v > c.v || (this.flux[k].v === c.v && k < i))) return;
    if (this.level < this.gate) return;
    const recent = this.flux.slice(0, Math.max(1, i - w)).map((f) => f.v).sort((a, b) => a - b);
    const typical = recent[recent.length >> 1];
    if (c.v < typical * FLUX.ratio + FLUX.delta) return;

    const time = this.refineOnset(c.total, now);
    const { before, after } = this.levelsAround(time, now);
    // A hand stopping the string makes a small click too, but the sound drops after it.
    if (after < before * 0.3) return;
    const gap = time - this.lastOnset;
    const old = this.pending;
    const touch =
      old !== null &&
      (c.v > old.strength * SUPERSEDE_RATIO || after > old.after * 2.5 || (!old.sounded && after > before * 1.4));
    const fresh: Pending = { time, strength: c.v, after, sounded: after > before * 1.25, since: this.decAt(time), votes: [] };
    if (gap < SUPERSEDE_SEC && touch) {
      // The finger landing on the string came first; this is the pluck itself.
      this.pending = fresh;
      this.lastOnset = time;
      return;
    }
    if (gap < MIN_GAP_SEC) return;
    // Cut off by the next note: name it from what there was.
    if (this.pending) this.settle(out, true);
    this.lastOnset = time;
    this.changeCand = null;
    this.pending = fresh;
    this.onOnset?.(time);
  }

  /** Peak level just before an attack and just after it. */
  private levelsAround(time: number, now: number): { before: number; after: number } {
    const n = this.raw.length;
    const at = this.rawTotal - Math.round((now - time) * this.sr);
    const peak = (from: number, to: number) => {
      let m = 0;
      for (let k = Math.max(0, from, this.rawTotal - n); k < Math.min(to, this.rawTotal); k++) m = Math.max(m, Math.abs(this.raw[k % n]));
      return m;
    };
    return {
      before: peak(at - Math.round(0.035 * this.sr), at - Math.round(0.004 * this.sr)),
      after: peak(at + Math.round(0.004 * this.sr), this.rawTotal),
    };
  }

  /** `decTotal` as it was at clock time `t`. */
  private decAt(t: number): number {
    return Math.round(this.decTotal - (this.lastDecTime - t) * this.decRate);
  }

  /** Where in the attack's frame the sound starts to rise steeply. */
  private refineOnset(total: number, now: number): number {
    const block = 64;
    const n = this.raw.length;
    const from = Math.max(1, total - FLUX.frame - 256);
    const levels: number[] = [];
    for (let s = from; s + block <= total; s += block) {
      let e = 0;
      for (let k = 0; k < block; k++) {
        const d = this.raw[(s + k) % n] - this.raw[(s + k - 1) % n];
        e += d * d;
      }
      levels.push(Math.sqrt(e / block));
    }
    const base = [...levels.slice(0, 6)].sort((a, b) => a - b)[3] ?? 0;
    const peak = Math.max(...levels);
    const want = base + (peak - base) * 0.25;
    let at = levels.findIndex((v, k) => k >= 1 && v >= want);
    if (at < 0) at = 0;
    return now - (this.rawTotal - (from + at * block)) / this.sr;
  }

  /** One pitch reading over the decimated samples [from, to). */
  private pitch(from: number, to: number): { freq: number; midi: number; cents: number; clarity: number } | null {
    const n = this.dec.length;
    const a = Math.max(from, this.decTotal - n, 0);
    const x = new Float32Array(Math.max(0, to - a));
    for (let i = 0; i < x.length; i++) x[i] = this.dec[(a + i) % n];
    // A short stretch can't hold two periods of the lowest notes; look for what it can hold.
    const lowest = Math.max(this.minFreq, this.decRate / (x.length * 0.55));
    const p = yinPitch(x, this.decRate, lowest, this.maxFreq);
    if (!p) return null;
    return { freq: p.freq, clarity: p.clarity, ...freqToMidi(p.freq) };
  }

  private tryName(out: PluckEvent[], t: number): void {
    const p = this.pending!;
    const start = p.since + Math.round(SKIP_ATTACK_SEC * this.decRate);
    const have = this.decTotal - start;
    if (have < this.decRate * 0.045) return;
    const r = this.pitch(Math.max(start, this.decTotal - Math.round(this.decRate * 0.1)), this.decTotal);
    // Early readings can't see the lowest notes at all, so one that says nothing means nothing.
    if (r) {
      p.votes.push(r);
      if (p.votes.length > VOTES_KEPT) p.votes.shift();
      this.reading = { time: t, freq: r.freq, midi: r.midi, cents: r.cents };
    }
    if (have >= this.maxTau * 2 && this.settle(out, false)) return;
    if (t - p.time > GIVE_UP_SEC) this.settle(out, true);
  }

  /** Names the pending pluck when its readings agree. `last`: no more are coming. */
  private settle(out: PluckEvent[], last: boolean): boolean {
    const p = this.pending!;
    const weight = new Map<number, number>();
    let all = 0;
    p.votes.forEach((v) => {
      weight.set(v.midi, (weight.get(v.midi) ?? 0) + v.clarity);
      all += v.clarity;
    });
    let best: number | null = null;
    for (const [m, w] of weight) if (best === null || w > weight.get(best)!) best = m;
    const mine = p.votes.filter((v) => v.midi === best);
    let enough = mine.length >= (last ? 2 : NAME_VOTES) && weight.get(best!)! >= all * NAME_SHARE;
    // A hard slap starts sharp and falls into tune: wait for it to stop moving.
    const n = p.votes.length;
    if (!last && enough) {
      const newest = p.votes[n - 1];
      const moved = Math.abs(1200 * Math.log2(newest.freq / p.votes[0].freq));
      const settling = moved > SETTLED_CENTS && moved < 100;
      // Near the line between two notes, give it longer: which one matters.
      const between = Math.abs(newest.cents) >= 22;
      if (n < 4 || ((settling || between) && this.decTotal - p.since < this.decRate * SETTLE_SEC)) enough = false;
    }
    // Cut short while still between two notes: saying which would be a guess.
    if (last && mine.length && Math.abs(mine[mine.length - 1].cents) > 38) enough = false;
    if (best !== null && enough) {
      const v = mine[mine.length - 1];
      out.push({ time: p.time, midi: best, cents: v.cents, freq: v.freq, kind: "pluck" });
      this.current = { midi: best, since: p.time, peak: this.level };
      this.pending = null;
      return true;
    }
    if (last) {
      this.onUnclear?.(p.time);
      this.pending = null;
    }
    return false;
  }

  private watchForChange(out: PluckEvent[], t: number): void {
    const cur = this.current!;
    cur.peak = Math.max(cur.peak, this.level);
    const r = this.pitch(this.decTotal - this.maxTau * 2, this.decTotal);
    if (!r) return;
    this.reading = { time: t, freq: r.freq, midi: r.midi, cents: r.cents };
    // A dying note, or one of its overtones, isn't a new one.
    if (r.midi === cur.midi || sameString(r.midi, cur.midi) || r.clarity < 0.88 || this.level < cur.peak * 0.12) {
      if (r.midi === cur.midi) this.changeCand = null;
      return;
    }
    if (t - cur.since < SETTLE_SEC && Math.abs(r.midi - cur.midi) === 1) {
      cur.midi = r.midi;
      return;
    }
    if (this.changeCand?.midi === r.midi) this.changeCand.count++;
    else this.changeCand = { midi: r.midi, count: 1, time: t - (this.maxTau * 1) / this.decRate };
    if (this.changeCand.count < CHANGE_COUNT) return;
    out.push({ time: this.changeCand.time, midi: r.midi, cents: r.cents, freq: r.freq, kind: "change" });
    this.current = { midi: r.midi, since: t, peak: this.level };
    this.changeCand = null;
  }
}

/** Pitches a fading note can be misread as: octaves and the overtones just above them. */
function sameString(a: number, b: number): boolean {
  const d = Math.abs(a - b);
  return d % 12 === 0 || d === 19 || d === 28 || d === 31;
}

/**
 * Pluck and pitch detection for a bass guitar signal. Pure, framework-free and
 * fed with raw mono samples, so it runs unchanged inside tests, an
 * AudioWorklet message handler, or the main thread.
 *
 * Two jobs:
 *   - Onsets: energy rising sharply over a short running minimum, above an
 *     adaptive noise floor. The onset time is what gets scored, so it never
 *     waits for the pitch.
 *   - Pitch: YIN on a decimated copy of the signal. A low E has a 24 ms period,
 *     so naming the note takes roughly 50-90 ms after the onset; the event is
 *     emitted late but carries the onset's timestamp. Unclear pitch is never
 *     reported as a wrong note: the pluck is passed to `onUnclear` instead.
 *
 * `onOnset` fires the moment an attack is heard, for callers that only care
 * about timing.
 *
 * Hammer-ons and slides have no energy spike, so after a pluck the detector
 * also watches for a stable change of pitch.
 */

export interface PluckEvent {
  /** Onset time, in the same clock as the `time` passed to `process`, seconds. */
  time: number;
  /** MIDI note number (nearest semitone). */
  midi: number;
  /** Deviation from `midi` in cents, -50..50. */
  cents: number;
  freq: number;
  /** "pluck" = energy onset; "change" = stable pitch change with no new attack. */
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
  /** Absolute RMS below which nothing counts as playing. */
  gate?: number;
  /** An attack was heard at `time` (onset clock), before its pitch is known. */
  onOnset?: (time: number) => void;
  /** A pluck at `time` whose pitch could not be named (cut off, or never clear). */
  onUnclear?: (time: number) => void;
}

const HOP = 256;
const TARGET_RATE = 12000;
const YIN_THRESHOLD = 0.2;
const ONSET_RATIO = 1.7;
/** Peak-hold span, hops. Must cover a good part of a 30 Hz period (33 ms). */
const HOLD_HOPS = 6;
const BASELINE_HOPS = 12;
/**
 * The old 60 ms refractory period made dense picked runs physically
 * undetectable. Keep a much shorter minimum interval to reject duplicate
 * peaks from one attack, then require a fresh transient for close re-triggers:
 * a click sharper than anything in the string's last period. Loudness alone
 * cannot tell, since the crests of one low ringing string (or of hum beating
 * against it) rise and fall on their own.
 */
const MIN_RETRIGGER_SEC = 0.03;
const FAST_RETRIGGER_SEC = 0.12;
const FAST_RETRIGGER_RATIO = 1.5;
/**
 * The noise floor may only rise when nothing has been struck for a while, and
 * never past `MAX_FLOOR`. Notes that ring into each other leave no silence, so
 * a floor free to follow them climbs to the level of the playing itself and the
 * gate (four times the floor) then shuts out every later pluck.
 */
const FLOOR_RISE_AFTER_SEC = 1.5;
const MAX_FLOOR = 0.006;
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

  let tau = -1;
  for (let t = minTau; t < maxTau; t++) {
    if (cmnd[t] < threshold) {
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

export class PluckDetector {
  private readonly sr: number;
  private readonly decim: number;
  private readonly decRate: number;
  private readonly minFreq: number;
  private readonly maxFreq: number;
  private readonly gateAbs: number;
  private readonly lpAlpha: number;
  private readonly winLen: number;
  private readonly onOnset?: (time: number) => void;
  private readonly onUnclear?: (time: number) => void;

  // Raw-domain state
  private lp = 0;
  private hopSum = 0;
  private hopPeak = 0;
  private hopN = 0;
  private hopStart = 0;
  private decAcc = 0;
  private decAccN = 0;

  // Decimated history (linear buffer, shifted when full)
  private readonly dec: Float32Array;
  private decLen = 0;
  /** Total decimated samples ever pushed; unlike `decLen` it never shifts. */
  private decTotal = 0;
  private lastDecTime = 0;
  private readonly scratch: Float32Array;

  // Envelope state
  private readonly peaks: number[] = [];
  private readonly envHist: number[] = [];
  private floor = 0;
  private lastOnset = -Infinity;
  /**
   * Third-steepest sample-to-sample step in this hop: how sharp its attack is.
   * A pluck is a burst of steep steps; a lone one is a dropout or a glitch.
   */
  private hopEdge = 0;
  private edge1 = 0;
  private edge2 = 0;
  private lastSample = 0;
  /** `hopEdge` of the hops before this one, one period's worth. */
  private readonly recentEdges: number[] = [];
  private readonly periodHops: number;

  // Pitch state
  private pending: { time: number; since: number; candidate: number | null; agree: number } | null =
    null;
  private current: { midi: number } | null = null;
  private changeCand: { midi: number; count: number; time: number } | null = null;
  private analysisTick = 0;

  /** Most recent hop RMS, 0..1-ish. */
  level = 0;
  /** Latest confident pitch, cleared once the note dies away. */
  reading: PitchReading | null = null;

  constructor(opts: DetectorOptions) {
    this.sr = opts.sampleRate;
    this.decim = Math.max(1, Math.round(this.sr / TARGET_RATE));
    this.decRate = this.sr / this.decim;
    this.minFreq = opts.minFreq ?? 30;
    this.maxFreq = opts.maxFreq ?? 500;
    this.periodHops = Math.ceil(this.sr / this.minFreq / HOP);
    this.gateAbs = opts.gate ?? 0.012;
    this.onOnset = opts.onOnset;
    this.onUnclear = opts.onUnclear;
    this.lpAlpha = 1 - Math.exp((-2 * Math.PI * 1000) / this.sr);
    const maxTau = Math.ceil(this.decRate / this.minFreq);
    this.winLen = Math.max(640, maxTau * 2) + maxTau;
    this.dec = new Float32Array(this.winLen * 4);
    this.scratch = new Float32Array(this.winLen);
  }

  /** Forget everything, e.g. when the input device changes. */
  reset(): void {
    this.lp = this.hopSum = this.hopPeak = this.hopN = this.decAcc = this.decAccN = 0;
    this.decLen = 0;
    this.decTotal = 0;
    this.peaks.length = 0;
    this.envHist.length = 0;
    this.floor = 0;
    this.lastOnset = -Infinity;
    this.recentEdges.length = 0;
    this.hopEdge = this.edge1 = this.edge2 = this.lastSample = 0;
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
      if (this.hopN === 0) this.hopStart = time + i / this.sr;
      this.hopSum += x;
      this.hopPeak = Math.max(this.hopPeak, Math.abs(x));
      const step = Math.abs(x - this.lastSample);
      if (step > this.edge1) {
        this.hopEdge = this.edge2;
        this.edge2 = this.edge1;
        this.edge1 = step;
      } else if (step > this.edge2) {
        this.hopEdge = this.edge2;
        this.edge2 = step;
      } else if (step > this.hopEdge) this.hopEdge = step;
      this.lastSample = x;
      this.hopN++;

      this.lp += this.lpAlpha * (x - this.lp);
      this.decAcc += this.lp;
      if (++this.decAccN === this.decim) {
        this.pushDecimated(this.decAcc / this.decim, time + (i + 1) / this.sr);
        this.decAcc = 0;
        this.decAccN = 0;
      }

      if (this.hopN === HOP) {
        this.onHop(out);
        this.hopSum = this.hopPeak = this.hopN = 0;
        this.hopEdge = this.edge1 = this.edge2 = 0;
      }
    }
    return out;
  }

  private pushDecimated(v: number, t: number): void {
    if (this.decLen === this.dec.length) {
      const keep = this.winLen * 2;
      this.dec.copyWithin(0, this.decLen - keep, this.decLen);
      this.decLen = keep;
    }
    this.dec[this.decLen++] = v;
    this.decTotal++;
    this.lastDecTime = t;
  }

  private onHop(out: PluckEvent[]): void {
    // A bass wave is slower than a hop, so a per-hop RMS flickers with phase.
    // Peak-hold over several hops gives a stable envelope that still jumps the
    // instant a string is struck.
    const hopPeak = this.hopPeak;
    this.peaks.push(hopPeak);
    if (this.peaks.length > HOLD_HOPS) this.peaks.shift();
    let env = 0;
    for (const p of this.peaks) env = Math.max(env, p);
    this.level = env;

    // Adaptive noise floor: falls quickly, rises very slowly and only at rest.
    if (env < this.floor) this.floor = this.floor * 0.8 + env * 0.2;
    else if (this.hopStart - this.lastOnset > FLOOR_RISE_AFTER_SEC) {
      this.floor = Math.min(MAX_FLOOR, this.floor + (env - this.floor) * 0.002);
    }
    const gate = Math.max(this.gateAbs, this.floor * 4);

    let baseline = Infinity;
    for (const e of this.envHist) baseline = Math.min(baseline, e);
    if (!Number.isFinite(baseline)) baseline = this.floor;
    baseline = Math.max(baseline, this.floor, 1e-5);
    this.envHist.push(env);
    if (this.envHist.length > BASELINE_HOPS) this.envHist.shift();
    const rms = env;

    const hopTime = this.hopStart;
    const sinceOnset = hopTime - this.lastOnset;
    // A rapidly re-picked string often never returns to the old baseline, so
    // `rms > baseline * ONSET_RATIO` alone misses it. The click of its attack
    // still stands out against the last period.
    const freshAttack = rms > baseline * ONSET_RATIO;
    const closeRetrigger =
      sinceOnset <= FAST_RETRIGGER_SEC &&
      this.hopEdge > Math.max(0, ...this.recentEdges) * FAST_RETRIGGER_RATIO;
    if (
      rms > gate &&
      ((freshAttack && hopPeak >= rms) || closeRetrigger) &&
      sinceOnset > MIN_RETRIGGER_SEC
    ) {
      this.lastOnset = hopTime;
      // Measure the next attack against this note, not the quiet before it,
      // which would let the same note's later crests count as attacks too.
      this.envHist.length = 0;
      this.envHist.push(env);
      // A new attack cut the previous one off before it was named.
      if (this.pending) this.onUnclear?.(this.pending.time);
      this.onOnset?.(hopTime);
      this.pending = { time: hopTime, since: this.decTotal, candidate: null, agree: 0 };
      this.changeCand = null;
    }
    this.recentEdges.push(this.hopEdge);
    if (this.recentEdges.length > this.periodHops) this.recentEdges.shift();

    if (rms < gate * 0.6 && !this.pending) {
      this.current = null;
      this.reading = null;
      this.changeCand = null;
      return;
    }

    this.analysisTick++;
    if (this.pending) this.tryName(out, hopTime);
    else if (this.current && this.analysisTick % 3 === 0) this.watchForChange(out, hopTime);
  }

  private analyse(): { freq: number; midi: number; cents: number } | null {
    if (this.decLen < this.winLen) return null;
    this.scratch.set(this.dec.subarray(this.decLen - this.winLen, this.decLen));
    const p = yinPitch(this.scratch, this.decRate, this.minFreq, this.maxFreq);
    if (!p) return null;
    const { midi, cents } = freqToMidi(p.freq);
    this.reading = { time: this.lastDecTime, freq: p.freq, midi, cents };
    return { freq: p.freq, midi, cents };
  }

  private tryName(out: PluckEvent[], hopTime: number): void {
    const p = this.pending!;
    if (hopTime - p.time > GIVE_UP_SEC) {
      this.onUnclear?.(p.time);
      this.pending = null;
      return;
    }
    // Wait until the analysis window is mostly after the onset.
    const since = this.decTotal - p.since;
    if (since < this.winLen * 0.6) return;
    if (this.analysisTick % 2 !== 0) return;
    const r = this.analyse();
    if (!r) {
      p.agree = 0;
      p.candidate = null;
      return;
    }
    if (r.midi === p.candidate) p.agree++;
    else {
      p.candidate = r.midi;
      p.agree = 1;
    }
    if (p.agree >= 2) {
      out.push({ time: p.time, midi: r.midi, cents: r.cents, freq: r.freq, kind: "pluck" });
      this.current = { midi: r.midi };
      this.pending = null;
    }
  }

  private watchForChange(out: PluckEvent[], hopTime: number): void {
    const r = this.analyse();
    if (!r || !this.current) return;
    if (r.midi === this.current.midi) {
      this.changeCand = null;
      return;
    }
    if (this.changeCand && this.changeCand.midi === r.midi) this.changeCand.count++;
    else this.changeCand = { midi: r.midi, count: 1, time: hopTime };
    if (this.changeCand.count >= 4) {
      out.push({
        time: this.changeCand.time,
        midi: r.midi,
        cents: r.cents,
        freq: r.freq,
        kind: "change",
      });
      this.current = { midi: r.midi };
      this.changeCand = null;
    }
  }
}

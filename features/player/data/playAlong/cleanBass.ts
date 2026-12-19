/**
 * The parts of Clean bass that built-in Web Audio nodes can't do well: a noise
 * gate, a loudness measure, and the final level and limit. Pure, so they can be
 * tested; `cleanBassRender.ts` runs them around the filters and compressor.
 * See docs/recorder-plan.md, step 4.
 *
 * Levels are relative to the take wherever they can be. Interface gain moves
 * everything up or down together, so a fixed "-50 dBFS" would gate a quiet DI
 * take's notes and let a hot mic take's hum through.
 */

export const dbToGain = (db: number) => 10 ** (db / 20);
export const gainToDb = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

export interface GateOptions {
  /** Opens this far below the take's peak, and closes a little further down. */
  openBelowPeakDb: number;
  closeBelowPeakDb: number;
  /** Never opens below this, so a silent take stays silent. */
  floorDb: number;
  attackSec: number;
  releaseSec: number;
  holdSec: number;
  /** Opens this early, so a pluck's attack is never cut. */
  lookaheadSec: number;
}

export const GATE: GateOptions = {
  openBelowPeakDb: 36,
  closeBelowPeakDb: 40,
  floorDb: -72,
  attackSec: 0.004,
  releaseSec: 0.12,
  holdSec: 0.05,
  // Longer than the attack, so the gate is fully open when the pluck lands.
  lookaheadSec: 0.005,
};

function peakOf(x: Float32Array): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    if (v > p) p = v;
  }
  return p;
}

/** Silences what is between notes: hum, buzz and handling noise. */
export function noiseGate(x: Float32Array, sampleRate: number, o: GateOptions = GATE): Float32Array {
  const out = new Float32Array(x.length);
  const peakDb = gainToDb(peakOf(x));
  if (!Number.isFinite(peakDb)) return out;
  const open = dbToGain(Math.max(o.floorDb, peakDb - o.openBelowPeakDb));
  const close = dbToGain(Math.max(o.floorDb - 6, peakDb - o.closeBelowPeakDb));
  // The level the gate listens to: instant up, about 20 ms down.
  const fall = Math.exp(-1 / (0.02 * sampleRate));
  const hold = Math.round(o.holdSec * sampleRate);
  const ahead = Math.round(o.lookaheadSec * sampleRate);
  const want = new Uint8Array(x.length);
  let env = 0;
  let isOpen = false;
  let held = 0;
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    env = v > env ? v : env * fall;
    if (env >= open) {
      isOpen = true;
      held = hold;
    } else if (isOpen && env < close) {
      if (held > 0) held -= 1;
      else isOpen = false;
    }
    want[i] = isOpen ? 1 : 0;
  }
  const up = 1 / Math.max(1, o.attackSec * sampleRate);
  const down = 1 / Math.max(1, o.releaseSec * sampleRate);
  let g = 0;
  for (let i = 0; i < x.length; i++) {
    const target = want[Math.min(x.length - 1, i + ahead)];
    g = target > g ? Math.min(target, g + up) : Math.max(target, g - down);
    out[i] = x[i] * g;
  }
  return out;
}

/**
 * How loud the playing is, in dB: the power of the 50 ms stretches within 30 dB
 * of the loudest, so silence between notes doesn't pull it down. Null for silence.
 */
export function playingLevelDb(x: Float32Array, sampleRate: number): number | null {
  const block = Math.max(1, Math.round(0.05 * sampleRate));
  const powers: number[] = [];
  for (let i = 0; i < x.length; i += block) {
    let sum = 0;
    const end = Math.min(x.length, i + block);
    for (let k = i; k < end; k++) sum += x[k] * x[k];
    powers.push(sum / (end - i));
  }
  const top = Math.max(0, ...powers);
  if (top <= 0) return null;
  const loud = powers.filter((p) => p >= top / 1000);
  const mean = loud.reduce((s, p) => s + p, 0) / loud.length;
  return 10 * Math.log10(mean);
}

export interface LevelOptions {
  targetDb: number;
  ceilingDb: number;
  /** Most a very quiet take is brought up by. */
  maxBoostDb: number;
  lookaheadSec: number;
  releaseSec: number;
}

export const LEVEL: LevelOptions = {
  targetDb: -16,
  ceilingDb: -1,
  maxBoostDb: 30,
  lookaheadSec: 0.005,
  releaseSec: 0.08,
};

/**
 * Brings the playing to the same level every take, then limits it so no sample
 * goes past the ceiling. The limiter sees peaks coming and turns down before
 * them, and lets go slowly, so it doesn't click or pump.
 */
export function levelAndLimit(x: Float32Array, sampleRate: number, o: LevelOptions = LEVEL): Float32Array {
  const level = playingLevelDb(x, sampleRate);
  const out = new Float32Array(x.length);
  if (level === null) return out;
  const gain = dbToGain(Math.min(o.maxBoostDb, o.targetDb - level));
  const ceiling = dbToGain(o.ceilingDb);
  const n = x.length;
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = Math.abs(x[i] * gain);
    need[i] = v > ceiling ? ceiling / v : 1;
  }
  // Backward: reach each peak's gain in time, ramping down over the lookahead.
  const ahead = Math.max(1, Math.round(o.lookaheadSec * sampleRate));
  const step = 1 / ahead;
  const g = new Float32Array(n);
  let next = 1;
  for (let i = n - 1; i >= 0; i--) {
    next = Math.min(need[i], next + step);
    g[i] = next;
  }
  // Forward: let go slowly.
  const rel = 1 - Math.exp(-1 / (o.releaseSec * sampleRate));
  let cur = 1;
  for (let i = 0; i < n; i++) {
    cur = g[i] < cur ? g[i] : cur + (g[i] - cur) * rel;
    const y = x[i] * gain * cur;
    out[i] = Math.max(-ceiling, Math.min(ceiling, y));
  }
  return out;
}

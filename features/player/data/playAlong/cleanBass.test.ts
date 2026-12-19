import { describe, expect, it } from "vitest";
import { dbToGain, gainToDb, levelAndLimit, noiseGate, playingLevelDb } from "./cleanBass";

const SR = 8000;

/** A plucked note: a 55 Hz tone that decays, `peak` loud, from `at` seconds. */
function pluck(x: Float32Array, at: number, peak: number, seconds = 0.6) {
  const from = Math.round(at * SR);
  for (let i = 0; i < seconds * SR && from + i < x.length; i++) {
    const t = i / SR;
    x[from + i] += peak * Math.exp(-t * 4) * Math.sin(2 * Math.PI * 55 * t);
  }
}
/** Mains hum under everything. */
function hum(x: Float32Array, level: number) {
  for (let i = 0; i < x.length; i++) x[i] += level * Math.sin((2 * Math.PI * 60 * i) / SR);
}
const rmsDb = (x: Float32Array, from: number, to: number) => {
  let s = 0;
  const a = Math.round(from * SR);
  const b = Math.round(to * SR);
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / (b - a) || 1e-20);
};
const peakDb = (x: Float32Array) => gainToDb(x.reduce((p, v) => Math.max(p, Math.abs(v)), 0));

describe("noiseGate", () => {
  it("silences hum between notes and keeps a soft note", () => {
    const x = new Float32Array(SR * 4);
    hum(x, 0.002); // about 44 dB under the loud note
    pluck(x, 0.5, 0.3);
    pluck(x, 2.5, 0.03); // 20 dB softer
    const y = noiseGate(x, SR);
    // Between the notes, once the first has died away.
    expect(rmsDb(y, 1.8, 2.4)).toBeLessThan(rmsDb(x, 1.8, 2.4) - 30);
    // The soft note comes through untouched at its start.
    expect(rmsDb(y, 2.5, 2.6)).toBeCloseTo(rmsDb(x, 2.5, 2.6), 0);
  });

  it("doesn't cut the start of a note", () => {
    const x = new Float32Array(SR);
    pluck(x, 0.5, 0.3);
    const y = noiseGate(x, SR);
    const at = Math.round(0.5 * SR) + 2;
    expect(y[at]).toBeCloseTo(x[at], 5);
  });

  it("leaves a silent take silent", () => {
    expect(noiseGate(new Float32Array(100), SR).every((v) => v === 0)).toBe(true);
  });
});

describe("playingLevelDb", () => {
  it("ignores the silence between notes", () => {
    const sparse = new Float32Array(SR * 4);
    pluck(sparse, 0.2, 0.3);
    const dense = new Float32Array(SR * 4);
    for (let t = 0.2; t < 4; t += 0.6) pluck(dense, t, 0.3);
    expect(Math.abs(playingLevelDb(sparse, SR)! - playingLevelDb(dense, SR)!)).toBeLessThan(3);
  });

  it("is null for silence", () => {
    expect(playingLevelDb(new Float32Array(SR), SR)).toBeNull();
  });
});

describe("levelAndLimit", () => {
  it("brings a quiet take and a loud take to the same level", () => {
    const quiet = new Float32Array(SR * 3);
    const loud = new Float32Array(SR * 3);
    for (let t = 0.1; t < 3; t += 0.5) {
      pluck(quiet, t, 0.02);
      pluck(loud, t, 0.5);
    }
    const a = playingLevelDb(levelAndLimit(quiet, SR), SR)!;
    const b = playingLevelDb(levelAndLimit(loud, SR), SR)!;
    expect(Math.abs(a - b)).toBeLessThan(1);
  });

  it("never lets a sample past the ceiling", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.2, 0.05);
    pluck(x, 1, 0.9, 0.2); // one much harder pluck
    const y = levelAndLimit(x, SR);
    expect(peakDb(y)).toBeLessThanOrEqual(-1 + 1e-6);
  });

  it("turns down before a peak rather than clipping it", () => {
    const x = new Float32Array(SR);
    pluck(x, 0.5, 0.9, 0.2);
    pluck(x, 0.1, 0.01, 0.3);
    const y = levelAndLimit(x, SR);
    const ceiling = dbToGain(-1);
    // Hard clipping would leave a run of samples sitting at the ceiling.
    let atCeiling = 0;
    for (const v of y) if (Math.abs(v) > ceiling * 0.9999) atCeiling += 1;
    expect(atCeiling).toBeLessThan(3);
  });
});

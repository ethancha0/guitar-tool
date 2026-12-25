import { describe, expect, it } from "vitest";
import { BODY_LEVEL, renderBassNote, type Stroke } from "./bassString";

const SR = 44100;
const PLAYED: Stroke[] = ["finger", "pick", "muted", "slap", "pop", "legato"];

const rms = (x: Float32Array, from: number, to: number) => {
  const s = x.subarray(Math.round(from * SR), Math.round(to * SR));
  return Math.sqrt(s.reduce((a, v) => a + v * v, 0) / s.length);
};

/** Strength of one pitch, by correlating with it. */
function level(x: Float32Array, hz: number, from: number, to: number): number {
  let re = 0;
  let im = 0;
  const a = Math.round(from * SR);
  const n = Math.round(to * SR) - a;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re += w * x[a + i] * Math.cos((2 * Math.PI * hz * i) / SR);
    im += w * x[a + i] * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (Math.hypot(re, im) * 4) / n;
}

/** How much of the change from sample to sample there is: a cheap brightness. */
const edge = (x: Float32Array, from: number, to: number) => {
  const d = new Float32Array(x.length);
  for (let i = 1; i < x.length; i++) d[i] = x[i] - x[i - 1];
  return rms(d, from, to) / rms(x, from, to);
};

const whole = (stroke: Stroke, midi: number) => {
  const { body, attack } = renderBassNote(stroke, midi, 1.5, SR);
  return body.map((v, i) => v + (attack[i] ?? 0));
};

describe("renderBassNote", () => {
  it.each(PLAYED)("%s sounds at the pitch asked for, on every string", (stroke) => {
    for (const midi of [28, 35, 43, 55]) {
      const { body } = renderBassNote(stroke, midi, 0.7, SR);
      const f = 440 * 2 ** ((midi - 69) / 12);
      // The note's own overtones, against the gaps a semitone and a half away.
      const on = level(body, f, 0.02, 0.5) + level(body, 2 * f, 0.02, 0.5);
      const off = level(body, f * 1.5, 0.02, 0.5) + level(body, f * 2.5, 0.02, 0.5);
      expect(on).toBeGreaterThan(off * 8);
    }
  });

  it.each(PLAYED)("%s is equally loud across the neck, never clips and ends silent", (stroke) => {
    for (const midi of [23, 28, 40, 55, 67]) {
      const { body, attack } = renderBassNote(stroke, midi, 0.7, SR);
      expect(rms(body, 0, 0.25)).toBeCloseTo(BODY_LEVEL, 1);
      for (const x of [body, attack]) {
        expect(x.every((v) => Number.isFinite(v) && Math.abs(v) < 1)).toBe(true);
        expect(Math.abs(x[x.length - 1])).toBe(0);
        // Starting away from zero would click on every note.
        expect(Math.abs(x[0])).toBeLessThan(0.01 + (stroke === "slap" || stroke === "pop" || stroke === "pick" ? 0.3 : 0));
      }
    }
  });

  it("puts the strokes in order of brightness", () => {
    const b = (s: Stroke) => edge(whole(s, 33), 0, 0.06);
    expect(b("muted")).toBeLessThan(b("finger"));
    expect(b("finger")).toBeLessThan(b("pick"));
    expect(b("pick")).toBeLessThan(b("slap"));
    expect(b("slap")).toBeLessThan(b("pop"));
  });

  it("rings on when plucked and dies when muted", () => {
    const kept = (s: Stroke) => rms(whole(s, 33), 0.9, 1) / rms(whole(s, 33), 0.05, 0.15);
    expect(kept("finger")).toBeGreaterThan(0.3);
    expect(kept("slap")).toBeGreaterThan(0.25);
    expect(kept("muted")).toBeLessThan(0.15);
  });

  it("makes a dead note a short thump", () => {
    const { body, attack } = renderBassNote("dead", 40, 1.5, SR);
    expect(rms(body, 0, body.length / SR)).toBe(0);
    expect(rms(attack, 0.09, 0.12)).toBeLessThan(rms(attack, 0, 0.03) * 0.05);
  });

  it("is the same every time", () => {
    expect(renderBassNote("slap", 28, 0.7, SR)).toEqual(renderBassNote("slap", 28, 0.7, SR));
  });
});

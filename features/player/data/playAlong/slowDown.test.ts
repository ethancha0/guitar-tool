import { describe, expect, it } from "vitest";
import { slowDown } from "./slowDown";

const RATE = 48_000;
const tone = (hz: number, sec: number) =>
  Float32Array.from({ length: RATE * sec }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));
const crossings = (s: Float32Array) => {
  let n = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) n += 1;
  return n;
};

describe("slowDown", () => {
  it.each([0.5, 0.75])("at %s keeps a low E's pitch and level, and lasts longer", (speed) => {
    const slow = slowDown(tone(41.2, 2), RATE, speed);
    expect(slow.length).toBe(Math.round((RATE * 2) / speed));
    expect(crossings(slow) / (slow.length / RATE)).toBeCloseTo(41.2, 0);
    // No dips where the pieces join.
    for (let t = 0.2; t < slow.length / RATE - 0.2; t += 0.05) {
      const piece = slow.slice(t * RATE, (t + 0.05) * RATE);
      expect(piece.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(0.42);
    }
  });
  it("puts a note where it belongs in the slower time", () => {
    const s = new Float32Array(RATE * 2);
    s.set(tone(80, 0.5), RATE);
    const slow = slowDown(s, RATE, 0.5);
    expect(Math.abs(slow.findIndex((v) => Math.abs(v) > 0.1) / RATE - 2)).toBeLessThan(0.04);
  });
  it("gives the same samples at full speed", () => {
    const s = tone(80, 0.1);
    expect(slowDown(s, RATE, 1)).toBe(s);
  });
});

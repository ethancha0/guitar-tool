import { describe, expect, it } from "vitest";
import { lineUp, pluckTimes } from "./lineUp";

const SR = 48_000;
const notes = Array.from({ length: 24 }, (_, i) => 1 + i * 0.25);
/** Not a machine: up to 15 ms either way, the same every run. */
const human = (i: number) => Math.sin(i * 12.9898) * 0.015;

describe("lining up", () => {
  it("finds the middle of how late the notes are, either way", () => {
    for (const late of [-0.12, -0.03, 0, 0.041, 0.09]) {
      const got = lineUp(notes.map((t, i) => t + late + human(i)), notes);
      expect(got.ok && Math.abs(got.laterMs + late * 1000)).toBeLessThan(8);
    }
  });
  it("copes with missed and extra notes", () => {
    const played = [...notes.filter((_, i) => i % 4).map((t, i) => t + 0.06 + human(i)), 2.1, 3.37].sort((a, b) => a - b);
    const got = lineUp(played, notes);
    expect(got.ok && Math.abs(got.laterMs + 60)).toBeLessThan(8);
  });
  it("says so when there is too little to go on", () => {
    expect(lineUp(notes.slice(0, 5), notes.slice(0, 5))).toEqual({ ok: false, reason: "few" });
    const other = Array.from({ length: 9 }, (_, i) => 1.1 + i * 0.63);
    expect(lineUp(other, notes).ok).toBe(false);
  });
  it("hears the plucks in real samples", () => {
    const x = new Float32Array(8 * SR);
    notes.forEach((t, i) => {
      const f = [41.2, 55, 73.4, 98][i % 4];
      for (let k = 0; k < 0.24 * SR; k++) {
        const s = k / SR;
        const v = [1, 0.6, 0.4, 0.25].reduce((a, amp, h) => a + amp * Math.sin(2 * Math.PI * f * (h + 1) * s), 0);
        x[Math.round((t + 0.05) * SR) + k] += 0.15 * Math.exp(-s * 6) * v * Math.min(1, k / 96) * Math.min(1, (0.24 - s) / 0.01);
      }
    });
    const got = lineUp(pluckTimes(x, SR), notes);
    expect(got.ok && Math.abs(got.laterMs + 50)).toBeLessThan(12);
  });
});

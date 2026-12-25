import { describe, expect, it } from "vitest";

import { DEFAULT_PRACTICE, passCountIn, passPercent } from "./practiceLoop";
import { testGrid } from "./testing";

describe("the speed of each pass", () => {
  const speeds = (change: Partial<typeof DEFAULT_PRACTICE>, count: number) =>
    Array.from({ length: count }, (_, n) => passPercent({ ...DEFAULT_PRACTICE, ...change }, n));

  it("goes up a step at a time and stays at the target", () => {
    expect(speeds({ startPercent: 70, stepPercent: 10, targetPercent: 95, passesPerStep: 1 }, 6)).toEqual([70, 80, 90, 95, 95, 95]);
    expect(speeds({ startPercent: 60, stepPercent: 5, passesPerStep: 2 }, 5)).toEqual([60, 60, 65, 65, 70]);
  });

  it("stays put without a step, or with a target below the start", () => {
    expect(speeds({ startPercent: 80, stepPercent: 0 }, 3)).toEqual([80, 80, 80]);
    expect(speeds({ startPercent: 80, stepPercent: 5, targetPercent: 60 }, 6)).toEqual(Array(6).fill(80));
  });
});

describe("the count-in", () => {
  it("is a bar in the time of the bar that follows, at its speed", () => {
    // Bar 2 is at 120 bpm, the one before it at 60.
    const grid = testGrid([60, 120]);
    const clicks = passCountIn(grid, 1, 0.5);
    expect(clicks.map((c) => c.leadSec)).toEqual([4, 3, 2, 1].map((n) => expect.closeTo(n, 6)));
    expect(clicks.map((c) => c.accent)).toEqual([true, false, false, false]);
  });
});

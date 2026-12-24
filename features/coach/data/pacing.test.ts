import { describe, expect, it } from "vitest";
import { countInBars } from "./pacing";

describe("the count-in", () => {
  it("is two bars for something new and one for a repeat", () => {
    expect(countInBars(4, false)).toBe(2);
    expect(countInBars(4, true)).toBe(1);
    expect(countInBars(3, true)).toBe(1);
  });
  it("is never too short to catch the beat", () => {
    for (const beats of [2, 3, 4, 5, 6, 7]) expect(countInBars(beats, true) * beats).toBeGreaterThanOrEqual(3);
  });
});

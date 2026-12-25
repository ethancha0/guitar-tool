import { describe, expect, it } from "vitest";

import { moveSectionsToTab } from "./moveBars";
import { testSection } from "./testing";

/** Played bars from the written ones, in order. */
function played(order: number[]) {
  const seen = new Map<number, number>();
  return order.map((barIndex) => {
    const occurence = seen.get(barIndex) ?? 0;
    seen.set(barIndex, occurence + 1);
    return { barIndex, occurence };
  });
}
const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
const straight = played(range(0, 16));
const repeated = played([...range(0, 8), ...range(0, 8), ...range(8, 16)]);
const doc = (...sections: ReturnType<typeof testSection>[]) => ({ sections, cuts: [], updatedAt: 1 });
const shape = (d: ReturnType<typeof doc>) => d.sections.map((s) => [s.id, s.startBar, s.endBar, "draft" in s]);

describe("moveSectionsToTab", () => {
  it("follows the written bars when repeats come back", () => {
    const got = moveSectionsToTab(doc(testSection("verse", 0, 8), testSection("chorus", 8, 12)), straight, repeated);
    expect(shape(got as never)).toEqual([["verse", 0, 8, false], ["chorus", 16, 20, false]]);
  });

  it("keeps the second time through apart from the first", () => {
    const got = moveSectionsToTab(doc(testSection("first", 0, 8), testSection("second", 8, 16)), repeated, repeated);
    expect(shape(got as never)).toEqual([["first", 0, 8, false], ["second", 8, 16, false]]);
  });

  it("marks one that comes out another length, to be checked", () => {
    const got = moveSectionsToTab(doc(testSection("across", 6, 10)), straight, repeated);
    expect(shape(got as never)).toEqual([["across", 6, 18, true]]);
  });

  it("marks everything it has to guess in a different tab, and stays inside it", () => {
    const got = moveSectionsToTab(doc(testSection("a", 0, 4), testSection("b", 12, 16)), straight, played(range(0, 10)));
    expect(shape(got as never)).toEqual([["a", 0, 4, true], ["b", 9, 10, true]]);
  });

  it("changes nothing when nothing moved", () => {
    const d = doc(testSection("a", 0, 4));
    expect(moveSectionsToTab(d, straight, straight)).toBe(d);
  });
});

import { describe, expect, it } from "vitest";
import type { Bar, BassPart } from "./bars";
import { planSections, slicePart } from "./sections";

const PLAYED: Bar = [[0, 1, 3, 4]];

/** A song of `count` bars; every bar is different unless `make` says otherwise. */
function songOf(count: number, names: Record<number, string> = {}, make: (i: number) => Bar = (i) => [[0, 1, i % 20, 1 + (i % 16)]]): BassPart {
  const all = Array.from({ length: count }, (_, i) => i);
  return {
    tuning: [28, 33, 38, 43],
    bars: all.map(make),
    grids: all.map(() => ({ slots: 16, beat: 4, perQuarter: 4 })),
    bpm: all.map(() => 120),
    sections: all.map((i) => names[i] ?? null),
  };
}

const spans = (part: BassPart) => planSections(part).map(({ from, to }) => [from, to]);

describe("planSections", () => {
  it("covers the song in passages of about 16 bars", () => {
    expect(spans(songOf(64))).toEqual([[0, 16], [16, 32], [32, 48], [48, 64]]);
    const odd = spans(songOf(131));
    expect(odd[0][0]).toBe(0);
    expect(odd.at(-1)![1]).toBe(131);
    odd.forEach(([from, to], i) => {
      expect(to - from).toBeGreaterThanOrEqual(8);
      expect(to - from).toBeLessThanOrEqual(20);
      if (i) expect(from).toBe(odd[i - 1][1]);
    });
  });

  it("cuts where the file names a section", () => {
    expect(spans(songOf(48, { 0: "Intro", 12: "Verse", 32: "Chorus" }))).toEqual([[0, 12], [12, 32], [32, 48]]);
  });

  it("asks for a short song whole", () => {
    expect(spans(songOf(5))).toEqual([[0, 5]]);
    expect(planSections(songOf(6, {}, () => []))).toEqual([]);
  });

  it("leaves long stretches without the bass out", () => {
    const part = songOf(40, {}, (i) => (i < 8 || (i >= 20 && i < 26) ? [] : [[0, 1, i % 20, 4]]));
    expect(spans(part)).toEqual([[8, 20], [26, 40]]);
  });

  it("reuses a passage that comes back the same", () => {
    const part = songOf(48, { 0: "Verse", 16: "Chorus", 32: "Verse" }, (i) => [[0, 1, i % 32, 4]]);
    expect(planSections(part).map((s) => s.same)).toEqual([null, null, 0]);
    // The same notes at another tempo are not the same passage.
    part.bpm.fill(90, 32);
    expect(planSections(part).map((s) => s.same)).toEqual([null, null, null]);
  });

  it("cuts a section out whole when it comes back, so it is written once", () => {
    // Verse and chorus twice, then an ending that is short for a passage of its own.
    const part = songOf(71, { 0: "Verse", 16: "Chorus", 32: "Verse", 48: "Chorus", 64: "Outro" }, (i) => [
      [0, 1, i < 64 ? i % 32 : i, 4],
    ]);
    expect(planSections(part)).toEqual([
      { from: 0, to: 16, same: null },
      { from: 16, to: 32, same: null },
      { from: 32, to: 48, same: 0 },
      { from: 48, to: 64, same: 1 },
      { from: 64, to: 71, same: null },
    ]);
  });

  it("keeps short sections that come back apart, even before a very short ending", () => {
    // Intro, verse, pre-chorus, chorus; verse, pre-chorus and chorus again; 5 bars to end.
    const starts = { 0: "Intro", 8: "Verse", 24: "Pre", 32: "Chorus", 48: "Verse", 64: "Pre", 72: "Chorus", 88: "Outro" };
    const part = songOf(93, starts, (i) => [[0, 1, i < 48 || i >= 88 ? i : i - 40, 4]]);
    expect(planSections(part).map((s) => [s.from, s.same])).toEqual([
      [0, null], [8, null], [24, null], [32, null], [48, 1], [64, 2], [72, 3], [88, null],
    ]);
  });

  it("slices the part along with its grid and tempo", () => {
    const part = slicePart(songOf(10, { 4: "B" }, () => PLAYED), { from: 4, to: 6 });
    expect(part.bars).toHaveLength(2);
    expect(part.grids).toHaveLength(2);
    expect(part.sections).toEqual(["B", null]);
  });
});

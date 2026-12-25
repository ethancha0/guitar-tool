import { describe, expect, it } from "vitest";
import type { Bar, BassPart, Grid } from "./bars";
import { ruleEasy, settleVersion } from "./easyRules";
import { barLimits, checkVersion, levelsFor, rateOriginal } from "./rules";

const FOUR: Grid = { slots: 16, beat: 4, perQuarter: 4 };
const TRIPLETS: Grid = { slots: 12, beat: 3, perQuarter: 3 };
const SIX_EIGHT: Grid = { slots: 12, beat: 6, perQuarter: 4 };

const part = (bars: Bar[], { grid = FOUR, bpm = 120, tuning = [28, 33, 38, 43] } = {}): BassPart => ({
  tuning,
  bars,
  grids: bars.map(() => grid),
  bpm: bars.map(() => bpm),
  sections: bars.map(() => null),
});

const texts = (problems: { text: string }[]) => problems.map((p) => p.text);
const eighths = (string: number, fret: number): Bar =>
  Array.from({ length: 8 }, (_, i) => [i * 2, string, fret, 2]);
const sixteenths = (count: number, string: number, fret: number): Bar =>
  Array.from({ length: count }, (_, i) => [i, string, fret, 1]);

describe("barLimits", () => {
  it("allows easy one note a beat, and one every other beat when the song is very fast", () => {
    expect(barLimits("easy", FOUR, 194)).toMatchObject({ notes: 4, step: 4, maxFret: 5 });
    expect(barLimits("easy", FOUR, 230)).toMatchObject({ notes: 2, step: 8 });
    expect(barLimits("easy", SIX_EIGHT, 120)).toMatchObject({ notes: 2, step: 6 });
  });

  it("allows medium eighth notes and triplets, fewer when they fly by", () => {
    const { notes, startsOn } = barLimits("medium", FOUR, 194);
    expect(notes).toBe(8);
    expect([0, 1, 2, 3].map(startsOn)).toEqual([true, false, true, false]);
    expect(barLimits("medium", FOUR, 240).notes).toBe(6);
    expect([0, 1, 2].map(barLimits("medium", TRIPLETS, 120).startsOn)).toEqual([true, true, true]);
  });

  it("scales hard and solo with the bar and the tempo", () => {
    expect(barLimits("hard", FOUR, 120).notes).toBe(14);
    expect(barLimits("hard", { ...FOUR, slots: 12 }, 120).notes).toBe(11);
    expect(barLimits("solo", FOUR, 200).notes).toBe(12);
  });
});

describe("checkVersion", () => {
  const original = part([eighths(1, 3), eighths(2, 3)]);

  it("passes a version that keeps to its limits", () => {
    expect(checkVersion("easy", [[[0, 1, 3, 8], [8, 1, 3, 8]], [[0, 2, 3, 16]]], original)).toEqual([]);
  });

  it("names the bar and the rule", () => {
    const problems = checkVersion("easy", [[[2, 1, 3, 2]], [[0, 5, 7, 4]]], original);
    expect(problems.map((p) => p.bar)).toEqual([0, 1, 1]);
    expect(texts(problems)).toEqual([
      "a note starts on slot 2, which this version does not use",
      "there is no string 5",
      "fret 7 is above 5",
    ]);
  });

  it("catches a move no hand can make, but not one over an open string", () => {
    const jump: Bar = [[0, 1, 1, 1], [1, 4, 12, 3]];
    expect(texts(checkVersion("solo", [jump, []], original))).toEqual([
      "fret 1 to fret 12 at slot 1 is too far to move in that time",
    ]);
    const open: Bar = [[0, 1, 1, 1], [1, 1, 0, 3], [4, 4, 12, 3]];
    expect(checkVersion("solo", [open, []], original)).toEqual([]);
  });

  it("allows only short groups of very fast notes", () => {
    const fast = part([eighths(1, 3), []], { bpm: 180 });
    expect(checkVersion("hard", [sixteenths(4, 1, 3), []], fast)).toEqual([]);
    expect(texts(checkVersion("hard", [sixteenths(5, 1, 3), []], fast))).toEqual([
      "more than 4 very fast notes in a row, ending at slot 4",
    ]);
    expect(checkVersion("hard", [sixteenths(5, 1, 3), []], original)).toEqual([]);
  });

  it("lets hard keep what the original does, but not solo", () => {
    const wild = part([sixteenths(16, 1, 17), [[0, 1, 1, 1], [1, 4, 17, 3]]], { bpm: 180 });
    expect(checkVersion("hard", wild.bars, wild)).toEqual([]);
    expect(checkVersion("solo", wild.bars, wild).length).toBeGreaterThan(1);
  });
});

describe("rateOriginal", () => {
  it("knows how hard a tab already is, and leaves that version out", () => {
    const quarters: Bar = [[0, 1, 3, 4], [4, 1, 3, 4], [8, 1, 3, 4], [12, 1, 3, 4]];
    expect(rateOriginal(part([quarters, quarters]))).toBe("easy");
    expect(levelsFor(part([quarters, []]))).toEqual(["medium", "hard", "solo"]);
    expect(rateOriginal(part([eighths(1, 3)]))).toBe("medium");
    expect(levelsFor(part([eighths(1, 3)]))).toEqual(["easy", "hard", "solo"]);
    expect(rateOriginal(part([sixteenths(16, 1, 3)]))).toBe("hard");
    expect(levelsFor(part([sixteenths(16, 1, 3)]))).toEqual(["easy", "medium", "hard", "solo"]);
  });
});

describe("ruleEasy", () => {
  it("plays the note on each beat in the first five frets, and keeps silence silent", () => {
    // G on the E string's 15th fret, C an octave up; nothing on beat 4.
    const easy = ruleEasy(part([[[0, 1, 15, 2], [2, 1, 15, 2], [4, 1, 15, 4], [8, 3, 10, 4]]]));
    expect(easy[0].map(([slot]) => slot)).toEqual([0, 4, 8]);
    const pitches = easy[0].map(([, string, fret]) => ([28, 33, 38, 43][string - 1] + fret) % 12);
    expect(pitches).toEqual([7, 7, 0]);
    expect(easy[0].every(([, , fret]) => fret <= 5)).toBe(true);
  });

  it("holds what the original holds, over the bar line too", () => {
    expect(ruleEasy(part([[[8, 1, 3, 12]], [[8, 1, 3, 8]]]))).toEqual([[[8, 1, 3, 12]], [[8, 1, 3, 8]]]);
  });

  it("moves a pushed note onto the beat it is held over", () => {
    // F is played an eighth early, before the bar line.
    const easy = ruleEasy(part([[[0, 1, 3, 12], [14, 1, 1, 6]], [[4, 1, 1, 4]]]));
    expect(easy).toEqual([[[0, 1, 3, 12]], [[0, 1, 1, 4], [4, 1, 1, 4]]]);
  });

  it("always keeps to the easy limits", () => {
    for (const grid of [FOUR, TRIPLETS, SIX_EIGHT]) {
      const busy = part([sixteenths(grid.slots, 3, 14), sixteenths(grid.slots, 1, 2)], { grid, tuning: [23, 28, 33, 38, 43] });
      expect(checkVersion("easy", ruleEasy(busy), busy)).toEqual([]);
    }
  });
});

describe("settleVersion", () => {
  const original = part([eighths(1, 3), sixteenths(16, 2, 3), eighths(1, 5)]);
  const easy = ruleEasy(original);

  it("keeps good bars and replaces missing or broken ones", () => {
    const good: Bar = [[0, 1, 3, 4]];
    const { bars, replaced } = settleVersion("medium", [good, null, [[1, 1, 5, 2]]], original, easy);
    expect(replaced).toEqual([1, 2]);
    // Bar 2 of the original is too busy for medium, bar 3 is not.
    expect(bars).toEqual([good, easy[1], original.bars[2]]);
    expect(checkVersion("medium", bars, original)).toEqual([]);
  });

  it("uses the original for hard and solo", () => {
    expect(settleVersion("solo", [null, [], []], original, easy).bars[0]).toEqual(original.bars[0]);
    expect(settleVersion("hard", [null, null, null], original, easy).bars).toEqual(original.bars);
  });

  it("also replaces the neighbour a safe bar can't be reached from", () => {
    const high: Bar = [[15, 4, 20, 1]];
    const { bars, replaced } = settleVersion("solo", [high, null, []], original, easy);
    expect(replaced).toEqual([0, 1]);
    expect(bars[0]).toEqual(original.bars[0]);
  });
});

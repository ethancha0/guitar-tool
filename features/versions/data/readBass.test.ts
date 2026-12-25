import { describe, expect, it } from "vitest";
import { readBass } from "./readBass";
import { findSongBass } from "./parts";
import { song } from "./testSong";

const NOTE = ":1 3.4";
const read = (bars: string, options = {}) => readBass(song(bars, options), 1)!;

describe("findSongBass", () => {
  it("finds the bass, not the guitar", () => {
    const score = song(NOTE);
    expect(findSongBass(score)).toEqual({ track: 1, part: readBass(score, 1) });
  });

  it("keeps the part on screen only when that is a bass", () => {
    const score = song(NOTE);
    expect(findSongBass(score, 0)?.track).toBe(1);
    expect(findSongBass(score, 1)?.track).toBe(1);
  });

  it("takes a five-string part when it is a bass, and never a six-string guitar", () => {
    const five = { tuning: "g2 d2 a1 e1 b0" };
    expect(findSongBass(song(NOTE, five))?.track).toBe(1);
    expect(findSongBass(song(NOTE, { ...five, name: "Lead", program: 30 }))).toBeNull();
  });
});

describe("readBass", () => {
  it("reads slots, strings from the lowest up, frets and lengths", () => {
    const part = read(":8 3.4 3.4 :4 5.3 r :16 0.4 2.4 3.4 5.4");
    expect(part.tuning).toEqual([28, 33, 38, 43]);
    expect(part.grids[0]).toEqual({ slots: 16, beat: 4, perQuarter: 4 });
    expect(part.bars[0]).toEqual([
      [0, 1, 3, 2],
      [2, 1, 3, 2],
      [4, 2, 5, 4],
      [12, 1, 0, 1],
      [13, 1, 2, 1],
      [14, 1, 3, 1],
      [15, 1, 5, 1],
    ]);
  });

  it("joins ties into one note, across the bar line too", () => {
    const part = read(":2 r 3.4 | :4 -.4 r r r");
    expect(part.bars).toEqual([[[8, 1, 3, 12]], []]);
  });

  it("keeps the lowest note of a chord, and leaves muted and grace notes out", () => {
    const part = read(":4 (3.4 5.3) x.4 5.4{gr} 7.4 r");
    expect(part.bars[0]).toEqual([
      [0, 1, 3, 4],
      [8, 1, 7, 4],
    ]);
  });

  it("uses three slots a beat for triplets, and twelve when they mix with sixteenths", () => {
    const triplets = read(":8 {tu 3} 3.4 3.4 3.4 3.4 3.4 3.4 :2 r");
    expect(triplets.grids[0]).toEqual({ slots: 12, beat: 3, perQuarter: 3 });
    expect(triplets.bars[0].map(([slot]) => slot)).toEqual([0, 1, 2, 3, 4, 5]);
    const mixed = read(":16 3.4 3.4 3.4 3.4 :8 3.4{tu 3} 5.4{tu 3} 7.4{tu 3} :16 3.4 3.4 3.4 3.4 :4 r");
    expect(mixed.grids[0].perQuarter).toBe(12);
    expect(mixed.bars[0].map(([slot]) => slot)).toEqual([0, 3, 6, 9, 12, 16, 20, 24, 27, 30, 33]);
  });

  it("counts 6/8 in dotted quarters and knows shorter bars", () => {
    const part = read("\\ts 6 8 :8 3.4 3.4 3.4 5.4 5.4 5.4 | \\ts 3 4 :4 3.4 3.4 3.4 | \\ts 7 8 :8 3.4 3.4 3.4 3.4 3.4 3.4 3.4");
    expect(part.grids).toEqual([
      { slots: 12, beat: 6, perQuarter: 4 },
      { slots: 12, beat: 4, perQuarter: 4 },
      { slots: 14, beat: 4, perQuarter: 4 },
    ]);
  });

  it("follows tempo changes and section names", () => {
    const part = read('\\section "Intro" :1 3.4 | \\tempo 90 :1 3.4 | \\section "Verse" :1 3.4', { tempo: 150 });
    expect(part.bpm).toEqual([150, 90, 90]);
    expect(part.sections).toEqual(["Intro", null, "Verse"]);
  });
});

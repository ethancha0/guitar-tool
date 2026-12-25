import { describe, expect, it } from "vitest";

import { endingGain, pieceGain, renderCut, type Pcm } from "./cutMix";
import { buildCutTimeline, RING_SEC } from "./cutTimeline";
import type { CutEnding } from "./cutTypes";
import { testCut, testGrid, testSection } from "./testing";

const RATE = 8000;
/** Eight bars of two seconds, starting 1 s into a 20 s recording. */
const grid = testGrid(Array(8).fill(120));
const sections = [testSection("verse", 0, 3), testSection("chorus", 4, 8)];

/** A recording whose samples say where in it they are. */
const ruler: Pcm = {
  channels: [Float32Array.from({ length: 20 * RATE }, (_, i) => i / (20 * RATE))],
  sampleRate: RATE,
};
const songSecAt = (pcm: Pcm, cutSec: number) => pcm.channels[0][Math.round(cutSec * RATE)] * 20;

const make = (ids: Parameters<typeof testCut>[0], ending: CutEnding = { type: "cut", fadeSec: 4 }) =>
  buildCutTimeline(testCut(ids, ending), sections, grid);

describe("the loudness of a join", () => {
  const tl = make(["chorus", ["verse", { crossfadeMs: 100 }]]);

  it("keeps the same power through the crossfade", () => {
    for (let t = 7.9; t < 8.1; t += 0.01) {
      expect(pieceGain(tl, 0, t) ** 2 + pieceGain(tl, 1, t) ** 2).toBeCloseTo(1, 6);
    }
    expect(pieceGain(tl, 0, 8)).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("leaves everything outside it alone", () => {
    expect(pieceGain(tl, 0, 7.94)).toBe(1);
    expect(pieceGain(tl, 1, 8.06)).toBe(1);
    expect(pieceGain(tl, 1, 7.94)).toBeCloseTo(0, 9);
  });
});

describe("endings", () => {
  it("fades to nothing at the last bar line", () => {
    const ending: CutEnding = { type: "fade", fadeSec: 4 };
    const tl = make(["chorus"], ending);
    expect(endingGain(tl, ending, 3.9)).toBe(1);
    expect(endingGain(tl, ending, 6)).toBeCloseTo(0.5, 6);
    expect(endingGain(tl, ending, 8)).toBe(0);
  });

  it("goes on to the end of the recording after the song's own last bar", () => {
    const ending: CutEnding = { type: "song", fadeSec: 4 };
    const tl = make(["chorus"], ending);
    expect(tl.duration).toBeGreaterThan(tl.musicEnd);
    expect(endingGain(tl, ending, tl.musicEnd + 0.5)).toBe(1);
  });
});

describe("a cut as samples", () => {
  it("has each part's own stretch of the recording, in the cut's order", () => {
    const pcm = renderCut(ruler, make(["chorus", "verse"]), { type: "cut", fadeSec: 4 });
    expect(pcm.channels[0].length).toBe(14 * RATE);
    expect(songSecAt(pcm, 1)).toBeCloseTo(10, 2);
    expect(songSecAt(pcm, 7.5)).toBeCloseTo(16.5, 2);
    expect(songSecAt(pcm, 8.5)).toBeCloseTo(1.5, 2);
  });

  it("reads another recording of the song where its sounds are", () => {
    const pcm = renderCut(ruler, make(["chorus"]), { type: "cut", fadeSec: 4 }, 0.25);
    expect(songSecAt(pcm, 1)).toBeCloseTo(10.25, 2);
  });

  it("starts and stops without a click", () => {
    const x = renderCut(ruler, make(["chorus"]), { type: "cut", fadeSec: 4 }).channels[0];
    expect(x[0]).toBe(0);
    expect(Math.abs(x[x.length - 1])).toBeLessThan(0.02);
  });

  it("lets the last note ring on, dying away", () => {
    const tone: Pcm = {
      channels: [Float32Array.from({ length: 20 * RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 110 * i) / RATE))],
      sampleRate: RATE,
    };
    const x = renderCut(tone, make(["chorus"], { type: "ring", fadeSec: 4 }), { type: "ring", fadeSec: 4 }).channels[0];
    const level = (from: number, to: number) =>
      Math.sqrt(x.slice(from * RATE, to * RATE).reduce((s, v) => s + v * v, 0) / ((to - from) * RATE));
    expect(x.length).toBeCloseTo((8 + RING_SEC) * RATE, -1);
    expect(level(8.05, 8.3)).toBeGreaterThan(0.08);
    expect(level(9.5, 10)).toBeLessThan(level(8.05, 8.3) / 3);
    expect(level(10.4, 10.5)).toBeLessThan(0.01);
  });
});

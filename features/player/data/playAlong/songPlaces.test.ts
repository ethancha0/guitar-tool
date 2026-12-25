import { describe, expect, it } from "vitest";

import { songPieces } from "@/features/studio/data/songOnTake";
import { markersOnSong } from "./songPlaces";

const run = (ctxTime: number, mediaTime: number, rate = 1) => ({ ctxTime, mediaTime, rate, running: true });
const stop = (ctxTime: number, mediaTime: number) => ({ ctxTime, mediaTime, rate: 1, running: false });

/** Ten seconds from 0:40, then ten from 0:05, then the rest from 1:00. */
const places = [
  { cutSec: 0, songSec: 40 },
  { cutSec: 10, songSec: 5 },
  { cutSec: 20, songSec: 60 },
];

describe("where a cut's markers are in the song", () => {
  it("adds one at every join played through", () => {
    expect(markersOnSong([run(100, 2)], places)).toEqual([run(100, 42), run(108, 5), run(118, 60)]);
  });

  it("stops at a pause, a seek and the end", () => {
    expect(markersOnSong([run(100, 2), stop(105, 7), run(200, 12)], places, 203)).toEqual([
      run(100, 42),
      stop(105, 47),
      run(200, 7),
    ]);
  });

  it("reaches a join later when slowed", () => {
    expect(markersOnSong([run(100, 5, 0.5)], places, 112)).toEqual([run(100, 45, 0.5), run(110, 5, 0.5)]);
  });

  it("on a join is in the part that follows", () => {
    expect(markersOnSong([run(100, 9.9995)], places, 105)[0].mediaTime).toBeCloseTo(4.9995);
    expect(markersOnSong([run(100, 9.9995)], places, 105)).toHaveLength(1);
  });

  it("before the cut's start is before that place in the song", () => {
    expect(markersOnSong([run(100, -0.5)], places, 101)).toEqual([run(100, 39.5)]);
  });

  it("lays the song under a take as it was heard", () => {
    const take = { startCtx: 99.5, latencySec: 0.1, jumps: true as const, markers: markersOnSong([run(100, 2)], places, 115) };
    const p = songPieces(take, 16);
    expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({ from: expect.closeTo(0.6), to: expect.closeTo(8.6), media: expect.closeTo(42) });
    expect(p[1]).toMatchObject({ from: expect.closeTo(8.6), media: expect.closeTo(5) });
  });
});

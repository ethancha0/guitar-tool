import { describe, expect, it } from "vitest";

import { matchTracks, shiftTrack } from "./trackOffset";

const RATE = 22050;

/** A made-up song: hits and chords that never repeat exactly, with a bass line under them. */
function song(seconds: number, opts: { bass: boolean; seed?: number; pace?: number }) {
  const { bass, seed = 1, pace = 1 } = opts;
  let s = seed;
  const random = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  const x = new Float32Array(seconds * RATE);
  for (let t = 0; t < seconds; t += 0.25) {
    const from = Math.round(t * pace * RATE);
    const pitch = 300 + random() * 1200;
    const noise = Array.from({ length: 1500 }, () => random() * 2 - 1);
    for (let i = 0; i < 0.24 * RATE && from + i < x.length; i++) {
      const e = Math.exp(-i / RATE / 0.08);
      x[from + i] += 0.2 * e * Math.sin((2 * Math.PI * pitch * i) / RATE) + 0.2 * (noise[i] ?? 0) * Math.exp(-i / 300);
      if (bass) x[from + i] += 0.5 * Math.sin((2 * Math.PI * (45 + 5 * (Math.round(t) % 6)) * i) / RATE);
    }
  }
  return x;
}

describe("lining a no-bass track up with the original", () => {
  const original = song(30, { bass: true });
  const noBass = song(30, { bass: false });

  it("finds that it needs no shift", () => {
    expect(matchTracks([original], [noBass], RATE)).toEqual({ ok: true, offsetFrames: 0 });
  });

  it.each([1105, -2257, 20_000])("finds a shift of %i frames exactly", (by) => {
    const moved = shiftTrack(noBass, -by, noBass.length);
    expect(matchTracks([original], [moved], RATE)).toEqual({ ok: true, offsetFrames: by });
    const back = shiftTrack(moved, by, original.length);
    expect(Array.from(back.slice(40_000, 40_050))).toEqual(Array.from(noBass.slice(40_000, 40_050)));
  });

  it("finds it when the other track is mono and starts with silence", () => {
    const late = shiftTrack(noBass, -700, noBass.length).fill(0, 0, 3 * RATE);
    expect(matchTracks([original, original], [late], RATE)).toEqual({ ok: true, offsetFrames: 700 });
  });

  it("turns down another song", () => {
    expect(matchTracks([original], [song(30, { bass: false, seed: 99 })], RATE)).toEqual({ ok: false, why: "different" });
  });

  it("turns down the same song at another speed", () => {
    expect(matchTracks([original], [song(30, { bass: false, pace: 1.004 })], RATE).ok).toBe(false);
  });

  it("turns down silence", () => {
    expect(matchTracks([original], [new Float32Array(original.length)], RATE).ok).toBe(false);
  });
});

describe("shifting a track", () => {
  it("keeps the length asked for, with silence where there is no sound", () => {
    const x = Float32Array.from([1, 2, 3, 4]);
    expect([...shiftTrack(x, 1, 4)]).toEqual([2, 3, 4, 0]);
    expect([...shiftTrack(x, -2, 5)]).toEqual([0, 0, 1, 2, 3]);
    expect([...shiftTrack(x, 0, 2)]).toEqual([1, 2]);
    expect([...shiftTrack(x, -9, 3)]).toEqual([0, 0, 0]);
  });
});

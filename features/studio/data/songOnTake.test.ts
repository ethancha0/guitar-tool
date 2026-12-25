import { describe, expect, it } from "vitest";
import type { TakeMarker } from "@/features/player/data/playAlong/takeRecorder";
import { songOnTake, songPieces } from "./songOnTake";

const SR = 48_000;
const run = (ctxTime: number, mediaTime: number, rate = 1): TakeMarker => ({ ctxTime, mediaTime, rate, running: true });
const take = (markers: TakeMarker[], latencySec = 0.02) => ({ markers, startCtx: 99.5, latencySec, sampleRate: SR });
/** A click every second, as `[left, right]`. */
const clicks = (sec: number) => {
  const x = new Float32Array(sec * SR);
  for (let s = 1; s < sec; s++) for (let i = 0; i < 200; i++) x[s * SR + i] = Math.cos(i / 6) * (1 - i / 200);
  return [x, x.map((v) => v * 0.5)];
};
const firstOver = (x: Float32Array, from: number, level = 0.3) => {
  for (let i = Math.round(from * SR); i < x.length; i++) if (Math.abs(x[i]) > level) return i / SR;
  return -1;
};

describe("the song under a take", () => {
  it("has each moment where it was heard, input delay included", () => {
    // The song passed 10 s at 100 s, half a second into the take.
    const [l, r] = songOnTake(take([run(100, 10)]), clicks(20), 5 * SR);
    expect(firstOver(l, 1)).toBeCloseTo(1.52, 3);
    expect(firstOver(l, 0)).toBeCloseTo(0.52, 3);
    expect(r[Math.round(1.52 * SR)]).toBeCloseTo(0.5, 1);
  });
  it("is silent before the song begins and after it ends", () => {
    const [l] = songOnTake(take([run(100, 0)]), clicks(3), 5 * SR);
    expect(firstOver(l, 0)).toBeCloseTo(1.52, 3);
    expect(firstOver(l, 3.6)).toBe(-1);
  });
  it("runs slower for a slowed take, all of it in place", () => {
    const [l, r] = songOnTake(take([run(100, 10, 0.5)]), clicks(20), 7 * SR);
    // 11 s is reached two seconds after 100 s.
    expect(Math.abs(firstOver(l, 1.5) - 2.52)).toBeLessThan(0.02);
    expect(Math.abs(firstOver(l, 3.5) - 4.52)).toBeLessThan(0.02);
    expect(firstOver(r, 1.5, 0.15)).toBeCloseTo(firstOver(l, 1.5, 0.3), 3);
  });
});

describe("pieces", () => {
  it("is one piece when the song was only measured again", () => {
    expect(songPieces(take([run(100, 10), run(102, 12.004)]), 5)).toHaveLength(1);
  });
  it("starts another where the speed changed", () => {
    const [a, b] = songPieces(take([run(100, 10), run(102, 12, 0.5)]), 5);
    expect(a.to).toBeCloseTo(2.52);
    expect(b).toMatchObject({ from: a.to, to: 5, rate: 0.5 });
    expect(b.media).toBeCloseTo(12);
  });
  it("has none without the song", () => {
    expect(songPieces(take([]), 5)).toEqual([]);
  });
});

it("takes a second reading right after the start as a correction, not as a jump back", () => {
  // As the player marked a real take: a guess on "playing", then the settled position.
  const pieces = songPieces(
    {
      startCtx: 9.093515,
      latencySec: 0,
      markers: [
        { mediaTime: 0.001041, ctxTime: 9.18059, rate: 1, running: true },
        { mediaTime: -0.069346, ctxTime: 9.1922, rate: 1, running: true },
      ],
    },
    12,
  );
  expect(pieces).toHaveLength(1);
  expect(pieces[0]).toMatchObject({ from: 0, to: 12 });
  expect(pieces[0].media).toBeCloseTo(-0.069346 - 0.098685, 5);
});

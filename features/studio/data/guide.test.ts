import { expect, it } from "vitest";
import { SyncMap } from "@/features/player/data/syncMap";
import { takeTimesOf, takeTimesOfTab } from "./guide";

it("finds every pass over a moment of a looped song, at the speed it was played", () => {
  const pieces = [
    { from: 0, to: 4, media: 10, rate: 1 },
    { from: 4, to: 12, media: 10, rate: 0.5 },
  ] as Parameters<typeof takeTimesOf>[0];
  expect(takeTimesOf(pieces, 11)).toEqual([1, 6]);
  expect(takeTimesOf(pieces, 9)).toEqual([]);
});

// A TV size: the recording leaves out 20 s of the tab. Those bars all sat on the cut.
it("has no place for bars the recording leaves out", () => {
  const map = SyncMap.fromPoints([
    { scoreTime: 0, audioTime: 0 },
    { scoreTime: 10, audioTime: 10 },
    { scoreTime: 30, audioTime: 10.005 },
    { scoreTime: 60, audioTime: 40.005 },
  ]);
  const whole = [{ from: 0, to: 40, media: 0, rate: 1 }] as Parameters<typeof takeTimesOf>[0];
  expect(takeTimesOfTab(whole, map, 8)).toEqual([8]);
  expect([12, 20, 28].flatMap((t) => takeTimesOfTab(whole, map, t))).toEqual([]);
  expect(takeTimesOfTab(whole, map, 32)[0]).toBeCloseTo(12.005, 6);
});

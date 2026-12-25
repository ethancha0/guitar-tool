import { expect, it } from "vitest";
import { takeTimesOf } from "./guide";

it("finds every pass over a moment of a looped song, at the speed it was played", () => {
  const pieces = [
    { from: 0, to: 4, media: 10, rate: 1 },
    { from: 4, to: 12, media: 10, rate: 0.5 },
  ] as Parameters<typeof takeTimesOf>[0];
  expect(takeTimesOf(pieces, 11)).toEqual([1, 6]);
  expect(takeTimesOf(pieces, 9)).toEqual([]);
});

import { expect, it } from "vitest";
import { clock, tickText, ticks } from "./time";

it("writes times down to a tenth, rounding up through a minute", () => {
  expect([clock(4.24), clock(59.96), clock(3725.5), clock(-1)]).toEqual(["0:04.2", "1:00.0", "1:02:05.5", "0:00.0"]);
  expect([tickText(30), tickText(0.5)]).toEqual(["0:30", "0:00.5"]);
});

it("spaces ruler marks on round times", () => {
  expect(ticks(3, 21, 4)).toEqual([5, 10, 15, 20]);
  expect(ticks(0, 3600, 700)).toEqual([0, 900, 1800, 2700, 3600]);
});

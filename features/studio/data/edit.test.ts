import { describe, expect, it } from "vitest";
import {
  addCut, addPart, activeCuts, fadeAt, isWhole, keptSpans, moveCut, moveEdge, newEdit, partLength, partName, readEdit,
  removeCut, removePart, snapTo, toFileTime, toSourceTime, withPart, type EditPart,
} from "./edit";

const part = (from: number, to: number, cuts: Array<[number, number]> = []): EditPart => ({
  id: 1, name: "", from, to, cuts: cuts.map(([a, b]) => ({ from: a, to: b })),
});

describe("what is kept", () => {
  it("leaves out the cuts, in order, and forgets slivers between them", () => {
    expect(keptSpans(part(1, 10, [[6, 7], [3, 4]]))).toEqual([{ from: 1, to: 3 }, { from: 4, to: 6 }, { from: 7, to: 10 }]);
    expect(keptSpans(part(1, 10, [[1.05, 4]]))).toEqual([{ from: 4, to: 10 }]);
    expect(partLength(part(1, 10, [[6, 7], [3, 4]]))).toBeCloseTo(7);
  });
  it("ignores cuts trimmed off the ends, and brings them back with the trim", () => {
    const p = part(0, 10, [[1, 2]]);
    const trimmed = moveEdge(p, "from", 5, 10);
    expect(keptSpans(trimmed)).toEqual([{ from: 5, to: 10 }]);
    expect(keptSpans(moveEdge(trimmed, "from", 0, 10))).toHaveLength(2);
  });
  it("goes between the recording's time and the file's", () => {
    const spans = keptSpans(part(1, 10, [[3, 5]]));
    expect(toFileTime(spans, 2)).toBeCloseTo(1);
    expect(toFileTime(spans, 4)).toBeCloseTo(2);
    expect(toFileTime(spans, 6)).toBeCloseTo(3);
    expect(toFileTime(spans, 99)).toBeCloseTo(7);
    for (const t of [0, 1.5, 2, 6.9]) expect(toFileTime(spans, toSourceTime(spans, t))).toBeCloseTo(t);
    expect(toSourceTime(spans, 2)).toBeCloseTo(5);
    expect(toSourceTime(spans, 50)).toBe(10);
  });
});

describe("cutting", () => {
  it("takes a stretch out where there is room", () => {
    expect(addCut(part(0, 10), 4, 2)!.cuts).toEqual([{ from: 4, to: 6 }]);
    expect(addCut(part(0, 10, [[4, 6]]), 5, 2)).toBeNull();
    expect(addCut(part(0, 10, [[5, 6]]), 4, 2)!.cuts[1]).toEqual({ from: 4, to: 4.9 });
    expect(addCut(part(0, 10), 9.95, 2)).toBeNull();
  });
  it("keeps a cut between its neighbours", () => {
    const p = part(0, 10, [[2, 3], [5, 6]]);
    expect(moveCut(p, 1, "from", 0).cuts[1]).toEqual({ from: 3.1, to: 6 });
    expect(moveCut(p, 0, "to", 9).cuts[0]).toEqual({ from: 2, to: 4.9 });
    expect(moveCut(p, 0, "to", 1).cuts[0].to).toBeCloseTo(2.05);
    expect(activeCuts(removeCut(p, 0))).toEqual([{ from: 5, to: 6, index: 0 }]);
  });
});

describe("parts", () => {
  const range = { from: 0.5, to: 60 };
  it("puts the first one in place of the whole recording, then adds", () => {
    const whole = newEdit(range);
    expect(isWhole(whole, range)).toBe(true);
    const one = addPart(whole, 30, 10, range)!;
    expect(one.edit.parts.map((p) => [p.from, p.to])).toEqual([[30, 40]]);
    const two = addPart(one.edit, 5, 10, range)!;
    expect(two.edit.parts.map((p) => p.from)).toEqual([5, 30]);
    expect(two.edit.parts.map((p) => partName(two.edit, p))).toEqual(["Part 1", "Part 2"]);
    expect(new Set(two.edit.parts.map((p) => p.id)).size).toBe(2);
    expect(addPart(whole, 59.8, 10, range)).toBeNull();
  });
  it("goes back to the whole recording when the last is removed", () => {
    const one = addPart(newEdit(range), 30, 10, range)!;
    expect(isWhole(removePart(one.edit, one.id, range), range)).toBe(true);
  });
});

describe("a saved edit", () => {
  it("reads back the same", () => {
    const e = withPart({ ...newEdit({ from: 0, to: 20 }), nudgeMs: -12, tall: true, fadeOut: 1 }, 1, (p) => addCut(p, 5, 2)!);
    expect(readEdit(JSON.parse(JSON.stringify(e)), 20)).toEqual(e);
  });
  it("is checked: wrong numbers, a shorter recording, something else", () => {
    const e = { ...newEdit({ from: 0, to: 20 }), songDb: 999, cropX: "left" };
    const got = readEdit(e, 10)!;
    expect(got.parts[0].to).toBe(10);
    expect(got.songDb).toBe(6);
    expect(got.cropX).toBe(0.5);
    expect(readEdit({ ...e, version: 2 }, 10)).toBeNull();
    expect(readEdit({ ...e, parts: [{ id: 1, from: 15, to: 20 }] }, 10)).toBeNull();
    expect(readEdit(null, 10)).toBeNull();
  });
});

it("fades fit in a short part", () => {
  expect(fadeAt(0.5, 10, { fadeIn: 1, fadeOut: 2 })).toBeCloseTo(0.5);
  expect(fadeAt(9, 10, { fadeIn: 1, fadeOut: 2 })).toBeCloseTo(0.5);
  expect(fadeAt(5, 10, { fadeIn: 0, fadeOut: 0 })).toBe(1);
  expect(fadeAt(0.5, 1, { fadeIn: 3, fadeOut: 3 })).toBeCloseTo(1);
});

it("snaps to the nearest line close by", () => {
  expect(snapTo(4.9, [0, 5, 5.05], 0.2)).toBe(5);
  expect(snapTo(4.5, [0, 5], 0.2)).toBe(4.5);
});

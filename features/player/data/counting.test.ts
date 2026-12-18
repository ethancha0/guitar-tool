import { describe, expect, it } from "vitest";
import { countSlots, meterOf, placeTicks, QUARTER_TICKS as Q, thinCrowded } from "./counting";

const labels = (slots: ReturnType<typeof countSlots>) => slots.map((s) => s.label).join(" ");
const played = (slots: ReturnType<typeof countSlots>) =>
  slots.filter((s) => s.played).map((s) => s.label).join(" ");

describe("meterOf", () => {
  it("clicks the bottom number in simple time", () => {
    expect(meterOf(4, 4)).toEqual({ beats: 4, beatTicks: Q, sub: 2, compound: false });
    expect(meterOf(3, 4).beats).toBe(3);
    expect(meterOf(2, 2)).toMatchObject({ beats: 2, beatTicks: 2 * Q });
    expect(meterOf(7, 8)).toMatchObject({ beats: 7, beatTicks: Q / 2, compound: false });
  });

  it("clicks dotted quarters in 6/8, 9/8 and 12/8", () => {
    expect(meterOf(6, 8)).toEqual({ beats: 2, beatTicks: 1.5 * Q, sub: 3, compound: true });
    expect(meterOf(9, 8).beats).toBe(3);
    expect(meterOf(12, 8).beats).toBe(4);
    expect(meterOf(3, 8).compound).toBe(false);
  });
});

describe("countSlots", () => {
  it("counts 1 & 2 & 3 & 4 & and marks the plucks", () => {
    // Quarter, quarter, then two 8ths on beat 4 (bar 9 of the test song).
    const s = countSlots(meterOf(4, 4), [0, Q, 2 * Q, 3 * Q, 3.5 * Q]);
    expect(labels(s)).toBe("1 & 2 & 3 & 4 &");
    expect(played(s)).toBe("1 2 3 4 &");
  });

  it("leaves rests unplayed", () => {
    // Rest on 1, an 8th on the "and" of 1 and of 2.
    const s = countSlots(meterOf(4, 4), [0.5 * Q, 1.5 * Q]);
    expect(played(s)).toBe("& &");
    expect(s.find((x) => x.label === "1")?.played).toBe(false);
  });

  it("names 16ths and triplets only where a note is", () => {
    const sixteenths = countSlots(meterOf(4, 4), [0, 0.25 * Q, 0.5 * Q, 0.75 * Q]);
    expect(labels(sixteenths).startsWith("1 e & a 2")).toBe(true);
    const triplets = countSlots(meterOf(4, 4), [0, Q / 3, (2 * Q) / 3]);
    expect(labels(triplets).startsWith("1 trip let 2 &")).toBe(true);
    expect(played(triplets)).toBe("1 trip let");
  });

  it("counts 6/8 as 1 & a 2 & a", () => {
    const s = countSlots(meterOf(6, 8), [0, Q, 1.5 * Q]);
    expect(labels(s)).toBe("1 & a 2 & a");
    expect(played(s)).toBe("1 a 2");
  });

  it("trims a short pickup bar", () => {
    // One beat of a 4/4 pickup.
    const s = countSlots(meterOf(4, 4), [0.5 * Q], Q);
    expect(labels(s)).toBe("1 &");
  });

  it("forgives a pluck a few ticks off", () => {
    expect(played(countSlots(meterOf(4, 4), [Q + 4]))).toBe("2");
  });
});

describe("placeTicks", () => {
  const anchors = [
    { tick: 0, x: 100 },
    { tick: Q, x: 140 },
    { tick: 4 * Q, x: 260 },
  ];

  it("sits on a drawn beat exactly", () => {
    expect(placeTicks([0, Q], anchors)).toEqual([100, 140]);
  });

  it("interpolates between drawn beats", () => {
    expect(placeTicks([0.5 * Q, 2.5 * Q], anchors)).toEqual([120, 200]);
  });

  it("clamps outside the anchors, and survives a lone one", () => {
    expect(placeTicks([-10, 5 * Q], anchors)).toEqual([100, 260]);
    expect(placeTicks([Q], [{ tick: 0, x: 42 }])).toEqual([42]);
    expect(placeTicks([Q], [])).toEqual([0]);
  });
});

describe("thinCrowded", () => {
  it("drops a faint and that would touch its neighbours", () => {
    const slots = countSlots(meterOf(4, 4), [0, Q, 2 * Q]);
    // 1 & 2 & 3 & 4 &, with the last beat squeezed into 12 px.
    const xs = [0, 20, 40, 60, 80, 100, 104, 108];
    const kept = thinCrowded(slots, xs, 8).map((i) => slots[i].label);
    expect(kept).toEqual(["1", "&", "2", "&", "3", "4"]);
  });

  it("keeps everything with room to spare", () => {
    const slots = countSlots(meterOf(4, 4), []);
    const xs = slots.map((_, i) => i * 20);
    expect(thinCrowded(slots, xs, 8)).toHaveLength(8);
  });

  it("never drops a count you pluck", () => {
    const slots = countSlots(meterOf(4, 4), [0.5 * Q]);
    const xs = slots.map((_, i) => i * 2);
    expect(thinCrowded(slots, xs, 8).map((i) => slots[i].label)).toEqual(["1", "&", "2", "3", "4"]);
  });
});

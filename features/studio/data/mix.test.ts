import { describe, expect, it } from "vitest";
import type { EditPart } from "./edit";
import { CEILING_DB, dbToGain, JOIN_SEC, Limiter, loudestDb, memoryLane, mixPart, samplesOf, type MixOptions } from "./mix";

const SR = 1000;
const part = (from: number, to: number, cuts: Array<[number, number]> = []): Pick<EditPart, "from" | "to" | "cuts"> => ({
  from, to, cuts: cuts.map(([a, b]) => ({ from: a, to: b })),
});
/** Each sample says which one it is. */
const ramp = (n: number, k = 1e-5) => Float32Array.from({ length: n }, (_, i) => i * k);
async function all(o: Partial<MixOptions> & Pick<MixOptions, "lanes" | "part">): Promise<Float32Array[]> {
  const out: number[][] = [];
  for await (const x of mixPart({ fades: { fadeIn: 0, fadeOut: 0 }, sampleRate: SR, channels: 2, ...o })) {
    x.forEach((y, c) => (out[c] ??= []).push(...y));
  }
  return out.map((x) => Float32Array.from(x));
}

describe("mixing", () => {
  it("keeps every sample in its place, with volumes, trim and nudge", async () => {
    const bass = ramp(10_000);
    const song = [ramp(10_000, 2e-5), ramp(10_000, 3e-5)];
    const [l, r] = await all({ lanes: [memoryLane([bass], 0.5), memoryLane(song, 2, 7)], part: part(1, 4) });
    expect(l.length).toBe(3000);
    for (const i of [0, 1, 499, 500, 2999]) {
      expect(l[i]).toBeCloseTo(0.5e-5 * (1000 + i) + 4e-5 * (1007 + i), 6);
      expect(r[i]).toBeCloseTo(0.5e-5 * (1000 + i) + 6e-5 * (1007 + i), 6);
    }
  });

  it("takes a cut out of both, and blends only the join", async () => {
    const x = ramp(10_000);
    const [l] = await all({ lanes: [memoryLane([x], 1)], part: part(0, 6, [[2, 4]]) });
    const half = (JOIN_SEC * SR) / 2;
    expect(l.length).toBe(4000);
    expect(l[2000 - half - 1]).toBeCloseTo(x[2000 - half - 1], 7);
    expect(l[2000 + half]).toBeCloseTo(x[4000 + half], 7);
    expect(l[3999]).toBeCloseTo(x[5999], 7);
  });

  it("is silent past the ends of a sound", async () => {
    const [l] = await all({ lanes: [memoryLane([new Float32Array(100).fill(0.1)], 1, -50)], part: part(0, 1) });
    expect([l[49], l[50], l[149], l[150]]).toEqual([0, l[50], l[50], 0]);
    expect(l[50]).toBeCloseTo(0.1);
  });

  it("fades the ends of the file, not of each piece", async () => {
    const [l] = await all({
      lanes: [memoryLane([new Float32Array(10_000).fill(0.5)], 1)],
      part: part(0, 6, [[2, 4]]), fades: { fadeIn: 1, fadeOut: 1 },
    });
    expect(l[0]).toBe(0);
    expect(l[500]).toBeCloseTo(0.25, 2);
    expect(l[1500]).toBeCloseTo(0.5, 5);
    expect(l[3500]).toBeCloseTo(0.25, 2);
  });

  it("joins two channels for a mono file", async () => {
    const [m] = await all({
      lanes: [memoryLane([new Float32Array(100).fill(0.2), new Float32Array(100).fill(0.4)], 1)], part: part(0, 0.1), channels: 1,
    });
    expect(m[50]).toBeCloseTo(0.3);
  });

  it("gives the same length for any cuts", async () => {
    const p = part(0.1234, 7.7777, [[1.2345, 2.3456], [3.3333, 4.4444]]);
    const [l] = await all({ lanes: [memoryLane([ramp(10_000)], 1)], part: p });
    expect(l.length).toBe(samplesOf(p, SR).length);
  });
});

describe("the limit", () => {
  const loud = Float32Array.from({ length: 5000 }, (_, i) => (i > 2000 && i < 2400 ? 1.8 : 0.3) * Math.sin(i / 3));
  it("never goes over, whatever size the blocks are", async () => {
    const whole = new Limiter(SR);
    const once = [...whole.push([loud])[0], ...whole.flush()[0]];
    expect(once.length).toBe(5000);
    expect(Math.max(...once.map(Math.abs))).toBeLessThanOrEqual(dbToGain(CEILING_DB) + 1e-6);
    const bits = new Limiter(SR);
    const many: number[] = [];
    for (let i = 0; i < 5000; i += 37) many.push(...bits.push([loud.subarray(i, i + 37)])[0]);
    many.push(...bits.flush()[0]);
    many.forEach((v, i) => expect(Math.abs(v - once[i])).toBeLessThan(1e-4));
  });
  it("leaves quiet sound exactly as it was", () => {
    const x = ramp(3000);
    const l = new Limiter(SR);
    expect(Float32Array.from([...l.push([x])[0], ...l.flush()[0]])).toEqual(x);
  });
  it("tells how loud it would have been", async () => {
    const db = await loudestDb({
      lanes: [memoryLane([new Float32Array(500).fill(1)], 2)], part: part(0, 0.5), fades: { fadeIn: 0, fadeOut: 0 }, sampleRate: SR, channels: 2,
    });
    expect(db).toBeCloseTo(6.02, 1);
  });
});

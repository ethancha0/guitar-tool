import { describe, expect, it } from "vitest";
import {
  beatUnitQuarters,
  findPatterns,
  isOffbeat,
  stringName,
  type PatternNote,
} from "./patterns";
import type { NoteResult, Verdict } from "./playAlongSession";

const BASS = [28, 33, 38, 43]; // E1 A1 D2 G2
const ON_THE_BEAT: PatternNote["meta"] = { beatInBar: 0, timeSig: [4, 4] };

/** Eighth notes at 120 BPM in 4/4: 0.25 s apart, 8 per bar. */
function eighths(
  count: number,
  over: (i: number) => Partial<PatternNote> = () => ({}),
): PatternNote[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    bar: Math.floor(i / 8) + 1,
    audioTime: i * 0.25,
    string: 1,
    fret: 3,
    meta: { beatInBar: (i % 8) * 0.5, timeSig: [4, 4] as [number, number] },
    ...over(i),
  }));
}

function results(
  notes: PatternNote[],
  verdict: (i: number) => Verdict,
  offset: (i: number) => number = () => 0,
): NoteResult[] {
  return notes.map((n, i) => {
    const v = verdict(i);
    const hit = v !== "miss" && v !== "wrong";
    return {
      id: n.id,
      verdict: v,
      offsetMs: hit ? offset(i) : null,
      playedMidi: null,
      final: true,
    };
  });
}

const ctx = { rate: 1, tuning: BASS };

describe("beat grid", () => {
  it("uses the dotted quarter in compound meters", () => {
    expect(beatUnitQuarters([4, 4])).toBe(1);
    expect(beatUnitQuarters([6, 8])).toBe(1.5);
    expect(beatUnitQuarters([12, 8])).toBe(1.5);
    expect(beatUnitQuarters([3, 8])).toBe(0.5);
    expect(beatUnitQuarters([2, 2])).toBe(2);
  });

  it("finds offbeats in 4/4 and 6/8", () => {
    expect(isOffbeat(1, [4, 4])).toBe(false);
    expect(isOffbeat(1.5, [4, 4])).toBe(true);
    // 6/8: beats at 0 and 1.5 quarters; the eighth at 1 quarter is off the beat.
    expect(isOffbeat(1.5, [6, 8])).toBe(false);
    expect(isOffbeat(1, [6, 8])).toBe(true);
  });

  it("names strings from the tuning in any order", () => {
    expect(stringName(1, BASS)).toBe("E");
    expect(stringName(4, [...BASS].reverse())).toBe("G");
    expect(stringName(5, BASS)).toBe("string 5");
  });
});

describe("findPatterns", () => {
  it("finds late offbeats", () => {
    const notes = eighths(32);
    const res = results(
      notes,
      (i) => (i % 2 ? "late" : "perfect"),
      (i) => (i % 2 ? 60 : 5),
    );
    const [p] = findPatterns(notes, res, ctx);
    expect(p.kind).toBe("offbeat_timing");
    expect(p.id).toBe("p1");
    expect(p.meanOffsetMs).toBe(60);
    expect(p.restMeanOffsetMs).toBe(5);
    expect(p.example).toMatch(/^bar \d+, beat \d\.5$/);
  });

  it("finds misses after a position shift", () => {
    // Every 4th note jumps from fret 3 to fret 8 and is missed.
    const notes = eighths(32, (i) => ({ fret: i % 4 === 3 ? 8 : 3 }));
    const res = results(notes, (i) => (i % 4 === 3 ? "miss" : "perfect"));
    const shift = findPatterns(notes, res, ctx).find((p) => p.kind === "position_shift");
    expect(shift).toBeDefined();
    expect(shift!.accuracyPct).toBeLessThan(shift!.restAccuracyPct);
    expect(shift!.example).toMatch(/^fret 3 → 8 on E in bar \d+$/);
  });

  it("does not count open strings as a shift", () => {
    const notes = eighths(32, (i) => ({ fret: i % 4 === 3 ? 7 : 0 }));
    const res = results(notes, (i) => (i % 4 === 3 ? "miss" : "perfect"));
    expect(findPatterns(notes, res, ctx).some((p) => p.kind === "position_shift")).toBe(false);
  });

  it("reports only the worst string", () => {
    const notes = eighths(48, (i) => ({ string: (i % 3) + 1 }));
    // String 3 (D) misses every note; string 2 (A) misses one in four.
    const res = results(notes, (i) =>
      i % 3 === 2 ? "miss" : i % 3 === 1 && i % 4 === 0 ? "miss" : "perfect",
    );
    const weak = findPatterns(notes, res, ctx).filter((p) => p.kind === "weak_string");
    expect(weak).toHaveLength(1);
    expect(weak[0].label).toBe("Notes on the D string");
  });

  it("measures fast notes in real time at the playback speed", () => {
    // Sixteenths (0.125 s) in bars 2–3, eighths elsewhere; the sixteenths miss half the time.
    const notes: PatternNote[] = [];
    let t = 0;
    for (let i = 0; i < 40; i++) {
      const fast = i >= 10 && i < 30;
      notes.push({ id: i, bar: fast ? 2 : 1, audioTime: t, string: 1, fret: 3, meta: ON_THE_BEAT });
      t += fast ? 0.125 : 0.25;
    }
    const res = results(notes, (i) => (i >= 11 && i < 30 && i % 2 ? "miss" : "perfect"));
    expect(findPatterns(notes, res, ctx).some((p) => p.kind === "fast_notes")).toBe(true);
    // At half speed those sixteenths are 250 ms apart: no longer fast.
    expect(
      findPatterns(notes, res, { ...ctx, rate: 0.5 }).some((p) => p.kind === "fast_notes"),
    ).toBe(false);
  });

  it("treats chord members as one onset", () => {
    // Two notes struck 5 ms apart are a chord, not two fast notes.
    const notes = eighths(32).flatMap((n) => [
      n,
      { ...n, id: n.id + 100, audioTime: n.audioTime + 0.005 },
    ]);
    const res = results(notes, (i) => (i % 2 ? "miss" : "perfect"));
    expect(findPatterns(notes, res, ctx).some((p) => p.kind === "fast_notes")).toBe(false);
  });

  it("stays silent below the thresholds", () => {
    const notes = eighths(32);
    // Offbeats only slightly worse: one miss in 16 (about 13 points) and 10 ms.
    const res = results(
      notes,
      (i) => (i % 16 === 1 ? "miss" : "perfect"),
      (i) => (i % 2 ? 10 : 0),
    );
    expect(findPatterns(notes, res, ctx)).toEqual([]);
  });

  it("needs at least 3 notes in the group and in the rest", () => {
    const notes = eighths(6, (i) => ({ fret: i === 5 ? 9 : 3, meta: { beatInBar: i % 4, timeSig: [4, 4] } }));
    const res = results(notes, (i) => (i === 5 ? "miss" : "perfect"));
    expect(findPatterns(notes, res, ctx)).toEqual([]);
  });

  it("ignores results that are not final", () => {
    const notes = eighths(32);
    const res = results(notes, (i) => (i % 2 ? "miss" : "perfect")).map((r) =>
      r.verdict === "miss" ? { ...r, final: false } : r,
    );
    expect(findPatterns(notes, res, ctx).some((p) => p.kind === "offbeat_timing")).toBe(false);
  });

  it("sorts by impact and caps at 5", () => {
    const notes = eighths(64, (i) => ({
      string: (i % 4) + 1,
      fret: i % 5 === 0 ? 9 : 2,
    }));
    const res = results(
      notes,
      (i) => (i % 2 || i % 5 === 0 ? "miss" : "perfect"),
      () => 0,
    );
    const found = findPatterns(notes, res, ctx);
    expect(found.length).toBeLessThanOrEqual(5);
    expect(found.map((p) => p.id)).toEqual(found.map((_, i) => `p${i + 1}`));
    const impacts = found.map((p) => p.n * (p.restAccuracyPct - p.accuracyPct));
    expect(impacts[0]).toBeGreaterThanOrEqual(impacts[impacts.length - 1]);
  });

  it("lists the bars where the group went wrong", () => {
    const notes = eighths(32);
    const res = results(notes, (i) => (i % 2 && i >= 16 ? "miss" : "perfect"));
    const [p] = findPatterns(notes, res, ctx);
    expect(p.kind).toBe("offbeat_timing");
    expect(p.bars).toEqual([3, 4]);
  });
});

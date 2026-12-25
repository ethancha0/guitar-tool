import { describe, expect, it } from "vitest";

import { findCleanJoin } from "./autoNudge";
import { buildCutTimeline } from "./cutTimeline";
import { barLoudness, scoreJoin, scoreJoins, type SongFacts } from "./joinScore";
import { findKey, fitsScale, type BarHarmony } from "./songHarmony";
import { testCut, testGrid, testSection } from "./testing";

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** A bar with these notes, a quarter each, the first one twice as long. */
const bar = (notes: string): BarHarmony => {
  const chroma = Array<number>(12).fill(0);
  notes.split(" ").forEach((n, i) => n && (chroma[NOTES.indexOf(n)] += i ? 1 : 2));
  return { chroma };
};
const up = (b: BarHarmony, by: number): BarHarmony => ({ chroma: b.chroma.map((_, i) => b.chroma[(i - by + 12) % 12]) });

/** C, Am, F, G. */
const LOOP = [bar("C E G"), bar("A C E"), bar("F A C"), bar("G B D")];
const EMPTY = bar("");

/** Two 8-bar halves: `a` and `b` are what each half plays. */
function song(a: BarHarmony[], b: BarHarmony[], opts: { bpm?: number; synced?: boolean; loudness?: Array<number | null> } = {}) {
  const half = (x: BarHarmony[]) => Array.from({ length: 8 }, (_, i) => x[i % x.length]);
  const grid = testGrid([...Array(8).fill(120), ...Array(8).fill(opts.bpm ?? 120)], { synced: opts.synced });
  const facts: SongFacts = { harmony: [...half(a), ...half(b)], loudness: opts.loudness ?? Array(16).fill(-12) };
  return { grid, facts, join: () => scoreJoin({ startBar: 0, endBar: 4 }, { startBar: 8, endBar: 16 }, grid, facts) };
}

describe("the key", () => {
  it("is found from the notes, a minor key as its major", () => {
    const sum = (bars: BarHarmony[]) => bars[0].chroma.map((_, i) => bars.reduce((s, b) => s + b.chroma[i], 0));
    expect(findKey(sum(LOOP))?.scale).toBe(0);
    expect(findKey(sum(LOOP.map((b) => up(b, 3))))?.scale).toBe(3);
    expect(findKey(sum([bar("A C E"), bar("D F A"), bar("E G B"), bar("A C E")]))?.scale).toBe(0);
    expect(findKey(sum([bar("E")]))).toBeNull();
    expect(fitsScale(bar("C E G").chroma, 0)).toBe(1);
  });
});

describe("scoring a join", () => {
  it("has nothing against a join that fits", () => {
    const s = song(LOOP, LOOP).join();
    expect([s.key.rating, s.tempo.rating, s.loudness.rating, s.harmony.rating]).toEqual(["good", "good", "good", "good"]);
    expect(s).toMatchObject({ overall: "good", problem: null, cost: 0 });
    expect(s.harmony.reason).toBe("same chord as the song plays next");
  });

  it("says which way the key goes", () => {
    expect(song(LOOP, LOOP.map((b) => up(b, 1))).join()).toMatchObject({
      overall: "rough",
      problem: "key goes up here by 1 semitone",
    });
    expect(song(LOOP, LOOP.map((b) => up(b, 10))).join().key.reason).toBe("key goes down here by 2 semitones");
  });

  it("says what the tempo does", () => {
    expect(song(LOOP, LOOP, { bpm: 90 }).join().tempo).toEqual({ rating: "rough", reason: "gets slower here, 120 to 90 bpm" });
    expect(song(LOOP, LOOP, { bpm: 125 }).join().tempo.rating).toBe("ok");
  });

  it("says when it gets much louder", () => {
    const loudness = Array(16).fill(-12).map((v, i) => (i < 8 ? v - 12 : v));
    expect(song(LOOP, LOOP, { loudness }).join().problem).toBe("gets much louder here");
  });

  it("says unknown when there is nothing to go by", () => {
    const s = song([EMPTY], [EMPTY], { synced: false, loudness: Array(16).fill(null) }).join();
    expect([s.key.rating, s.tempo.rating, s.loudness.rating, s.harmony.rating]).toEqual(Array(4).fill("unknown"));
    expect(s.overall).toBe("unknown");
    expect(s.problem).toBeNull();
  });

  it("scores a cut's joins, not the places where the song just plays on", () => {
    const { grid, facts } = song(LOOP, LOOP);
    const sections = [testSection("a", 0, 4), testSection("b", 4, 8), testSection("c", 10, 16)];
    const cut = testCut(["a", "b", "c", "c"]);
    const scores = scoreJoins(buildCutTimeline(cut, sections, grid), grid, facts);
    expect([...scores.keys()]).toEqual([cut.entries[2].id, cut.entries[3].id]);
  });
});

describe("loudness", () => {
  it("is measured bar by bar where the recording has them", () => {
    const grid = testGrid(Array(4).fill(120), { offset: 0, after: 0 });
    const x = Float32Array.from({ length: 8 * 1000 }, (_, i) => (i < 4000 ? 0.1 : 1) * (i % 2 ? 1 : -1));
    expect(barLoudness(grid, [x], 1000).map((v) => Math.round(v!))).toEqual([-20, -20, 0, 0]);
  });
});

describe("auto-nudge", () => {
  const RATE = 22050;
  /** Hits of noise at these times over a held bass note. */
  const recording = (hits: number[], hold: Array<[number, number]> = [[0, 20]]) => {
    const x = new Float32Array(20 * RATE);
    let seed = 7;
    for (const [from, to] of hold) {
      for (let i = from * RATE; i < to * RATE; i++) x[i] = 0.15 * Math.sin((2 * Math.PI * 82 * i) / RATE);
    }
    for (const t of hits) {
      for (let i = 0; i < 0.12 * RATE; i++) {
        seed = (seed * 16807) % 2147483647;
        x[Math.round(t * RATE) + i] += 0.6 * Math.exp(-i / RATE / 0.03) * ((seed / 2147483647) * 2 - 1);
      }
    }
    return { channels: [x], sampleRate: RATE };
  };

  it("switches just before the hits when both bar lines are a little early in the recording", () => {
    // The bar lines are at 5 and 12, the drummer 20 ms ahead of both.
    const { nudgeMs, timingMs } = findCleanJoin(recording([4.48, 4.98, 11.48, 11.98]), 5, 12, 0.5);
    expect(nudgeMs).toBeLessThanOrEqual(-20);
    expect(nudgeMs).toBeGreaterThanOrEqual(-60);
    expect(timingMs).toBe(0);
  });

  it("puts the next part on the first one's beat", () => {
    const { timingMs } = findCleanJoin(recording([4.5, 5.0, 11.53, 12.03]), 5, 12, 0.5);
    expect(timingMs).toBeGreaterThanOrEqual(-35);
    expect(timingMs).toBeLessThanOrEqual(-25);
  });

  it("goes for the gap when there is one", () => {
    const held: Array<[number, number]> = [[0, 4.8], [5, 11.8], [12, 20]];
    const { nudgeMs } = findCleanJoin(recording([4.5, 5, 11.5, 12], held), 5, 12, 0.5);
    expect(nudgeMs).toBeLessThanOrEqual(0);
    expect(nudgeMs).toBeGreaterThanOrEqual(-200);
  });

  it("leaves a join alone when there is nothing to hear", () => {
    expect(findCleanJoin({ channels: [new Float32Array(20 * RATE)], sampleRate: RATE }, 5, 12, 0.5)).toEqual({ nudgeMs: 0, timingMs: 0 });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeTake } from "./analyzeTake";
import { loadLastLesson, saveLastLesson, saveLessonSoFar } from "./coachStore";
import { cutShortOf, findCut } from "./cutShort";
import { expandExercise, type Exercise } from "./exercise";
import { isLiveRequest } from "./protocol";
import { localVerdict } from "./takeSummary";

const SR = 48000;
const EX: Exercise = { label: "walk", bpm: 60, reps: 2, beatsPerBar: 4, notes: [0, 3, 0, 3].map((fret, i) => ({ string: 1, fret, beat: i, beats: 1, technique: "pluck" })) };

/** The exercise on a plucked-string sound that fades by itself; each note is stopped after `held(i)` of its beat. */
function take(held: (i: number) => number) {
  const expected = expandExercise(EX);
  const x = new Float32Array(SR * 11);
  expected.forEach((e, k) => {
    const f = 440 * 2 ** ((e.midi - 69) / 12);
    const n = Math.round(held(k) * SR);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.004) * Math.exp(-2 * t) * Math.min(1, (n - i) / (0.03 * SR));
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      x[SR + Math.round((e.timeMs / 1000) * SR) + i] += 0.3 * env * v;
    }
  });
  return analyzeTake({
    mode: "coach", exercise: EX, expected, section: null,
    notes: expected.map((e) => ({ id: e.id, ctx: 1 + e.timeMs / 1000, timeMs: e.timeMs, midi: e.midi, cents: 0, kind: "pluck" as const })),
    samples: x, sampleRate: SR, samplesStart: 0, durationSec: 9, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
  }).measurements;
}

describe("notes let go too soon", () => {
  it("names it when it's a habit, and how long they were held", () => {
    const m = take(() => 0.4);
    expect(m.sound.cutShort!.notes).toBeGreaterThanOrEqual(7);
    expect(m.sound.cutShort!.heldPct).toBeGreaterThan(30);
    expect(m.sound.cutShort!.heldPct).toBeLessThan(50);
    expect(localVerdict(m).fix).toBe("short");
  });
  it("leaves held notes alone, though a string fades by itself", () => {
    const m = take(() => 0.97);
    expect(m.sound.cutShort).toBeNull();
    expect(localVerdict(m).fix).toBe("clean");
  });
  it("one or two slips are not a habit", () => expect(take((i) => (i < 2 ? 0.4 : 0.97)).sound.cutShort).toBeNull());
  it("ignores notes written short", () => {
    expect(findCut(new Float32Array(SR), SR, [{ id: 1, startSec: 0, nextSec: 0.3, lengthSec: 0.25 }]).size).toBe(0);
    expect(cutShortOf(new Map([[1, 0.4], [2, 0.4], [3, 0.4]]), 40)).toBeNull();
  });
});

describe("the last lesson", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("comes back with how long ago it was", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });
    expect(loadLastLesson(0)).toBeNull();
    saveLastLesson({ at: 0, recap: "Steadier. Next, muting.", exercise: "walk @ 65 bpm" });
    expect(loadLastLesson(2 * 86_400_000)).toEqual({ daysAgo: 2, recap: "Steadier. Next, muting.", exercise: "walk @ 65 bpm" });
  });
  it("a take or two doesn't wipe the last reviewed lesson, three do", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });
    const recap = () => loadLastLesson(0)?.recap;
    const soFar = (n: number) => saveLessonSoFar({ at: 0, recap: `${n} takes`, exercise: null }, n);
    // Nothing kept yet: even one take is worth keeping.
    soFar(1);
    expect(recap()).toBe("1 takes");
    saveLastLesson({ at: 0, recap: "Reviewed.", exercise: null });
    soFar(1);
    soFar(2);
    expect(recap()).toBe("Reviewed.");
    soFar(3);
    expect(recap()).toBe("3 takes");
    // An unfinished lesson isn't protected from the next one.
    soFar(1);
    expect(recap()).toBe("1 takes");
  });
  it("a malformed one is refused by the server", () => {
    const req = { kind: "question", personality: "friend", quiet: false, mode: "coach", history: [], words: "hi", take: null, takeLines: [], weakSpots: [], exercise: null, tab: null, frames: [], handQuestion: false };
    expect(isLiveRequest({ ...req, last: { daysAgo: 1, recap: "x", exercise: null } })).toBe(true);
    expect(isLiveRequest({ ...req, last: { daysAgo: 1, recap: "x".repeat(500), exercise: null } })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { expandExercise, type Exercise } from "./exercise";
import { matchTake } from "./match";
import { TakeSegmenter } from "./takeBuffer";
import { silenceSec, takeIsOver } from "./takeEnd";

const line = (beats: number, count: number, bpm: number, reps = 1): Exercise => ({
  label: "x", bpm, reps, beatsPerBar: 4,
  notes: Array.from({ length: count }, (_, i) => ({ string: 1, fret: [0, 3, 5, 2][i % 4], beat: i * beats, beats, technique: "pluck" as const })),
});

/** When the app stops listening, ms from the first beat, playing each note this much late. */
function endOf(ex: Exercise, late: (i: number) => number | null, letGoMs = Infinity): number {
  const expected = expandExercise(ex);
  const played = expected.flatMap((e, i) => (late(i) === null ? [] : [{ id: i, timeMs: e.timeMs + late(i)!, midi: e.midi, kind: "pluck" as const }]));
  const lastPlayed = played[played.length - 1].timeMs;
  for (let nowMs = 0; ; nowMs += 10) {
    const marks = matchTake(expected, played.filter((n) => n.timeMs < nowMs), nowMs).notes;
    if (takeIsOver({ marks, nowMs, bpm: ex.bpm, sounding: nowMs < lastPlayed + letGoMs })) return nowMs;
  }
}

describe("the end of a take with the click", () => {
  const eighths = line(0.5, 8, 80); // the last note is at 2625 ms, 375 long
  it("comes right after the last note, when it's on time", () => {
    expect(endOf(eighths, () => 0)).toBeLessThan(2625 + 375 + 400);
  });
  it("waits for a last note that comes late", () => {
    expect(endOf(eighths, (i) => (i === 7 ? 750 : 0))).toBeGreaterThan(2625 + 750 + 375);
  });
  it("waits for someone running a beat behind", () => {
    expect(endOf(eighths, (i) => (i > 3 ? 750 : 0))).toBeGreaterThan(2625 + 750 + 375);
  });
  it("doesn't wait forever for a last note that never comes", () => {
    expect(endOf(eighths, (i) => (i === 7 ? null : 0))).toBeLessThan(2625 + 1300);
  });
  it("lets a long last note ring as long as it's written", () => {
    const whole = line(4, 2, 60); // the last note is at 4000 ms, 4000 long
    expect(endOf(whole, () => 0)).toBeGreaterThan(8000);
    // Let go after two seconds: nothing left to wait for.
    expect(endOf(whole, () => 0, 2000)).toBeLessThan(6200);
  });
});

/** The first `n` notes as written. */
const heard = (ex: Exercise, n: number) => expandExercise(ex).slice(0, n);

describe("the silence that ends a take without the click", () => {
  it("is the usual 1.5 s for ordinary notes", () => {
    expect(silenceSec(line(1, 8, 80), heard(line(1, 8, 80), 3))).toBe(1.5);
    expect(silenceSec(null, [])).toBe(1.5);
  });
  it("is longer than the gap between long notes, until they've all been played", () => {
    const whole = line(4, 4, 60);
    expect(silenceSec(whole, heard(whole, 1))).toBeGreaterThan(4);
    expect(silenceSec(whole, heard(whole, 4))).toBe(1.5);
    expect(silenceSec(line(4, 4, 40), heard(line(4, 4, 40), 1))).toBeLessThanOrEqual(6);
  });
  it("is the usual one after a knocked string, and when a count-in is waiting for them to stop", () => {
    const whole = line(4, 4, 60);
    for (const midi of [null, 41]) expect(silenceSec(whole, [{ midi }])).toBe(1.5);
    // Heard an octave up, it's still the first note.
    expect(silenceSec(whole, [{ midi: 40 }])).toBeGreaterThan(4);
    expect(silenceSec(whole, heard(whole, 2), true)).toBe(1.5);
  });
  it("counts the rest before a repeat", () => {
    expect(silenceSec(line(1, 1, 60, 4), heard(line(1, 1, 60, 4), 1))).toBeGreaterThan(4);
  });
  it.each([0.5, 0.001])("four whole notes at 60 bpm are one take (string level %s)", (level) => {
    const ex = line(4, 4, 60);
    const seg = new TakeSegmenter();
    let ends = 0;
    let played = 0;
    for (let t = 0; t < 30; t += 0.05) {
      if (played < 4 && t >= played * 4.2) {
        seg.note(t);
        played++;
      }
      if (seg.tick(t, level, silenceSec(ex, heard(ex, played)))) ends++;
    }
    expect(ends).toBe(1);
  });
});

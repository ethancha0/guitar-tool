import { describe, expect, it } from "vitest";
import { expandExercise, openMidi, type Exercise } from "./exercise";
import { analyzeTake, ringTails } from "./analyzeTake";
import { findLingering, mutingOf, type LingerNote } from "./lingering";
import { localVerdict, mutingWords, takeBundle } from "./takeSummary";

const SR = 16000;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

function pluck(out: Float32Array, at: number, midi: number, len: number, amp = 0.3) {
  const start = Math.round(at * SR);
  const n = Math.round(len * SR);
  for (let i = 0; i < n && start + i < out.length; i++) {
    const t = i / SR;
    const env = Math.exp(-1.2 * t) * Math.min(1, i / 16, (n - i) / 200);
    for (let h = 1; h <= 6; h++) out[start + i] += ((amp * env) / h) * Math.sin(2 * Math.PI * hz(midi) * h * t);
  }
}
const note = (id: number, startSec: number, midi: number, string: number, lengthSec: number | null = 0.45): LingerNote => ({ id, startSec, midi, string, lengthSec });

/** [start, midi, string, how long it really sounds] */
function play(list: Array<[number, number, number, number]>, written = 0.45) {
  const x = new Float32Array(SR * 5);
  list.forEach(([at, m, , len]) => pluck(x, at, m, len));
  return findLingering(x, SR, list.map(([at, m, s], i) => note(i, at, m, s, written)));
}

describe("lingering notes", () => {
  it("says nothing when every note is stopped", () => {
    expect(play([[0.2, 33, 2, 0.45], [0.7, 38, 3, 0.45], [1.2, 45, 4, 0.45], [1.7, 36, 2, 0.45]])).toEqual([]);
  });

  it("finds the note before still sounding", () => {
    expect(play([[0.2, 33, 2, 2], [0.7, 40, 3, 0.45]])).toMatchObject([{ id: 0, string: 2, under: 1 }]);
  });

  it("finds an older note, several notes later", () => {
    const l = play([[0.2, 33, 2, 2.2], [0.7, 40, 3, 0.45], [1.2, 47, 4, 0.45], [1.7, 42, 3, 0.45]]);
    expect(l.filter((x) => x.under === 3)).toMatchObject([{ id: 0, string: 2 }]);
  });

  it("finds a note ringing through a rest, and leaves a silent rest alone", () => {
    expect(play([[0.2, 33, 2, 1.6], [2, 38, 3, 0.45]])).toMatchObject([{ id: 0, under: null, after: 0 }]);
    expect(play([[0.2, 33, 2, 0.45], [2, 38, 3, 0.45]])).toEqual([]);
  });

  it("notes written to ring together are right", () => {
    expect(play([[0.2, 33, 2, 2], [0.7, 40, 3, 0.45]], 1.5)).toEqual([]);
  });

  it("two low notes a fret apart are not mistaken for ringing, nor is one string", () => {
    expect(play([[0.2, 28, 1, 0.45], [0.7, 29, 2, 0.45]])).toEqual([]);
    expect(play([[0.2, 33, 2, 2], [0.7, 38, 2, 0.45]])).toEqual([]);
  });

  it("one slip isn't a habit", () => {
    const l = [{ id: 0, midi: 33, string: 2, under: 1, db: -5 }];
    expect(mutingOf(l, 8, openMidi)).toBeNull();
    const two = [...l, { id: 2, midi: 33, string: 2, under: 3, db: -5 }];
    expect(mutingOf(two, 8, openMidi)).toEqual({ underNotes: 2, intoRests: 0, worst: { string: 2, times: 2, open: true } });
    expect(mutingOf(two, 64, openMidi)).toBeNull();
  });

  it("says which string and how to stop it", () => {
    expect(mutingWords({ underNotes: 3, intoRests: 0, worst: { string: 2, times: 3, open: true } })).toContain("open A");
    expect(mutingWords({ underNotes: 3, intoRests: 0, worst: { string: 3, times: 3, open: false } })).toContain("D string");
    expect(mutingWords({ underNotes: 0, intoRests: 2, worst: { string: 1, times: 2, open: true } })).toContain("rests");
  });

  it("a whole take: right notes, right time, but the open A rings on", () => {
    const ex: Exercise = {
      label: "Open A to D",
      bpm: 120,
      reps: 2,
      beatsPerBar: 4,
      notes: [0, 1, 2, 3].map((b) => ({ string: b % 2 ? 3 : 2, fret: b % 2 ? 2 : 0, beat: b, beats: 1, technique: "pluck" as const })),
    };
    const run = (ring: number, unheard = -1) => {
      const expected = expandExercise(ex);
      const x = new Float32Array(SR * 6);
      expected.forEach((n) => pluck(x, 0.2 + n.timeMs / 1000, n.midi, n.string === 2 ? ring : 0.47));
      return analyzeTake({
        mode: "coach", exercise: ex, expected, section: null,
        notes: expected.filter((n) => n.id !== unheard).map((n) => ({ id: n.id, ctx: 0.2 + n.timeMs / 1000, timeMs: n.timeMs, midi: n.midi, cents: 0, kind: "pluck" as const })),
        samples: x, sampleRate: SR, samplesStart: 0, durationSec: 5, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
      });
    };
    const bad = run(0.9);
    expect(localVerdict(bad.measurements)).toMatchObject({ fix: "ringing", say: expect.stringContaining("open A") });
    expect(takeBundle(bad.measurements).sound.muting?.worst).toMatchObject({ string: 2, open: true });
    expect(ringTails(bad).length).toBeGreaterThan(1);
    expect(localVerdict(run(0.47).measurements).fix).toBe("clean");
    // One pluck hidden by the ringing: still the ringing's fault, not the player's.
    const hidden = run(0.9, 4);
    expect(hidden.match!.summary.missed).toBe(1);
    expect(localVerdict(hidden.measurements).fix).toBe("ringing");
    expect(takeBundle(hidden.measurements).notes.find((n) => n.id === 4)).toMatchObject({ verdict: "missed", unsure: true });
    // With nothing ringing, a missed note is a missed note.
    expect(localVerdict(run(0.47, 4).measurements).fix).toBe("missed");
  });
});

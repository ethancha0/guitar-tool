import { describe, expect, it } from "vitest";
import { PluckDetector } from "@/features/player/data/playAlong/pluckDetector";
import type { RawNote } from "./analyzeTake";
import { cutReplay, exampleNotes, EXAMPLE_MAX_SEC, exerciseKey, noteToReplay, renderNotes } from "./demo";
import { expandExercise, withBpm, type Exercise } from "./exercise";
import { matchTake } from "./match";

const ex: Exercise = {
  label: "Walk",
  bpm: 80,
  reps: 4,
  beatsPerBar: 4,
  notes: [
    { string: 1, fret: 0, beat: 0, beats: 1, technique: "pluck" },
    { string: 2, fret: 2, beat: 1, beats: 1, technique: "pluck" },
    { string: 3, fret: 2, beat: 2, beats: 1, technique: "pluck" },
    { string: 4, fret: 4, beat: 3, beats: 1, technique: "pluck" },
  ],
};

/** What the app's own ears make of a sound. */
function hear(samples: Float32Array, sr: number) {
  const d = new PluckDetector({ sampleRate: sr });
  return Array.from({ length: Math.floor(samples.length / 128) }, (_, i) => d.process(samples.subarray(i * 128, i * 128 + 128), (i * 128) / sr)).flat();
}

describe("the example", () => {
  it("is heard by the app as the very notes and times it shows", () => {
    const notes = exampleNotes(ex);
    const demo = renderNotes(notes, { bpm: ex.bpm, sampleRate: 48000 });
    const got = hear(demo.samples, 48000);
    expect(got.map((n) => n.midi % 12)).toEqual(notes.map((n) => n.midi % 12));
    got.forEach((n, i) => expect(Math.abs((n.time - demo.firstBeatSec) * 1000 - notes[i].timeMs)).toBeLessThan(30));
  });

  it("plays the notes once, and only the first bars of a long line", () => {
    expect(exampleNotes(ex)).toHaveLength(4);
    const long: Exercise = { ...ex, bpm: 40, notes: Array.from({ length: 32 }, (_, i) => ({ ...ex.notes[0], beat: i })) };
    const last = exampleNotes(long).at(-1)!;
    expect((last.timeMs + last.lengthMs) / 1000).toBeLessThanOrEqual(EXAMPLE_MAX_SEC + 0.01);
  });

  it("a new tempo isn't a new exercise", () => {
    expect(exerciseKey(withBpm(ex, 100))).toBe(exerciseKey(ex));
    expect(exerciseKey({ ...ex, notes: ex.notes.slice(1) })).not.toBe(exerciseKey(ex));
  });

  it("never clips", () => {
    const d = renderNotes(exampleNotes(ex), { bpm: 80, click: true });
    expect(d.samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toBeLessThan(0.95);
  });
});

describe("the replay", () => {
  const expected = expandExercise({ ...ex, reps: 2 });
  /** Played at context time 100, with note 5 wrong and note 2 left out. */
  const slow = (k: number) => {
    const raw: RawNote[] = expected
      .filter((e) => e.id !== 2)
      .map((e) => ({ id: e.id + 50, ctx: 100 + (k * e.timeMs) / 1000, timeMs: e.timeMs, midi: e.id === 5 ? e.midi + 1 : e.midi, cents: 0, kind: "pluck" }));
    const sr = 1000;
    // Each sample says which moment it is, so the cut can be checked.
    const samples = Float32Array.from({ length: 15 * sr }, (_, i) => i / sr);
    return { audio: { samples, sampleRate: sr, startTime: 99, notes: raw }, match: matchTake(expected, raw.map((n) => ({ id: n.id, timeMs: n.timeMs!, midi: n.midi, kind: n.kind }))) };
  };

  it("picks the wrong note first, or the one asked for", () => {
    const { match } = slow(1);
    expect(noteToReplay(match, null)!.expected.id).toBe(5);
    expect(noteToReplay(match, 7)!.expected.id).toBe(7);
    expect(noteToReplay(match, 999)!.expected.id).toBe(5);
  });

  it("cuts from the note before to two after, at the speed they played", () => {
    for (const k of [1, 1.5]) {
      const { audio, match } = slow(k);
      const cut = cutReplay(audio, match, null, k)!;
      expect(cut.right.map((n) => n.id)).toEqual([4, 5, 6, 7]);
      const beat = (k * 60) / 80;
      expect(cut.mine.samples.length / 1000).toBeCloseTo(Math.min(6, 3 * beat + Math.min(1.2, beat) + 0.2), 1);
    }
  });

  it("a missed note is placed by its neighbours", () => {
    const { audio, match } = slow(1);
    const cut = cutReplay(audio, match, 2)!;
    expect(cut.right.map((n) => n.id)).toEqual([1, 2, 3, 4]);
    expect(cut.focusId).toBe(2);
  });

  it("nothing to play when the sound is gone", () => {
    const { audio, match } = slow(1);
    expect(cutReplay({ ...audio, samples: new Float32Array(0) }, match, null)).toBeNull();
    expect(cutReplay({ ...audio, notes: [] }, match, null)).toBeNull();
  });
});

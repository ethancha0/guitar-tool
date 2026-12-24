import { describe, expect, it } from "vitest";
import { analyzeTake, type RawNote } from "./analyzeTake";
import { expandExercise, type Exercise } from "./exercise";
import { localVerdict } from "./takeSummary";

const SR = 24000;
const START = 0.5;
const openA = (beats: number): Exercise => ({
  label: "open A", bpm: 100, reps: 4, beatsPerBar: 4,
  notes: Array.from({ length: 4 / beats }, (_, i) => ({ string: 2, fret: 0, beat: i * beats, beats, technique: "pluck" as const })),
});

/** `sound(t)` is the input's level at t; `at` is where the detector heard plucks, all of them an A. */
function take(ex: Exercise, sound: (t: number) => number, at: number[]) {
  const x = new Float32Array(Math.round(11 * SR));
  for (let i = 0; i < x.length; i++) x[i] = sound(i / SR - START) * Math.sin((2 * Math.PI * 110 * i) / SR);
  const notes: RawNote[] = at.map((t, id) => ({ id, ctx: START + t, timeMs: t * 1000, midi: 33, cents: 0, kind: "pluck" }));
  return analyzeTake({
    mode: "coach", exercise: ex, expected: expandExercise(ex), section: null, notes, samples: x, sampleRate: SR, samplesStart: 0,
    durationSec: 10, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
  });
}
const every = (sec: number) => Array.from({ length: Math.floor(9.61 / sec) }, (_, i) => i * sec);
/** The level of strings plucked every `sec`: a jump, then fading to `left` of it. */
const plucked = (sec: number, left: number) => (t: number) => (t < 0 ? 0 : 0.5 * left ** ((t % sec) / sec));

describe("one held sound", () => {
  it("wobbling on the tab's own note isn't a row of right notes", () => {
    const r = take(openA(1), (t) => 0.4 + 0.03 * Math.sin(t * 38), every(0.15));
    expect(r.match!.summary).toMatchObject({ hits: 0, clean: false });
    expect(localVerdict(r.measurements)).toMatchObject({ fix: "unclear", word: "Again" });
  });

  it("plucked notes are still right, and so are fast ones that hardly fade", () => {
    expect(take(openA(1), plucked(0.6, 0.2), every(0.6)).match!.summary.hits).toBe(16);
    expect(take(openA(0.25), plucked(0.15, 0.8), every(0.15)).match!.summary).toMatchObject({ hits: 64, unnamed: 0 });
  });

  it("extra plucks of the right note stay notes: they're extras, not one sound", () => {
    const r = take(openA(1), plucked(0.15, 0.3), every(0.15));
    expect(r.match!.summary.hits).toBe(16);
    expect(localVerdict(r.measurements).fix).toBe("extra_notes");
  });
});

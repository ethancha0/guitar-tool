import { describe, expect, it } from "vitest";
import { expandExercise, type Exercise } from "./exercise";
import { matchTake, type PlayedNote } from "./match";
import { buildReference, isSoundPattern, measureNote, measureNotes, soundFlags, type NoteSoundStats } from "./soundDescriptors";
import { SampleRing, TakeSegmenter } from "./takeBuffer";
import { checkTechniques, isGlide } from "./techniques";

const SR = 16000;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** A plucked string: a few harmonics with an exponential decay. */
function pluck(out: Float32Array, at: number, midi: number, opts: { amp?: number; decay?: number; noise?: number; len?: number; click?: number } = {}) {
  const f = hz(midi);
  const amp = opts.amp ?? 0.5;
  const decay = opts.decay ?? 1.2;
  const len = Math.round((opts.len ?? 1.5) * SR);
  const start = Math.round(at * SR);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SR;
    const env = Math.exp(-t / (decay / 4)) * Math.min(1, i / 16);
    let s = Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(4 * Math.PI * f * t) + 0.25 * Math.sin(6 * Math.PI * f * t);
    if (opts.noise && t > 0.01 && t < 0.25) s += opts.noise * rnd();
    if (opts.click && t < 0.02) s += opts.click * rnd() * 4;
    out[start + i] += amp * env * s * 0.5;
  }
}

/** A glide from one pitch to another over `dur`. */
function glide(out: Float32Array, at: number, from: number, to: number, dur: number) {
  const start = Math.round(at * SR);
  let phase = 0;
  for (let i = 0; i < Math.round((dur + 0.6) * SR) && start + i < out.length; i++) {
    const t = i / SR;
    const m = t < dur ? from + ((to - from) * t) / dur : to;
    phase += (2 * Math.PI * hz(m)) / SR;
    out[start + i] += 0.25 * Math.sin(phase) * Math.exp(-t);
  }
}

describe("sound descriptors", () => {
  const clean = new Float32Array(SR * 2);
  pluck(clean, 0.1, 33);
  const cleanStats = measureNote(clean, SR, { id: 0, startSec: 0.1, nextSec: null, midi: 33, string: 2 });
  const ref = buildReference([cleanStats, cleanStats, cleanStats])!;

  it("a clean note raises no flags against itself", () => {
    expect(cleanStats.clarity).toBeGreaterThan(0.6);
    expect(soundFlags(cleanStats, ref)).toEqual([]);
  });

  it("buzz: noisy high energy in the first 200 ms", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.1, 33, { noise: 0.6 });
    const s = measureNote(x, SR, { id: 1, startSec: 0.1, nextSec: null, midi: 33, string: 2 });
    expect(s.hfRatio).toBeGreaterThan(ref.hfRatio * 2.2);
    expect(soundFlags(s, ref)).toContain("buzz");
  });

  it("dead: dies far sooner than the clean note", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.1, 33, { decay: 0.12, len: 0.3 });
    const s = measureNote(x, SR, { id: 2, startSec: 0.1, nextSec: null, midi: 33, string: 2 });
    expect(s.sustainSec).toBeLessThan(ref.sustainSec * 0.4);
    expect(soundFlags(s, ref)).toContain("dead");
  });

  it("dead is not flagged when the next note simply cut it short", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.1, 33);
    pluck(x, 0.35, 33);
    const [a] = measureNotes(x, SR, [{ id: 3, startSec: 0.1, nextSec: 0.35, midi: 33, string: 2 }]);
    expect(a.cutByNext).toBe(true);
    expect(soundFlags(a, ref)).not.toContain("dead");
  });

  it("weak: attack well below the clean note", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.1, 33, { amp: 0.1 });
    const s = measureNote(x, SR, { id: 4, startSec: 0.1, nextSec: null, midi: 33, string: 2 });
    const typical = { attackDb: cleanStats.attackDb, collapseDb: null };
    expect(soundFlags(s, ref, { typical })).toContain("weak");
    // A legato note has no pluck of its own, so it is never "weak".
    expect(soundFlags(s, ref, { typical, noAttack: true })).not.toContain("weak");
    // The gain may have changed since setup, so the clean notes alone never say "weak".
    expect(soundFlags(s, ref)).not.toContain("weak");
  });

  it("a note stopped early on purpose is short, not dead", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.1, 33, { len: 0.22 });
    const s = measureNote(x, SR, { id: 8, startSec: 0.1, nextSec: 1, midi: 33, string: 2 });
    expect(s.sustainSec).toBeLessThan(ref.sustainSec);
    expect(soundFlags(s, ref)).toEqual([]);
  });

  it("only a pattern counts, not one odd note", () => {
    expect(isSoundPattern(2, 4)).toBe(false);
    expect(isSoundPattern(3, 20)).toBe(false);
    expect(isSoundPattern(3, 8)).toBe(true);
  });

  it("clank: a bright slap attack with little pitch under it", () => {
    const x = new Float32Array(SR * 2);
    pluck(x, 0.1, 28, { amp: 0.05, click: 1 });
    const s = measureNote(x, SR, { id: 7, startSec: 0.1, nextSec: null, midi: 28, string: 1 });
    expect(s.brightness).toBeGreaterThan(0.12);
    expect(soundFlags(s, ref, { slap: true })).toContain("clank");
  });
});

describe("techniques", () => {
  it("tells a slide (passes the frets between) from a hammer (jumps)", () => {
    const slide = new Float32Array(SR * 2);
    glide(slide, 0.1, 45, 50, 0.25);
    expect(isGlide(slide, SR, 0.15, 0.35, 45, 50)).toBe(true);
    const jump = new Float32Array(SR * 2);
    pluck(jump, 0.1, 45, { len: 0.25 });
    pluck(jump, 0.35, 50, { amp: 0.4 });
    expect(isGlide(jump, SR, 0.15, 0.35, 45, 50)).toBe(false);
  });

  const ex: Exercise = {
    label: "h",
    bpm: 60,
    reps: 1,
    beatsPerBar: 4,
    notes: [
      { string: 4, fret: 2, beat: 0, beats: 1, technique: "pluck" },
      { string: 4, fret: 5, beat: 1, beats: 1, technique: "hammer" },
      { string: 4, fret: 5, beat: 2, beats: 1, technique: "pluck" },
      { string: 4, fret: 2, beat: 3, beats: 1, technique: "pull" },
    ],
  };
  const exp = expandExercise(ex);
  const stat = (id: number, attackDb: number): NoteSoundStats => ({ id, attackDb, hfRatio: 0.01, brightness: 0.01, sustainSec: 1, cutByNext: true, clarity: 0.9, bodyDb: -6, collapseDb: 3 });

  it("a hammer that was plucked again, and a pull-off too quiet", () => {
    const played: PlayedNote[] = [
      { id: 0, timeMs: 0, midi: 45, kind: "pluck" },
      { id: 1, timeMs: 1000, midi: 48, kind: "pluck" },
      { id: 2, timeMs: 2000, midi: 48, kind: "pluck" },
      { id: 3, timeMs: 3000, midi: 45, kind: "change" },
    ];
    const m = matchTake(exp, played);
    const sound = new Map([stat(0, -10), stat(1, -10), stat(2, -10), stat(3, -24)].map((s) => [s.id, s]));
    const r = checkTechniques({ matches: m.notes, sound });
    expect(r.checks.map((c) => c.problem)).toEqual(["plucked again instead of hammering on", "pull-off too quiet"]);
    expect(r.counts.hammer).toMatchObject({ asked: 1, ok: 0, plucked: 1 });
    expect(r.counts.pull).toMatchObject({ asked: 1, ok: 0, weak: 1 });
  });

  it("a good hammer and pull-off pass", () => {
    const played: PlayedNote[] = [
      { id: 0, timeMs: 0, midi: 45, kind: "pluck" },
      { id: 1, timeMs: 1000, midi: 48, kind: "change" },
      { id: 2, timeMs: 2000, midi: 48, kind: "pluck" },
      { id: 3, timeMs: 3000, midi: 45, kind: "change" },
    ];
    const m = matchTake(exp, played);
    const sound = new Map([stat(0, -10), stat(1, -13), stat(2, -10), stat(3, -14)].map((s) => [s.id, s]));
    const r = checkTechniques({ matches: m.notes, sound });
    expect(r.checks.every((c) => c.ok)).toBe(true);
  });

  it("only the trained model can say a slap wasn't one", () => {
    const slaps = expandExercise({ ...ex, notes: ex.notes.map((n) => ({ ...n, technique: "slap" as const })) });
    const m = matchTake(slaps, slaps.map((e, id) => ({ id, timeMs: e.timeMs, midi: e.midi, kind: "pluck" as const })));
    // One bright enough to be sure of, three that could be anything.
    const sound = new Map([stat(0, -10), stat(1, -10), stat(2, -10), stat(3, -10)].map((s) => [s.id, s.id === 0 ? { ...s, brightness: 0.2 } : s]));
    const without = checkTechniques({ matches: m.notes, sound });
    expect(without.checks.map((c) => c.ok)).toEqual([true]);
    expect(without.counts.slap).toMatchObject({ asked: 1, ok: 1 });
    expect(without.slap?.hits).toBe(4);
    const finger = { finger: 0.9, muted: 0, pick: 0, slap: 0.1, pop: 0, dead: 0, harmonic: 0 };
    const withModel = checkTechniques({ matches: m.notes, sound, style: new Map(slaps.map((_, id) => [id, finger])) });
    expect(withModel.checks.map((c) => c.problem)).toEqual(Array(4).fill("slap not percussive enough"));
  });
});

describe("rolling buffer", () => {
  it("slices a stretch back out of the ring, across the wrap", () => {
    const ring = new SampleRing(100, 1);
    for (let b = 0; b < 15; b++) {
      const block = new Float32Array(10).map((_, i) => b * 10 + i);
      ring.push(block, b * 0.1);
    }
    expect(ring.startTime).toBeCloseTo(0.5);
    const { samples, startTime } = ring.slice(0.95, 1.25);
    expect(startTime).toBeCloseTo(0.95);
    expect(Array.from(samples.slice(0, 3))).toEqual([95, 96, 97]);
    expect(samples.length).toBe(30);
    expect(ring.slice(0, 0.4).samples.length).toBe(0);
  });

  it("a take ends after 1.5 s without a note once the string has faded", () => {
    const seg = new TakeSegmenter();
    expect(seg.note(1)).toEqual({ type: "start", time: 1 });
    expect(seg.note(1.4)).toBeNull();
    expect(seg.tick(2.5, 0.001)).toBeNull();
    expect(seg.tick(2.85, 0.001)).toBeNull();
    expect(seg.tick(2.95, 0.001)).toEqual({ type: "end", time: 2.95, reason: "silence" });
    expect(seg.playing).toBe(false);
  });

  it("a note left ringing keeps the take open, up to twice the silence", () => {
    const seg = new TakeSegmenter();
    seg.note(0);
    expect(seg.tick(2, 0.3)).toBeNull();
    expect(seg.tick(3.1, 0.3)?.type).toBe("end");
  });
});

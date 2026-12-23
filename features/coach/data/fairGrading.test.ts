import { describe, expect, it } from "vitest";
import type { SynthNote, TrackTab } from "@/features/player/data/trackSynth";
import { analyzeTake, type RawNote } from "./analyzeTake";
import { expandExercise, expandGhosts, type Exercise } from "./exercise";
import { matchTake, type PlayedNote } from "./match";
import { barResults } from "./songPlan";
import { sectionExercise } from "./tabSection";
import { SampleRing, takeSound } from "./takeBuffer";
import { deadNotes, localVerdict } from "./takeSummary";
import { isBump } from "./turns";

// Bugs found by the 23 December 2026 audit: the player was praised or blamed for
// things the app got wrong (docs/ai-coach-audit.md, items 46 to 54).

const SR = 16000;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

const line: Exercise = {
  label: "Line",
  bpm: 120,
  reps: 1,
  beatsPerBar: 4,
  notes: [0, 1, 2, 3, 4, 5, 6, 7].map((beat) => ({ string: 2, fret: [0, 2, 3, 5][beat % 4], beat, beats: 1, technique: "pluck" as const })),
};
const expected = expandExercise(line);
const heard = (o: Partial<Record<number, Partial<PlayedNote>>> = {}): PlayedNote[] =>
  expected.map((e, id) => ({ id, timeMs: e.timeMs, midi: e.midi, kind: "pluck", ...o[id] }));

/** A take recorded through an input that delivers everything `delay` seconds late. */
function recorded(delay: number, dead: readonly number[], unnamed: readonly number[] = []) {
  const begin = 0.5;
  const out = new Float32Array(SR * 6);
  expected.forEach((e, k) => {
    const start = Math.round((begin + delay + e.timeMs / 1000) * SR);
    const fall = dead.includes(k) ? 0.02 : 0.6;
    for (let i = 0; i < 0.49 * SR; i++) {
      const t = i / SR;
      const w = 2 * Math.PI * hz(e.midi) * t;
      out[start + i] += 0.25 * Math.exp(-t / fall) * Math.min(1, i / 16) * (Math.sin(w) + 0.5 * Math.sin(2 * w));
    }
  });
  const ring = new SampleRing(SR, 10);
  ring.push(out, 0);
  const notes: RawNote[] = expected.map((e, id) => ({ id, ctx: begin + e.timeMs / 1000, timeMs: e.timeMs, midi: unnamed.includes(id) ? null : e.midi, cents: 0, kind: "pluck" }));
  const { samples, startTime } = takeSound(ring, begin - 0.2, delay, 6);
  return analyzeTake({
    mode: "coach", exercise: line, expected, section: null, notes, samples, sampleRate: SR, samplesStart: startTime,
    durationSec: 5, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
  });
}

describe("sound is measured where the note is, whatever the input delay", () => {
  for (const delay of [0, 0.03, 0.08, 0.15]) {
    it(`dead notes at ${delay * 1000} ms`, () => {
      const r = recorded(delay, [1, 4, 6]);
      expect([...deadNotes(r.measurements)].sort()).toEqual([1, 4, 6]);
      expect(deadNotes(recorded(delay, []).measurements).size).toBe(0);
    });
  }
});

describe("a pluck whose pitch wasn't heard", () => {
  it("isn't praised when there are many", () => {
    const m = matchTake(expected, heard({ 1: { midi: null }, 2: { midi: null }, 5: { midi: null } }));
    expect(m.summary).toMatchObject({ hits: 8, unnamed: 3, clean: false });
    expect(matchTake(expected, heard({ 1: { midi: null } })).summary).toMatchObject({ unnamed: 1, clean: true });
  });

  it("gets 'play it again', not 'clean', and not a mistake", () => {
    const v = localVerdict(recorded(0, [], [1, 2, 5]).measurements);
    expect(v).toMatchObject({ fix: "unclear", word: "Again", nextBpm: 120 });
  });

  it("is still checked for being dead", () => {
    expect(localVerdict(recorded(0.05, [1, 2, 5], [1, 2, 5]).measurements).fix).toBe("dead");
  });

  it("never counts for or against slaps", () => {
    const slaps = expandExercise({ ...line, notes: line.notes.map((n) => ({ ...n, technique: "slap" as const })) });
    const m = matchTake(slaps, slaps.map((e, id) => ({ id, timeMs: e.timeMs, midi: null, kind: "pluck" as const })));
    expect(m.summary).toMatchObject({ unnamed: 0, clean: true });
  });

  it("doesn't take the place of the note right after it", () => {
    // A finger landing 10 ms early, then the real note 80 ms late.
    const m = matchTake(expected, [...heard({ 3: { timeMs: expected[3].timeMs + 80 } }), { id: 99, timeMs: expected[3].timeMs - 10, midi: null, kind: "pluck" }]);
    expect(m.notes[3]).toMatchObject({ verdict: "hit", offsetMs: 80 });
    expect(m.extras.map((n) => n.id)).toEqual([99]);
  });

  it("leaves a bar out, or fails it when the notes were dead", () => {
    const m = matchTake(expected, heard({ 5: { midi: null }, 6: { midi: null } }));
    const o = { bpm: 120, beatsPerBar: 4, barOffset: 0, complete: true, unsure: new Set<number>() };
    expect(barResults(m, o)).toEqual([{ bar: 1, clean: true }]);
    expect(barResults(m, { ...o, dead: new Set([5]) })).toEqual([{ bar: 1, clean: true }, { bar: 2, clean: false }]);
  });
});

describe("ghost notes in the tab", () => {
  const withGhosts: Exercise = { ...line, ghosts: [{ string: 2, beat: 0.5 }, { string: 2, beat: 2.5 }, { string: 1, beat: 5.5 }] };
  const ghosts = expandGhosts(withGhosts);
  const thumps = (midi: number | null): PlayedNote[] => ghosts.map((g, i) => ({ id: 50 + i, timeMs: g.timeMs + 10, midi, kind: "pluck" }));

  it("played, they aren't extras; left out, they aren't missed", () => {
    for (const midi of [null, 31]) {
      const m = matchTake(expected, [...heard(), ...thumps(midi)], Infinity, ghosts);
      expect(m.extras).toEqual([]);
      expect(m.ghosts).toHaveLength(3);
      expect(m.summary.clean).toBe(true);
    }
    expect(matchTake(expected, heard(), Infinity, ghosts).summary).toMatchObject({ expected: 8, missed: 0, clean: true });
    // Without them written, the same thumps are extras.
    expect(matchTake(expected, [...heard(), ...thumps(null)]).summary).toMatchObject({ extras: 3, clean: false });
  });

  it("don't hide a missed or wrong note", () => {
    const missing = heard().filter((n) => n.id !== 2);
    expect(matchTake(expected, [...missing, ...thumps(null)], Infinity, ghosts).notes[2].verdict).toBe("missed");
    expect(matchTake(expected, [...heard({ 2: { midi: 44 } }), ...thumps(null)], Infinity, ghosts).notes[2].verdict).toBe("wrong");
  });

  it("come through from the tab", () => {
    const note = (beat: number, o: Partial<SynthNote>): SynthNote => ({
      scoreTime: beat / 2, scoreDuration: 0.5, midi: 33, velocity: 0.8, string: 2, fret: 0, pos: { bar: 0, voice: 0, beat },
      meta: { beatInBar: beat, durationBeats: 1, timeSig: [4, 4], occurrence: 1, bpm: 120 }, ...o,
    });
    const tab: TrackTab = { notes: [note(0, {}), note(1, { dead: true, string: 1 }), note(2, { fret: 3 })], stringCount: 4, trackName: null, barCount: 1, timeSignatures: [] };
    const built = sectionExercise(tab, { fromBar: 1, toBar: 1, speedPercent: 100 }, "Song")!;
    expect(built.exercise.notes).toHaveLength(2);
    expect(built.exercise.ghosts).toEqual([{ string: 1, beat: 1 }]);
  });
});

describe("a knocked string", () => {
  it("isn't a take, but a short exercise and a click take are", () => {
    expect(isBump({ notes: 1, clicked: false, matched: false })).toBe(true);
    expect(isBump({ notes: 3, clicked: false, matched: false })).toBe(false);
    expect(isBump({ notes: 2, clicked: false, matched: true })).toBe(false);
    expect(isBump({ notes: 1, clicked: true, matched: true })).toBe(false);
  });
});

describe("sounds between the notes", () => {
  const n8 = expected.length;
  /** The line played right, plus sounds of a given loudness 120 ms before some notes. */
  function withSounds(db: number, before: readonly number[], midi: number | null, more: RawNote[] = [], hold = 0.36) {
    const x = new Float32Array(SR * 6);
    const tone = (sec: number, m: number, amp: number, len: number) => {
      for (let i = 0; i < len * SR; i++) x[Math.round(sec * SR) + i] += amp * Math.exp(-i / SR / 0.6) * Math.sin((2 * Math.PI * hz(m) * i) / SR);
    };
    const notes: RawNote[] = [];
    expected.forEach((e, id) => {
      const at = 0.5 + e.timeMs / 1000;
      // Let go before the next note, as a real finger does.
      tone(at, e.midi, 0.4, hold);
      notes.push({ id, ctx: at, timeMs: e.timeMs, midi: e.midi, cents: 0, kind: "pluck" });
    });
    before.forEach((k, i) => {
      const at = 0.5 + expected[k].timeMs / 1000 - 0.12;
      tone(at, midi ?? 40, 0.4 * 10 ** (db / 20), 0.08);
      notes.push({ id: n8 + i, ctx: at, timeMs: expected[k].timeMs - 120, midi, cents: 0, kind: "pluck" });
    });
    return analyzeTake({
      mode: "coach", exercise: line, expected, section: null, notes: [...notes, ...more], samples: x, sampleRate: SR, samplesStart: 0,
      durationSec: 5, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
    });
  }

  it("a finger landing isn't an extra note, nor a weak one", () => {
    for (const midi of [null, 28]) {
      const r = withSounds(-20, [1, 2, 3, 5, 6, 7], midi);
      expect(r.match!.extras).toEqual([]);
      expect(r.match!.summary.clean).toBe(true);
      expect(r.measurements.sound.counts.weak).toBeUndefined();
      expect(r.played).toHaveLength(n8);
    }
  });

  it("extra notes really played still count, and the take isn't called clean", () => {
    const r = withSounds(-3, [2, 5, 7], 28, [], 0.49);
    expect(r.match!.extras).toHaveLength(3);
    const v = localVerdict(r.measurements);
    expect(v).toMatchObject({ fix: "extra_notes", word: "Close", nextBpm: 120 });
  });

  it("the pitch sagging as a finger lets go isn't a note; a hammer-on nobody wrote is", () => {
    const change = (step: number): RawNote[] => [2, 4, 6].map((k, i) => ({ id: 80 + i, ctx: 0.5 + expected[k].timeMs / 1000 + 0.25, timeMs: expected[k].timeMs + 250, midi: expected[k].midi + step, cents: 0, kind: "change" }));
    expect(withSounds(0, [], null, change(-1)).match!.extras).toEqual([]);
    expect(withSounds(0, [], null, change(1)).match!.extras).toHaveLength(3);
  });

  it("a quiet note that was written is still a note", () => {
    const soft = expected.map((e, id) => ({ id, ctx: 0.5 + e.timeMs / 1000, timeMs: e.timeMs, midi: e.midi, cents: 0, kind: "pluck" as const }));
    const x = new Float32Array(SR * 6);
    soft.forEach((q) => {
      for (let i = 0; i < 0.4 * SR; i++) x[Math.round(q.ctx * SR) + i] = (q.id === 3 ? 0.02 : 0.4) * Math.exp(-i / SR / 0.6) * Math.sin((2 * Math.PI * hz(q.midi) * i) / SR);
    });
    const r = analyzeTake({
      mode: "coach", exercise: line, expected, section: null, notes: soft, samples: x, sampleRate: SR, samplesStart: 0,
      durationSec: 5, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
    });
    expect(r.match!.summary).toMatchObject({ hits: 8, extras: 0 });
  });
});

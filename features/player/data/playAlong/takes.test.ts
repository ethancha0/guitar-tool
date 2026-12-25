import { describe, expect, it } from "vitest";
import type { NoteResult, Verdict } from "./playAlongSession";
import type { TakeAudio } from "./takeRecorder";
import { makeTake, noteClip, notesToCheck, wholeClip } from "./takes";
import type { ScoredNote } from "./usePlayAlong";

const note = (id: number, audioTime: number, beats = 1): ScoredNote => ({
  id,
  scoreTime: audioTime,
  audioTime,
  midi: 40,
  bar: id,
  key: `k${id}`,
  meta: { beatInBar: 0, durationBeats: beats, timeSig: [4, 4], occurrence: 1, bpm: 120 },
});
const result = (id: number, verdict: Verdict, offsetMs: number | null): NoteResult => ({
  id,
  verdict,
  offsetMs,
  playedMidi: null,
  final: true,
});
/** 10 s of song from 20 s in, at `rate`, with half a second of pre-roll. */
const sound = (rate = 1): TakeAudio => {
  const span = 10 / rate;
  return {
    sampleRate: 100,
    samples: new Float32Array(Math.round((span + 1.5) * 100)),
    startCtx: 99.5,
    endCtx: 100 + span,
    markers: [{ ctxTime: 100, mediaTime: 20, rate, running: true }],
    latencySec: 0.2,
  };
};

describe("makeTake", () => {
  it("keeps only the judged notes it covers", () => {
    const notes = [note(1, 15), note(2, 21), note(3, 25), note(4, 35), note(5, 26)];
    const t = makeTake(1, sound(), notes, [
      result(1, "perfect", 0),
      result(2, "good", 10),
      result(3, "miss", null),
      result(4, "perfect", 0),
    ])!;
    expect(t.notes.map((n) => n.note.id)).toEqual([2, 3]);
    expect(t.accuracyPct).toBe(50);
    expect(t.bars).toEqual({ from: 2, to: 3 });
  });

  it("is null when nothing was judged", () => {
    expect(makeTake(1, sound(), [note(1, 21)], [])).toBeNull();
  });
});

describe("noteClip", () => {
  const clipOf = (n: ScoredNote, r: NoteResult, rate = 1) => {
    const t = makeTake(1, sound(rate), [n], [r])!;
    return noteClip(t, t.notes[0])!;
  };

  it("plays a missed note's due moment", () => {
    // Due 2 s in, plus 0.5 pre-roll and 0.2 delay.
    const c = clipOf(note(1, 22), result(1, "miss", null));
    expect(c.from).toBeCloseTo(2.7 - 0.3);
    expect(c.noteAt).toBeCloseTo(0.3);
    expect(c.mediaFrom).toBeCloseTo(21.7);
  });

  it("includes a late pluck and the note's whole length", () => {
    const c = clipOf(note(1, 22, 4), result(1, "late", 150));
    expect(c.from).toBeCloseTo(2.4);
    expect(c.from + c.duration).toBeCloseTo(2.85 + 2.2);
  });

  it("stretches with the speed", () => {
    const c = clipOf(note(1, 22), result(1, "perfect", 0), 0.5);
    expect(c.from).toBeCloseTo(4.7 - 0.3);
    expect(c.mediaFrom).toBeCloseTo(22 - 0.15);
    expect(c.noteLength).toBeCloseTo(1);
  });

  it("starts the whole take just before its first note", () => {
    const t = makeTake(1, sound(), [note(1, 24)], [result(1, "perfect", 0)])!;
    expect(wholeClip(t)!.from).toBeCloseTo(3.7);
    expect(wholeClip(t)!.mediaFrom).toBeCloseTo(23);
  });
});

it("notesToCheck skips the clean notes, unless all are clean", () => {
  const notes = [note(1, 21), note(2, 22)];
  const one = makeTake(1, sound(), notes, [result(1, "perfect", 0), result(2, "miss", null)])!;
  expect(notesToCheck(one).map((n) => n.note.id)).toEqual([2]);
  const clean = makeTake(1, sound(), notes, [result(1, "perfect", 0), result(2, "good", 60)])!;
  expect(notesToCheck(clean)).toHaveLength(2);
});

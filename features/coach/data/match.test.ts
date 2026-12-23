import { describe, expect, it } from "vitest";
import { expandExercise, parseExercise, repBeats, totalBars, type Exercise } from "./exercise";
import { alignFree, bandOf, gapSpreadMs, matchTake, rhythmSlip, transcribe, type PlayedNote } from "./match";

const hammer: Exercise = {
  label: "Hammer A to C",
  bpm: 60,
  reps: 2,
  beatsPerBar: 4,
  notes: [
    { string: 4, fret: 2, beat: 0, beats: 1, technique: "pluck" },
    { string: 4, fret: 5, beat: 1, beats: 1, technique: "hammer" },
  ],
};

const play = (expected: ReturnType<typeof expandExercise>, offsets: number[], overrides: Partial<PlayedNote>[] = []): PlayedNote[] =>
  expected.map((e, i) => ({ id: i, timeMs: e.timeMs + offsets[i], midi: e.midi, kind: "pluck", ...overrides[i] }));

describe("exercise", () => {
  it("expands reps on whole bars with times, pitches and bar positions", () => {
    const exp = expandExercise(hammer);
    expect(repBeats(hammer)).toBe(4);
    expect(totalBars(hammer)).toBe(2);
    expect(exp.map((e) => e.timeMs)).toEqual([0, 1000, 4000, 5000]);
    expect(exp[1]).toMatchObject({ midi: 43 + 5, technique: "hammer", bar: 1, beatInBar: 2, rep: 0 });
    expect(exp[2]).toMatchObject({ bar: 2, beatInBar: 1, rep: 1 });
  });

  it("cleans a model's exercise: clamps, sorts, and never starts on a legato note", () => {
    const ex = parseExercise({
      label: "",
      bpm: 500,
      reps: 99,
      beatsPerBar: 4,
      notes: [
        { string: 9, fret: 40, beat: 1, beats: 1, technique: "pluck" },
        { string: 1, fret: 3, beat: 0, beats: 0, technique: "slide" },
      ],
    });
    expect(ex).not.toBeNull();
    expect(ex!.bpm).toBe(220);
    expect(ex!.reps).toBe(16);
    expect(ex!.label).toBe("Exercise");
    expect(ex!.notes[0]).toMatchObject({ string: 1, technique: "pluck", beats: 1 });
    expect(ex!.notes[1]).toMatchObject({ string: 4, fret: 24 });
  });

  it("rejects what can't be played", () => {
    expect(parseExercise({ bpm: 60, notes: [] })).toBeNull();
    expect(parseExercise({ bpm: "fast", notes: [{ string: 1, fret: 0, beat: 0 }] })).toBeNull();
    expect(parseExercise(null)).toBeNull();
  });
});

/** A line like the owner's: four quarter notes, then one on the "and", at 56 bpm. */
const line: Exercise = {
  label: "Verse",
  bpm: 56,
  reps: 1,
  beatsPerBar: 4,
  notes: [
    ...[0, 1].map((beat) => ({ string: 2, fret: 1, beat, beats: 1, technique: "pluck" as const })),
    ...[2, 3].map((beat) => ({ string: 1, fret: 1, beat, beats: 1, technique: "pluck" as const })),
    ...[3.5, 4.5, 5.5].map((beat) => ({ string: 2, fret: 3, beat, beats: 1, technique: "pluck" as const })),
    ...[6.5, 7].map((beat) => ({ string: 2, fret: 5, beat, beats: 0.5, technique: "pluck" as const })),
  ],
};

describe("right notes at the wrong time", () => {
  const exp = expandExercise(line);
  // The fourth note held a whole beat instead of half, and everything after it behind.
  const held = play(exp, [-20, 15, 20, -10, 540, 450, 225, 330, 250]);

  it("calls them late, not missed and extra", () => {
    const r = matchTake(exp, held);
    expect(r.notes.map((n) => n.verdict)).toEqual(["hit", "hit", "hit", "hit", "late", "late", "late", "late", "late"]);
    expect(r.extras).toEqual([]);
    expect(r.summary).toMatchObject({ hits: 4, late: 5, early: 0, missed: 0, wrong: 0, clean: false });
  });

  it("finds the one wait that went wrong", () => {
    const s = rhythmSlip(matchTake(exp, held).notes)!;
    expect(s.at.expected.id).toBe(exp[4].id);
    expect([Math.round(s.writtenMs), Math.round(s.playedMs)]).toEqual([536, 1086]);
    expect(rhythmSlip(matchTake(exp, play(exp, exp.map(() => 20))).notes)).toBeNull();
    // A smaller wobble before it isn't the one.
    expect(rhythmSlip(matchTake(exp, play(exp, [50, -50, 145, 100, 540, 145, -200, 330, 300])).notes)!.at.expected.id).toBe(exp[4].id);
  });

  it("still calls a note that never came missed, and a wrong one wrong", () => {
    const some = held.filter((n) => n.id !== 6).map((n) => (n.id === 1 ? { ...n, midi: n.midi! + 2 } : n));
    const r = matchTake(exp, some);
    expect(r.notes[1].verdict).toBe("wrong");
    expect(r.summary).toMatchObject({ missed: 1, wrong: 1, late: 4 });
  });

  it("doesn't take a note with no pitch, or one past the next note, for a late one", () => {
    const e = [exp[0], exp[1]];
    expect(matchTake(e, [{ id: 0, timeMs: 400, midi: null, kind: "pluck" }]).summary).toMatchObject({ late: 0, missed: 2, extras: 1 });
    const fast = expandExercise({ ...line, bpm: 200 });
    expect(matchTake([fast[0], fast[1]], [{ id: 0, timeMs: 5, midi: 34, kind: "pluck" }, { id: 1, timeMs: 750, midi: 34, kind: "pluck" }]).notes[1].verdict).toBe("missed");
  });

  it("while playing: not missed until it can't come any more, and an early one waits for the real one", () => {
    const four = held.slice(0, 4);
    const at = (ms: number, notes = four) => matchTake(exp, notes, exp[4].timeMs + ms);
    expect(at(300).notes[4]).toMatchObject({ verdict: "missed", final: false });
    expect(at(650).notes[4]).toMatchObject({ verdict: "missed", final: true });
    // Gone past it: known at once.
    const past = matchTake(exp, [...four, { ...held[5], timeMs: exp[5].timeMs }], exp[5].timeMs + 1);
    expect(past.notes[4]).toMatchObject({ verdict: "missed", final: true });
    // The same pitch 400 ms ahead of the fifth note is neither it nor an extra yet.
    const ahead = matchTake(exp, [{ id: 0, timeMs: exp[5].timeMs - 400, midi: exp[5].midi, kind: "pluck" }, { id: 1, timeMs: exp[4].timeMs, midi: exp[4].midi, kind: "pluck" }], exp[5].timeMs - 200);
    expect(ahead.notes[5].played).toBeNull();
    expect(ahead.extras).toEqual([]);
  });
});

describe("matchTake", () => {
  const exp = expandExercise(hammer);

  it("bands timing: tight under 25, loose to 60, off beyond", () => {
    const r = matchTake(exp, play(exp, [10, -40, 80, 0]));
    expect(r.notes.map((n) => n.band)).toEqual(["tight", "loose", "off", "tight"]);
    expect(r.summary).toMatchObject({ hits: 4, missed: 0, extras: 0, tight: 2, loose: 1, off: 1, meanAbsMs: 33, biasMs: 13, clean: false });
    expect(bandOf(24, "hit")).toBe("tight");
    expect(bandOf(60, "hit")).toBe("loose");
    expect(bandOf(10, "wrong")).toBe("off");
  });

  it("is clean when every note lands within the loose band", () => {
    expect(matchTake(exp, play(exp, [5, -12, 30, 0])).summary.clean).toBe(true);
  });

  it("accepts the right note an octave off (low strings are often heard that way)", () => {
    const r = matchTake(exp, play(exp, [0, 0, 0, 0], [{ midi: exp[0].midi - 12 }]));
    expect(r.notes[0].verdict).toBe("hit");
  });

  it("calls a nearby wrong pitch wrong, and nothing near missed", () => {
    const played = play(exp, [0, 0, 0, 0], [{}, { midi: exp[1].midi + 1 }]).filter((_, i) => i !== 3);
    const r = matchTake(exp, played);
    expect(r.notes.map((n) => n.verdict)).toEqual(["hit", "wrong", "hit", "missed"]);
    expect(r.summary).toMatchObject({ wrong: 1, missed: 1, extras: 0 });
  });

  it("one stray note never shifts the rest", () => {
    const played = [...play(exp, [0, 0, 0, 0]), { id: 99, timeMs: 520, midi: exp[1].midi, kind: "pluck" as const }];
    const r = matchTake(exp, played);
    expect(r.notes.every((n) => n.verdict === "hit" && n.offsetMs === 0)).toBe(true);
    expect(r.extras.map((e) => e.id)).toEqual([99]);
  });

  it("a stray just before a note loses to the note's real, closer pluck", () => {
    const played = [{ id: 50, timeMs: 900, midi: exp[1].midi, kind: "pluck" as const }, ...play(exp, [0, 20, 0, 0])];
    const r = matchTake(exp, played);
    expect(r.notes[1].offsetMs).toBe(20);
    expect(r.extras.map((e) => e.id)).toEqual([50]);
  });

  it("an unnamed pluck matches on timing alone", () => {
    const r = matchTake(exp, play(exp, [0, 0, 0, 0], [{ midi: null }]));
    expect(r.notes[0].verdict).toBe("hit");
  });

  it("live: notes still to come are not final and not missed yet", () => {
    const r = matchTake(exp, play(exp, [0, 0, 0, 0]).slice(0, 1), 1100);
    expect(r.notes[0].final).toBe(true);
    expect(r.notes[1].final).toBe(false);
    expect(r.summary.expected).toBe(1);
  });
});

describe("free play", () => {
  it("transcribes note names and gaps, and measures steadiness", () => {
    const played: PlayedNote[] = [0, 500, 1000, 1600].map((t, i) => ({ id: i, timeMs: t, midi: 33 + i, kind: "pluck" }));
    const t = transcribe(played);
    expect(t.map((n) => n.name)).toEqual(["A1", "A#1", "B1", "C2"]);
    expect(t[1].gapMs).toBe(500);
    expect(gapSpreadMs(played)).toBe(47);
  });
});

describe("alignFree (no click)", () => {
  const exp = expandExercise(hammer);
  it("finds the notes after some noodling and undoes the player's tempo", () => {
    const played: PlayedNote[] = [
      { id: 90, timeMs: 0, midi: 30, kind: "pluck" },
      ...exp.map((e, i) => ({ id: i, timeMs: 2000 + e.timeMs * 0.8, midi: e.midi, kind: "pluck" as const })),
    ];
    const a = alignFree(exp, played, hammer.notes.length)!;
    expect(a.scale).toBeCloseTo(0.8, 2);
    const m = matchTake(exp.slice(0, a.expectedCount), a.played);
    expect(m.summary).toMatchObject({ hits: 4, missed: 0, extras: 1 });
  });

  it("one rep of a two-rep exercise is judged as one rep", () => {
    const played = exp.slice(0, 2).map((e, i) => ({ id: i, timeMs: 500 + e.timeMs, midi: e.midi, kind: "pluck" as const }));
    expect(alignFree(exp, played, hammer.notes.length)?.expectedCount).toBe(2);
  });

  it("other notes are not an attempt", () => {
    const played = [30, 31, 32, 33].map((midi, i) => ({ id: i, timeMs: i * 400, midi, kind: "pluck" as const }));
    expect(alignFree(exp, played, hammer.notes.length)).toBeNull();
  });
});

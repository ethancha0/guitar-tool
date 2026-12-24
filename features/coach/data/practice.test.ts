import { describe, expect, it } from "vitest";
import { analyzeTake } from "./analyzeTake";
import { exerciseKey } from "./demo";
import { expandExercise, type Exercise } from "./exercise";
import { labTake, TUNES, type LabNote } from "./labStudents";
import { hardNotes, isObvious, Practice, troubleSpots, type Step } from "./practice";
import { localVerdict } from "./takeSummary";

const walk: Exercise = { ...TUNES[0], bpm: 80 };
const sentences = (say: string) => say.split(/[.!?](?:\s|$)/).filter(Boolean).length;

type Change = (n: LabNote, i: number, all: LabNote[]) => LabNote | null;
const take = (ex: Exercise, change: Change = (n) => n) => {
  const expected = expandExercise(ex);
  const written: LabNote[] = expected.map((e) => ({ timeMs: e.timeMs, midi: e.midi }));
  return analyzeTake(labTake(ex, expected, written.map(change).filter((n) => n !== null))).measurements;
};
const wrongAt = (...at: number[]): Change => (n, i) => (at.includes(i) ? { ...n, midi: n.midi! + 1 } : n);
const late = (ms: number): Change => (n) => ({ ...n, timeMs: n.timeMs + ms });
/** What's on the stand after a step. */
const then = (ex: Exercise, s: Step): Exercise => s.exercise ?? { ...ex, bpm: s.bpm ?? ex.bpm };

describe("the hard notes", () => {
  it("are the one that goes wrong and its neighbours, slower, looped", () => {
    const loop = hardNotes(walk, 4)!;
    expect(loop.notes.map((n) => [n.string, n.fret, n.beat])).toEqual([[2, 2, 0], [2, 3, 1], [3, 0, 2]]);
    expect(loop).toMatchObject({ bpm: 70, reps: 4, label: "Hard notes: Walk, quarter notes" });
    expect(hardNotes(walk, 0)!.notes.map((n) => n.fret)).toEqual([0, 3, 0]);
    expect(hardNotes(walk, 7)!.notes.map((n) => n.fret)).toEqual([0, 2, 2]);
  });
  it("never start on a hammer-on, and never go below 40 bpm", () => {
    const ex: Exercise = { ...walk, bpm: 44, notes: walk.notes.map((n, i) => (i === 3 ? { ...n, technique: "hammer" as const } : n)) };
    expect(hardNotes(ex, 4)!.notes[0].technique).toBe("pluck");
    expect(hardNotes(ex, 4)!.bpm).toBe(40);
  });
  it("of eighth notes fit half a bar, so a loop isn't mostly rest", () => {
    expect(hardNotes({ ...TUNES[1], bpm: 80 }, 4)!.beatsPerBar).toBe(2);
  });
  it("don't exist in something that short already", () => {
    expect(hardNotes({ ...walk, notes: walk.notes.slice(0, 4) }, 2)).toBeNull();
  });
  it("never go faster than the whole thing did", () => {
    expect(hardNotes({ ...walk, bpm: 35 }, 4)!.bpm).toBe(35);
  });
  it("bring the ghost notes between them", () => {
    const loop = hardNotes({ ...walk, ghosts: [{ string: 1, beat: 0.5 }, { string: 2, beat: 3.5 }, { string: 3, beat: 5.5 }, { string: 1, beat: 7.5 }] }, 4)!;
    expect(loop.ghosts).toEqual([{ string: 2, beat: 0.5 }, { string: 3, beat: 2.5 }]);
    expect(hardNotes(walk, 4)!.ghosts).toBeUndefined();
  });
  it("aren't the first ones when it's going round again that fails", () => {
    const twice = { ...walk, reps: 2 };
    const first = expandExercise(twice).findIndex((e) => e.rep === 1);
    const stopsThere = take(twice, (n, i) => (i < first ? n : null));
    expect(localVerdict(stopsThere).fix).toBe("stopped");
    expect(troubleSpots(stopsThere, "stopped")).toEqual([]);
    const waitsThere = take(twice, (n, i) => (i < first ? n : { ...n, timeMs: n.timeMs + 750 }));
    expect(localVerdict(waitsThere).fix).toBe("rhythm");
    expect(troubleSpots(waitsThere, "rhythm")).toEqual([]);
    // Stopping there in the first round is about that note.
    expect(troubleSpots(take(twice, (n, i) => (i < 5 ? n : null)), "stopped")).toEqual([5]);
  });
  it("aren't a place when it goes wrong all over", () => {
    const m = take(walk, wrongAt(0, 2, 3, 5, 6));
    expect(troubleSpots(m, "wrong_notes")).toEqual([]);
    expect(troubleSpots(take(walk, wrongAt(4)), "wrong_notes")).toEqual([4]);
  });
});

describe("the same mistake again", () => {
  it("loops the hard notes, then goes back to the whole thing at the old speed", () => {
    const p = new Practice();
    expect(p.after(take(walk, wrongAt(4)), null)).toMatchObject({ change: null, exercise: null, same: 1 });
    const drill = p.after(take(walk, wrongAt(4)), null);
    expect(drill.change).toBe("drill");
    expect(p.drilling(drill.exercise)).toBe(true);
    const back = p.after(take(drill.exercise!), null);
    expect(back.change).toBe("whole");
    expect(back.exercise).toEqual({ ...walk, bpm: 80 });
    expect(p.drilling(back.exercise)).toBe(false);
  });
  it("in another place is another mistake", () => {
    const p = new Practice();
    p.after(take(walk, wrongAt(2)), null);
    expect(p.after(take(walk, wrongAt(6)), null)).toMatchObject({ change: null, same: 1 });
  });
  it("with no place gets a slower click, and says so", () => {
    const p = new Practice();
    p.after(take(walk, late(75)), null);
    const s = p.after(take(walk, late(75)), null);
    expect(s).toMatchObject({ change: "slower", bpm: 70 });
    expect(s.say).toMatch(/slower/);
  });
  it("a clean take in between starts the count again", () => {
    const p = new Practice();
    p.after(take(walk, wrongAt(4)), null);
    expect(p.after(take(walk), null).bpm).toBe(85);
    expect(p.after(take(walk, wrongAt(4)), null).same).toBe(1);
  });
  it("goes to Claude when the loop doesn't help, and then not after every take", () => {
    const p = new Practice();
    let ex = walk;
    const steps: Step[] = [];
    for (let k = 0; k < 8; k++) {
      const s = p.after(take(ex, wrongAt(ex.notes.length === 3 ? 1 : 4)), null);
      steps.push(s);
      ex = then(ex, s);
    }
    const asked = steps.map((s, k) => (s.stuck ? k : -1)).filter((k) => k >= 0);
    expect(asked[0]).toBe(4);
    expect(steps[4].stuck).toEqual({ takes: 5, looped: true });
    expect(asked.length).toBe(asked.includes(7) ? 2 : 1);
  });
  it("goes to Claude when the loop is clean but the whole keeps failing", () => {
    const p = new Practice();
    let ex = walk;
    const steps: Step[] = [];
    for (let k = 0; k < 10 && !steps.at(-1)?.stuck; k++) {
      const s = p.after(take(ex, ex.notes.length === 3 ? undefined : wrongAt(4)), null);
      steps.push(s);
      ex = then(ex, s);
    }
    expect(steps.map((s) => s.change)).toEqual([null, "drill", "whole", null, "drill", "whole", null, null]);
    expect(steps.at(-1)!.stuck).toEqual({ takes: 6, looped: true });
  });
  it("is the browser's to answer until it's stuck, and what needs a judgement never is", () => {
    const p = new Practice();
    const first = p.after(take(walk, wrongAt(4)), null);
    expect(isObvious(first)).toBe(true);
    expect(isObvious(p.after(take(walk, wrongAt(4)), null))).toBe(true);
    expect(isObvious({ ...first, stuck: { takes: 5, looped: true } })).toBe(false);
    expect(isObvious(new Practice().after(take(walk, (n) => ({ ...n, midi: null })), null))).toBe(false);
  });
  it("forgets the loop when something else is set", () => {
    const p = new Practice();
    p.after(take(walk, wrongAt(4)), null);
    const loop = p.after(take(walk, wrongAt(4)), null).exercise!;
    const other: Exercise = { ...TUNES[1], bpm: 80 };
    p.after(take(other), null);
    expect(p.drilling(loop)).toBe(false);
  });
});

describe("the words", () => {
  const kinds: Array<[string, Change]> = [
    ["wrong note", wrongAt(4)],
    ["missed note", (n, i) => (i === 4 ? null : n)],
    ["missed many", (n, i) => (i % 3 === 1 ? null : n)],
    ["late", late(75)],
    ["early", late(-55)],
    ["wobbly", (n, i) => ({ ...n, timeMs: n.timeMs + (i % 2 ? 70 : -70) })],
    ["held", (n, i) => ({ ...n, timeMs: n.timeMs + (i > 3 ? 750 : 0) })],
    ["stopped", (n, i) => (i > 3 ? null : n)],
    ["clean", (n) => n],
  ];
  it.each(kinds)("%s: never the same line twice running, at most two sentences, and slower is said when it's slower", (_, change) => {
    const p = new Practice();
    let ex = walk;
    let before = "";
    for (let k = 0; k < 8; k++) {
      const s = p.after(take(ex, change), null);
      expect(s.say).not.toBe(before);
      expect(sentences(s.say)).toBeLessThanOrEqual(2);
      if (s.change !== "whole" && s.bpm! < ex.bpm) expect(s.say).toMatch(/slow/i);
      if (/slow/i.test(s.say)) expect(s.bpm!).toBeLessThan(ex.bpm);
      before = s.say;
      ex = then(ex, s);
    }
  });
  it("name the speed the click will play, held back by a song's goal", () => {
    const p = new Practice();
    for (let k = 0; k < 4; k++) {
      const s = p.after(take({ ...walk, bpm: 78 }), 80);
      expect(s.bpm).toBe(80);
      expect(s.say).not.toMatch(/83/);
    }
  });
  it("read well when it gets slower", () => {
    const p = new Practice();
    let ex = walk;
    const said: string[] = [];
    // The A string's open note, wrong every time, wherever it turns up.
    for (let k = 0; k < 8; k++) {
      const s = p.after(take(ex, (n, i) => (ex.notes[i % ex.notes.length].string === 2 && ex.notes[i % ex.notes.length].fret === 0 ? { ...n, midi: n.midi! + 1 } : n)), null);
      said.push(s.say);
      ex = then(ex, s);
    }
    expect(said.join(" ")).toMatch(/One to look for: the open note on the A string, an A\./);
    expect(said.join(" ")).not.toMatch(/\ba A\b|, an? [A-G]#?, a bit slower/);
  });
  it("the first time are the verdict's own", () => {
    const m = take(walk, wrongAt(4));
    expect(new Practice().after(m, null).say).toBe(localVerdict(m).say);
  });
  it("same notes at another speed are the same exercise", () => {
    expect(exerciseKey(walk)).toBe(exerciseKey({ ...walk, bpm: 60 }));
  });
});

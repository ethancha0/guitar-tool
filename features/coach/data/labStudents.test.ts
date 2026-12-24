import { describe, expect, it } from "vitest";
import { analyzeTake } from "./analyzeTake";
import { expandExercise } from "./exercise";
import { dice, isBlamed, isFair, labTake, listensUntil, playAs, STUDENTS, TUNES, type Student } from "./labStudents";
import { CLICK_TAIL_SEC } from "./pacing";
import { localVerdict } from "./takeSummary";

const named = (start: string): Student => STUDENTS.find((s) => s.name.startsWith(start))!;

/** Share of takes with a fair verdict, over every tuning exercise. */
function fairShare(s: Student, takes = 20): number {
  const rnd = dice(5);
  let fair = 0;
  let all = 0;
  for (const t of TUNES)
    for (const bpm of [60, 80, 100])
      for (let k = 0; k < takes; k++) {
        const ex = { ...t, bpm };
        const expected = expandExercise(ex);
        all++;
        if (isFair(s, localVerdict(analyzeTake(labTake(ex, expected, playAs(s, expected, bpm, rnd), CLICK_TAIL_SEC)).measurements).fix)) fair++;
      }
  return fair / all;
}

describe("the lab's students", () => {
  it("play the same take from the same dice", () => {
    const expected = expandExercise(TUNES[0]);
    const once = () => playAs(named("Shaky"), expected, 80, dice(3));
    expect(once()).toEqual(once());
    expect(playAs(named("Shaky"), expected, 80, dice(4))).not.toEqual(once());
  });

  it("notes after the coach stopped listening aren't given to it", () => {
    const ex = TUNES[0];
    const expected = expandExercise(ex);
    const until = listensUntil(expected, CLICK_TAIL_SEC);
    const notes = labTake(ex, expected, [{ timeMs: until + 1, midi: 40 }, { timeMs: 0, midi: 28 }], CLICK_TAIL_SEC).notes;
    expect(notes.map((n) => n.midi)).toEqual([28]);
  });

  it("only right notes can be blamed unfairly", () => {
    expect(isBlamed(named("Comes in"), "wrong_notes")).toBe(true);
    expect(isBlamed(named("Comes in"), "rhythm")).toBe(false);
    expect(isBlamed(named("Plays one wrong"), "missed")).toBe(false);
  });
});

describe("the coach is fair to", () => {
  it.each(["Steady", "Shaky", "Comes in", "Slows down", "Always a bit late", "Always a bit early", "Plays one wrong", "Leaves one", "Last two", "Stops halfway", "Adds notes"])("%s", (who) => {
    expect(fairShare(named(who))).toBeGreaterThan(0.88);
  });
  // Lower because a same-note exercise hides where the slip was, or it's now and then a real wobble.
  it.each(["Ordinary", "Holds a note half", "Holds a note a beat"])("%s, most of the time", (who) => {
    expect(fairShare(named(who))).toBeGreaterThan(0.75);
  });
});

import { describe, expect, it } from "vitest";
import type { TrackTab } from "@/features/player/data/trackSynth";
import { expandExercise } from "./exercise";
import { matchTake } from "./match";
import {
  barResults, barStatus, cleanInRow, cleanParts, draftSteps, emptyPlan, goalLine, guessParts, isDay, lessonResult, openingLine, pace, parsePlan,
  partRanges, partAsked, sectionAsked, partsFromTab, partsNamed, planContext, progress, recordTake, setGoal, setNote, setParts, songBars, songView, todays, tooMany,
  type Part, type SongBars, type SongPlan,
} from "./songPlan";

/** Each letter is a bar; the same letter is the same notes; "." is a rest. */
const song = (s: string): SongBars => ({ count: s.length, sigs: [...s].map((c) => (c === "." ? "" : c)), playable: [...s].map((c) => c !== ".") });
const D1 = "2026-12-23";
const D2 = "2026-12-24";
const FULL = "abcd" + "efghefgh" + "ijklmnop" + "qrst" + "efghefgh" + "ijklmnop" + "uvwx";
const PARTS: Part[] = [["Intro", 1], ["Verse 1", 5], ["Chorus 1", 13], ["Interlude", 21], ["Verse 2", 25], ["Chorus 2", 33], ["Ending", 41]].map(([name, from]) => ({ name: name as string, from: from as number }));
const S = song(FULL);
const made = (): SongPlan => ({ ...emptyPlan(), parts: PARTS });
const goal = (parts = [1, 5, 13], by = "2027-01-20", speed: 100 | 75 | 50 = 100) => setGoal(S, made(), { parts, speed, by }, D1);
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const play = (p: SongPlan, a: number, b: number, day: string, clean = true, speed = 100, times = 1) => {
  for (let i = 0; i < times; i++) p = recordTake(songView(S, p), range(a, b).map((bar) => ({ bar, clean })), speed, day);
  return p;
};
const st = (p: SongPlan, bar: number) => barStatus(songView(S, p), bar);

describe("parts", () => {
  it("come from the tab's own names, tidied", () => {
    const tab = { barCount: 20, sections: [{ fromBar: 3, name: " Verse " }, { fromBar: 9, name: "B" }, { fromBar: 13, name: "Verse" }] } as unknown as TrackTab;
    expect(partsFromTab(tab)).toEqual([{ name: "Start", from: 1 }, { name: "Verse 1", from: 3 }, { name: "Part B", from: 9 }, { name: "Verse 2", from: 13 }]);
    expect(partsFromTab({ barCount: 20 } as TrackTab)).toBeNull();
    expect(partsFromTab({ barCount: 20, sections: [{ fromBar: 1, name: "Song" }] } as unknown as TrackTab)).toBeNull();
  });
  it("a numbered name never collides with one already there", () => {
    expect(cleanParts([{ name: "Verse 1", from: 1 }, { name: "Verse", from: 5 }, { name: "Verse", from: 9 }], 12).map((p) => p.name)).toEqual(["Verse 1", "Verse 2", "Verse 3"]);
  });
  it("are guessed from repeats when the tab has none", () => {
    expect(guessParts(S)).toEqual(PARTS);
  });
  it("without repeats, are plain numbered blocks", () => {
    expect(guessParts(song("abcdefghijklmnopqrst")).map((p) => [p.name, p.from])).toEqual([["Part 1", 1], ["Part 2", 9], ["Part 3", 17]]);
    expect(guessParts(song("aaaaaaaaaaaaaaaa")).map((p) => p.name)).toEqual(["Part 1", "Part 2"]);
  });
  it("cover every bar once, whatever the song", () => {
    for (const s of ["a", "abab", "abcdabcd", ".".repeat(9), "abcdeabcdfabcdg", FULL + FULL]) {
      const r = partRanges(guessParts(song(s)), song(s));
      expect(r.flatMap((p) => range(p.from, p.to))).toEqual(range(1, s.length));
    }
  });
  it("identical parts are found, silent ones aren't called the same", () => {
    expect(partRanges(PARTS, S).map((p) => p.sameAs)).toEqual([null, null, null, null, 1, 2, null]);
    const quiet = song("....abcd....");
    expect(partRanges([{ name: "A", from: 1 }, { name: "B", from: 5 }, { name: "C", from: 9 }], quiet).every((p) => p.sameAs === null)).toBe(true);
  });
  it("the tab's bars become signatures, first time through only", () => {
    const n = (bar: number, fret: number, occurrence = 1, dead = false) => ({ string: 1, fret, dead, pos: { bar, voice: 0, beat: 0 }, meta: { occurrence, beatInBar: 0, durationBeats: 1 } });
    const b = songBars({ barCount: 4, notes: [n(0, 3), n(1, 3), n(1, 3, 2), n(2, 5, 1, true)] } as unknown as TrackTab);
    expect(b.sigs[0]).toBe(b.sigs[1]);
    expect(b.playable).toEqual([true, true, false, false]);
  });
});

describe("how well a bar is known", () => {
  it("three clean takes in a row make it solid, and a clean one on another day mastered", () => {
    let p = play(goal(), 1, 4, D1, true, 100, 2);
    expect(st(p, 1)).toBe("learning");
    expect(cleanInRow(songView(S, p), 1, 4)).toBe(2);
    p = play(p, 1, 4, D1);
    expect(st(p, 1)).toBe("solid");
    p = play(p, 1, 4, D1, true, 100, 5);
    expect(st(p, 1)).toBe("solid");
    expect(st(play(p, 1, 4, D2), 1)).toBe("mastered");
  });
  it("a slip restarts the count", () => {
    const p = play(play(play(goal(), 1, 4, D1, true, 100, 2), 1, 4, D1, false), 1, 4, D1, true, 100, 2);
    expect(st(p, 1)).toBe("learning");
  });
  it("slow takes don't count for a full-speed goal, but do for a slower one", () => {
    const p = play(goal(), 1, 4, D1, true, 75, 3);
    expect(st(p, 1)).toBe("learning");
    expect(cleanInRow(songView(S, p), 1, 4)).toBe(0);
    expect(st({ ...p, goal: { ...p.goal!, speed: 75 } }, 1)).toBe("solid");
    expect(st(play(play(goal([1], "2027-01-20", 75), 1, 4, D1, true, 74.4, 3), 1, 4, D2, true, 75.6, 3), 1)).toBe("mastered");
  });
  it("two poor takes at a speed it was good at drop it a step; faster ones don't", () => {
    const solid = play(goal(), 1, 4, D1, true, 100, 3);
    expect(st(play(solid, 1, 4, D1, false), 1)).toBe("solid");
    expect(st(play(solid, 1, 4, D1, false, 100, 2), 1)).toBe("learning");
    expect(st(play(solid, 1, 4, D1, false, 115, 4), 1)).toBe("solid");
    expect(st(play(play(solid, 1, 4, D2), 1, 4, D2, false, 100, 2), 1)).toBe("solid");
  });
  it("identical parts are learned once", () => {
    const p = play(goal([5, 25]), 25, 32, D1, true, 100, 3);
    expect([st(p, 5), st(p, 25), st(p, 13)]).toEqual(["solid", "solid", "new"]);
    expect(progress(songView(S, p))).toMatchObject({ learned: 16, total: 16 });
    expect(progress(songView(S, p), true)).toMatchObject({ learned: 8, total: 8 });
  });
  it("rests aren't counted", () => {
    const s = song("ab.c");
    expect(progress(songView(s, { ...emptyPlan(), parts: [{ name: "A", from: 1 }] })).total).toBe(3);
  });
  it("changing the parts keeps what was learned", () => {
    const p = play(goal(), 5, 12, D1, true, 100, 3);
    const q = setParts(S, setNote(p, 5, "late last note"), PARTS.filter((x) => x.name !== "Verse 1"));
    expect([st(q, 5), st(q, 25)]).toEqual(["solid", "solid"]);
    expect(q.goal?.parts).toEqual([1, 13]);
    expect(q.notes).toEqual([{ from: 1, text: "late last note" }]);
  });
});

describe("bars of a take", () => {
  const ex = { label: "x", bpm: 120, reps: 1, beatsPerBar: 4, notes: range(0, 11).map((beat) => ({ string: 1, fret: 0, beat, beats: 1, technique: "pluck" as const })) };
  const exp = expandExercise(ex, 4, 12);
  const opts = { bpm: 120, beatsPerBar: 4, barOffset: 12, complete: true, unsure: new Set<number>() };
  const hit = (skip: number[] = [], late: number[] = []) => matchTake(exp, exp.filter((e) => !skip.includes(e.id)).map((e) => ({ id: e.id, timeMs: e.timeMs + (late.includes(e.id) ? 90 : 5), midi: e.midi, kind: "pluck" as const })));
  it("are judged one by one, on the song's bar numbers", () => {
    expect(barResults(hit([5], [9]), opts)).toEqual([{ bar: 13, clean: true }, { bar: 14, clean: false }, { bar: 15, clean: false }]);
  });
  it("a take is clean exactly when all its bars are: 'Clean' never comes with a bar that isn't", () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let clean = 0;
    for (let k = 0; k < 400; k++) {
      const m = matchTake(exp, exp.map((e) => ({ id: e.id, timeMs: e.timeMs + (rnd() + rnd() - 1) * 90 + 20, midi: e.midi, kind: "pluck" as const })));
      if (m.summary.clean) clean++;
      expect(m.summary.clean).toBe(barResults(m, opts).every((b) => b.clean));
    }
    expect(clean).toBeGreaterThan(50);
    expect(clean).toBeLessThan(350);
  });
  it("leaves out what can't be judged", () => {
    expect(barResults(hit([5]), { ...opts, unsure: new Set([5]) }).map((r) => r.bar)).toEqual([13, 15]);
    expect(barResults(hit([6, 7, 8, 9, 10, 11]), { ...opts, complete: false })).toEqual([{ bar: 13, clean: true }]);
  });
  it("one extra note is forgiven, two aren't", () => {
    const m = hit();
    const x = (id: number) => ({ id, timeMs: 2250 + id, midi: 40, kind: "pluck" as const });
    expect(barResults({ ...m, extras: [x(1)] }, opts)[1].clean).toBe(true);
    expect(barResults({ ...m, extras: [x(1), x(2)] }, opts)).toMatchObject([{ clean: true }, { clean: false }, { clean: true }]);
    // One in every bar is something being played, not a slip.
    expect(barResults({ ...m, extras: [500, 2500, 4500].map((timeMs, id) => ({ ...x(id), timeMs })) }, opts).some((r) => r.clean)).toBe(false);
  });
});

describe("the way there", () => {
  it("puts new parts first, once each, and everything together last", () => {
    const v = songView(S, goal(PARTS.map((p) => p.from)));
    const steps = draftSteps(v, "2027-01-20", D1);
    expect(steps.map((s) => s.what)).toEqual(["Intro, Verse 1 (Verse 2 is the same)", "Chorus 1 (Chorus 2 is the same), Interlude", "Ending", "Whole song without stopping, at full speed"]);
    expect(steps.at(-1)!.by).toBe("2027-01-20");
    expect(goalLine(v)).toBe("Whole song, full speed, by January 20");
  });
  it("skips what's learned, and copes with a very near date", () => {
    const p = play(goal(), 1, 12, D1, true, 100, 3);
    expect(draftSteps(songView(S, p), "2027-01-20", D1).map((s) => s.what)).toEqual(["Chorus 1", "All of it without stopping, at full speed"]);
    expect(draftSteps(songView(S, goal()), D2, D1).map((s) => s.what)).toEqual(["Intro, Verse 1, Chorus 1", "All of it without stopping, at full speed"]);
    expect(draftSteps(songView(S, goal()), D1, D1)).toEqual([]);
    expect(tooMany(songView(S, goal()), D2, D1)).toBe(20);
    expect(tooMany(songView(S, goal()), "2027-01-20", D1)).toBeNull();
  });
  it("tells on track, ahead, behind and too soon apart", () => {
    const p = goal();
    expect(pace(songView(S, p), D1)?.word).toBe("On track");
    expect(pace(songView(S, play(p, 1, 4, D1, true, 100, 3)), D1)?.word).toBe("Ahead of plan");
    const slow = songView(S, play(p, 1, 2, D1, true, 100, 3));
    expect(pace(slow, "2027-01-10")).toEqual({ word: "Behind plan", likely: "2027-06-21" });
    expect(openingLine(slow, "2027-01-10")).toMatch(/^January 20 looks too soon at this pace\. /);
    expect(pace(songView(S, p), "2027-01-21")?.word).toBe("Date passed");
    const all = play(p, 1, 20, D1, true, 100, 3);
    expect(pace(songView(S, all), D1)?.word).toBe("All learned");
    expect(pace(songView(S, play(all, 1, 20, D2)), D2)?.word).toBe("Goal reached");
  });
  it("counts only bars learned since the goal was set", () => {
    const known = play(made(), 1, 12, D1, true, 100, 3);
    const p = setGoal(S, known, { parts: [1, 5, 13], speed: 100, by: "2027-01-20" }, D2);
    expect(p.goal!.had).toBe(12);
    expect(pace(songView(S, p), D2)?.word).toBe("On track");
  });
});

describe("today", () => {
  it("is the next four bars that need work, slow at first, then faster", () => {
    expect(todays(songView(S, goal()), D1).focus).toMatchObject({ from: 1, to: 4, speed: 60, name: "Intro", why: "learn" });
    const p = play(goal(), 1, 12, D1, true, 100, 3);
    expect(todays(songView(S, p), D1)).toMatchObject({ focus: { from: 13, to: 16, name: "first half of Chorus 1" }, check: null });
    expect(todays(songView(S, play(p, 13, 16, D1, true, 70)), D2)).toMatchObject({ focus: { speed: 80 }, check: "Intro" });
  });
  it("looks back at learned parts when nothing is new, and never leaves a bar alone", () => {
    const p = play(goal(), 1, 20, D1, true, 100, 3);
    expect(todays(songView(S, p), D2).focus).toMatchObject({ name: "Intro", why: "check", speed: 100 });
    expect(todays(songView(S, p), D1).focus.why).toBe("run");
    const five = song("abcde");
    expect(todays(songView(five, { ...emptyPlan(), parts: [{ name: "A", from: 1 }] }), D1).focus).toMatchObject({ from: 1, to: 5 });
  });
  it("goes to the part they ask for, in the goal or not", () => {
    expect(todays(songView(S, goal()), D1, 21).focus).toMatchObject({ from: 21, to: 24, speed: 60, name: "Interlude", why: "learn" });
  });
  it("opens with what got better and one question", () => {
    const v = songView(S, { ...play(goal(), 1, 12, D1, true, 100, 3), lastGain: "Verse 1" });
    expect(openingLine(v, D1)).toBe("Last time Verse 1 got steady. First half of Chorus 1 next, or something else?");
    expect(openingLine(songView(S, goal()), D1)).toBe("Let's learn this one. Intro next, or something else?");
  });
});

describe("after a lesson", () => {
  it("names what changed", () => {
    const a = goal();
    const b = play(a, 13, 16, D1, true, 100, 3);
    expect(lessonResult(songView(S, a), songView(S, b), range(13, 16))).toMatchObject({ headline: "Half of Chorus 1 is solid", gain: "half of Chorus 1", waits: true });
    const c = play(b, 13, 16, D2);
    expect(lessonResult(songView(S, b), songView(S, c), range(13, 16))).toMatchObject({ headline: "Half of Chorus 1 is mastered", waits: false });
    expect(lessonResult(songView(S, a), songView(S, play(a, 1, 4, D1, false)), range(1, 4))).toMatchObject({ headline: "You worked on Intro", gain: null });
    expect(lessonResult(songView(S, a), songView(S, a), [])).toBeNull();
  });
});

describe("words and storage", () => {
  it("matches part names however they're said", () => {
    expect(partsNamed(songView(S, made()), ["chorus1", "VERSE 2"])).toEqual([13, 25]);
    expect(partsNamed(songView(S, made()), ["solo"])).toBeNull();
  });
  it("hears which part they ask for in a whole sentence", () => {
    const v = songView(S, made());
    for (const t of ["Hello is it okay if we just learn the interlude", "I just want to go into the interlude", "just the interlude", "Hey coach, can we start with the interlude part please?", "what about the interlude"]) expect(partAsked(v, t), t).toBe(21);
    expect(partAsked(v, "let's do verse two")).toBe(25);
    for (const t of ["not the interlude", "the interlude but slower", "why is the interlude hard", "the chorus", "chorus 1 and the interlude", "can you hear me", "", "just the solo"]) expect(partAsked(v, t), t).toBeNull();
    const one = songView(S, { ...emptyPlan(), parts: [{ name: "Verse 1", from: 1 }, { name: "Chorus 1", from: 5 }, { name: "Last chorus (key up)", from: 13 }] });
    expect([partAsked(one, "just the chorus"), partAsked(one, "the last chorus")]).toEqual([5, 13]);
  });
  it("a part, a speed, or both can be started without Claude", () => {
    const v = songView(S, made());
    expect(sectionAsked(v, "Can we do, um, verse one at seventy-five percent speed")).toEqual({ from: 5, speed: 75 });
    expect(sectionAsked(v, "chorus 1 at 60%")).toEqual({ from: 13, speed: 60 });
    expect(sectionAsked(v, "verse 1 at half speed with the music")).toEqual({ from: 5, speed: 50 });
    expect(sectionAsked(v, "just the interlude")).toEqual({ from: 21, speed: null });
    expect(sectionAsked(v, "can we do it at 80 percent")).toEqual({ from: null, speed: 80 });
    for (const t of ["verse one but only the second bar at 75 percent", "why is 75 percent so hard", "a bit slower", "the chorus at 50 percent"]) expect(sectionAsked(v, t), t).toBeNull();
  });
  it("one note a part, and an empty one removes it", () => {
    const p = setNote(setNote(made(), 13, "rushes"), 13, "steady now");
    expect(p.notes).toEqual([{ from: 13, text: "steady now" }]);
    expect(setNote(p, 13, "  ").notes).toEqual([]);
    expect(planContext(songView(S, p), D1).parts[2]).toMatchObject({ name: "Chorus 1", bars: "13-20", learned: "0/8", note: "steady now" });
  });
  it("survives a round trip, and drops what's broken", () => {
    const p = { ...play(goal(), 1, 4, D1), updatedAt: 5 };
    expect(parsePlan(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(parsePlan({ ...p, goal: { ...p.goal, by: "soon" }, bars: { 1: { solid: "x" } } })).toMatchObject({ goal: null, bars: {} });
    expect(parsePlan("no")).toBeNull();
    expect([isDay("2026-02-30"), isDay("2026-02-28"), isDay("x")]).toEqual([false, true, false]);
  });
});

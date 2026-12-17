import { describe, expect, it } from "vitest";
import {
  isCoachable,
  quickTipFromAttempt,
  type Attempt,
  type CoachInput,
} from "./coach";
import type { Pattern } from "./patterns";
import type { NoteResult, Summary } from "./playAlongSession";

function summary(over: Partial<Summary> = {}): Summary {
  const base: Summary = {
    judged: 40,
    perfect: 30,
    good: 6,
    early: 2,
    late: 2,
    wrong: 0,
    miss: 0,
    hits: 40,
    accuracy: 0.85,
    meanOffsetMs: 5,
    spreadMs: 30,
    currentStreak: 10,
    bestStreak: 12,
    topMistake: null,
    bars: [],
    weakBars: [],
    weakRange: null,
  };
  return { ...base, ...over };
}

function attempt(over: Partial<Attempt> = {}, s: Partial<Summary> = {}): Attempt {
  return {
    id: 1,
    context: "song_end",
    summary: summary(s),
    results: [],
    coveredBars: { from: 1, to: 16 },
    playbackSpeedPercent: 80,
    targetSpeedPercent: 100,
    rampedTo: null,
    stop: null,
    ...over,
  };
}

function input(a: Attempt, over: Partial<Omit<CoachInput, "attempt">> = {}): CoachInput {
  return { attempt: a, patterns: [], checkNotes: false, countInEnabled: false, ...over };
}

function hits(offsets: number[]): NoteResult[] {
  return offsets.map((o, i) => ({
    id: i,
    verdict: "good",
    offsetMs: o,
    playedMidi: null,
    final: true,
  }));
}

const SHIFT: Pattern = {
  id: "p1",
  kind: "position_shift",
  label: "Notes after a shift of 4+ frets",
  n: 8,
  accuracyPct: 50,
  restAccuracyPct: 92,
  meanOffsetMs: 30,
  restMeanOffsetMs: 4,
  bars: [12, 13],
  example: "fret 3 → 7 on A in bar 12",
};

describe("isCoachable", () => {
  it("needs 8 judged notes at song end and on a playing stop", () => {
    expect(isCoachable(attempt({}, { judged: 7 }))).toBe(false);
    expect(isCoachable(attempt({}, { judged: 8 }))).toBe(true);
    const stop = { cause: "playing" as const, fromBar: 3, stops: 1 };
    expect(isCoachable(attempt({ context: "stopped", stop }, { judged: 8 }))).toBe(true);
  });

  it("never coaches a setup stop", () => {
    for (const cause of ["silence", "lag"] as const) {
      const a = attempt({ context: "stopped", stop: { cause, fromBar: 3, stops: 1 } });
      expect(isCoachable(a)).toBe(false);
    }
  });

  it("coaches loop passes from 4 notes", () => {
    expect(isCoachable(attempt({ context: "loop_pass" }, { judged: 3 }))).toBe(false);
    expect(isCoachable(attempt({ context: "loop_pass" }, { judged: 4 }))).toBe(true);
  });
});

describe("quickTipFromAttempt rules", () => {
  it("1: a steady offset is the setup, fixed with adjust timing", () => {
    const a = attempt(
      { results: hits([70, 72, 68, 75, 71, 69, 73]) },
      { meanOffsetMs: 71, spreadMs: 10, late: 30, accuracy: 0.5 },
    );
    const tip = quickTipFromAttempt(input(a));
    expect(tip.primaryFocus).toBe("setup");
    expect(tip.actions[0]).toEqual({ type: "adjust_timing", offsetMs: 71, label: "Adjust timing" });
    expect(tip.headline).not.toMatch(/early|late/);
    // A setup problem does not also tell the player to slow down.
    expect(tip.actions.some((x) => x.type === "set_speed")).toBe(false);
  });

  it("2: struggling slows down and loops the weak bars", () => {
    const a = attempt({}, { accuracy: 0.6, weakRange: { from: 12, to: 13 } });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.primaryFocus).toBe("tempo");
    expect(tip.actions.slice(0, 2)).toEqual([
      { type: "set_speed", speedPercent: 70, label: "Slow to 70%" },
      { type: "loop_bars", fromBar: 12, toBar: 13, label: "Loop bars 12–13" },
    ]);
  });

  it("2: many misses count as struggling even with decent accuracy", () => {
    const tip = quickTipFromAttempt(input(attempt({}, { accuracy: 0.75, miss: 8, judged: 40 })));
    expect(tip.primaryFocus).toBe("tempo");
  });

  it("2: never offers slower than the 50% floor", () => {
    const a = attempt({ playbackSpeedPercent: 50 }, { accuracy: 0.4 });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.actions.some((x) => x.type === "set_speed")).toBe(false);
  });

  it("3: rushing offers count-in and no speed-up", () => {
    const a = attempt({}, { meanOffsetMs: -55, spreadMs: 60, early: 9 });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.primaryFocus).toBe("timing");
    expect(tip.headline).toMatch(/early/);
    expect(tip.actions[0]).toEqual({ type: "enable_count_in", label: "Turn on count-in" });
    expect(tip.actions.some((x) => x.type === "set_speed")).toBe(false);
  });

  it("3: skips count-in when it is already on", () => {
    const a = attempt({}, { meanOffsetMs: -55, spreadMs: 60, early: 9 });
    const tip = quickTipFromAttempt(input(a, { countInEnabled: true }));
    expect(tip.actions.some((x) => x.type === "enable_count_in")).toBe(false);
  });

  it("4: dragging with weak accuracy also slows down", () => {
    const a = attempt({}, { meanOffsetMs: 50, spreadMs: 60, late: 9, accuracy: 0.75 });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.headline).toMatch(/late/);
    expect(tip.actions.map((x) => x.type)).toEqual(["enable_count_in", "set_speed", "retry"]);
  });

  it("5: a weak range is looped", () => {
    const a = attempt({}, { weakRange: { from: 5, to: 5 } });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.primaryFocus).toBe("consistency");
    expect(tip.actions[0]).toEqual({ type: "loop_bars", fromBar: 5, toBar: 5, label: "Loop bar 5" });
  });

  it("6: a recurring wrong note is named, only when notes are checked", () => {
    const topMistake = { wantedMidi: 31, playedMidi: 30, count: 3 };
    const on = quickTipFromAttempt(input(attempt({}, { topMistake }), { checkNotes: true }));
    expect(on.primaryFocus).toBe("pitch");
    expect(on.summary).toMatch(/tab says G,/);
    expect(on.summary).toMatch(/playing F♯ /);
    const off = quickTipFromAttempt(input(attempt({}, { topMistake })));
    expect(off.primaryFocus).not.toBe("pitch");
  });

  it("7: a clean pass offers a step back toward the target speed", () => {
    const a = attempt({}, { accuracy: 0.95 });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.primaryFocus).toBe("momentum");
    expect(tip.actions[0]).toEqual({ type: "set_speed", speedPercent: 85, label: "Go up to 85%" });
  });

  it("7: no speed-up once at the target speed", () => {
    const a = attempt({ playbackSpeedPercent: 100 }, { accuracy: 0.95 });
    const tip = quickTipFromAttempt(input(a));
    expect(tip.actions.map((x) => x.type)).toEqual(["retry"]);
  });

  it("the first matching rule wins: setup beats timing, tempo beats consistency", () => {
    const setup = attempt(
      { results: hits([65, 66, 64, 67, 65, 66]) },
      { meanOffsetMs: 65, spreadMs: 12, late: 20 },
    );
    expect(quickTipFromAttempt(input(setup)).primaryFocus).toBe("setup");
    const tempo = attempt({}, { accuracy: 0.55, weakRange: { from: 2, to: 3 } });
    expect(quickTipFromAttempt(input(tempo)).primaryFocus).toBe("tempo");
  });
});

describe("quickTipFromAttempt actions by context", () => {
  it("caps song-end actions at 3, with no duplicates", () => {
    const a = attempt(
      {},
      { accuracy: 0.6, meanOffsetMs: 50, spreadMs: 60, late: 9, weakRange: { from: 2, to: 4 } },
    );
    const tip = quickTipFromAttempt(input(a));
    expect(tip.actions.length).toBeLessThanOrEqual(3);
    const types = tip.actions.map((x) => x.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it("adds no buttons on a stop, which has its own", () => {
    const stop = { cause: "playing" as const, fromBar: 4, stops: 1 };
    const a = attempt({ context: "stopped", stop }, { accuracy: 0.5, weakRange: { from: 4, to: 5 } });
    expect(quickTipFromAttempt(input(a)).actions).toEqual([]);
  });

  it("only offers gentle changes on a loop pass, never faster", () => {
    const struggling = attempt(
      { context: "loop_pass" },
      { accuracy: 0.5, meanOffsetMs: 50, spreadMs: 60, late: 6, weakRange: { from: 3, to: 3 } },
    );
    const tip = quickTipFromAttempt(input(struggling));
    expect(tip.actions.length).toBeLessThanOrEqual(2);
    expect(tip.actions.every((x) => x.type !== "loop_bars" && x.type !== "retry")).toBe(true);

    const clean = attempt({ context: "loop_pass" }, { accuracy: 1, judged: 8 });
    expect(quickTipFromAttempt(input(clean)).actions).toEqual([]);
  });
});

describe("drills", () => {
  it("leads with the top patterns, then a focus drill", () => {
    const a = attempt({}, { accuracy: 0.6, weakRange: { from: 12, to: 13 } });
    const tip = quickTipFromAttempt(input(a, { patterns: [SHIFT] }));
    expect(tip.drills.length).toBeGreaterThanOrEqual(2);
    expect(tip.drills[0].patternId).toBe("p1");
    expect(tip.drills[0].steps).toContain("fret 3 → 7 on A in bar 12");
    expect(tip.drills[tip.drills.length - 1].patternId).toBeNull();
    expect(tip.summary).toContain("bars 12–13");
  });

  it("always gives 1–2 drills with known pattern ids", () => {
    const patterns: Pattern[] = [1, 2, 3, 4, 5].map((i) => ({ ...SHIFT, id: `p${i}` }));
    for (const s of [{ accuracy: 0.95 }, { accuracy: 0.5 }, {}]) {
      const tip = quickTipFromAttempt(input(attempt({}, s), { patterns }));
      expect(tip.drills.length).toBeGreaterThanOrEqual(1);
      expect(tip.drills.length).toBeLessThanOrEqual(2);
      for (const d of tip.drills) {
        if (d.patternId !== null) expect(patterns.map((p) => p.id)).toContain(d.patternId);
      }
    }
    expect(quickTipFromAttempt(input(attempt())).drills).toHaveLength(1);
  });

  it("writes every pattern kind's drill with its numbers", () => {
    const kinds = ["offbeat_timing", "position_shift", "string_crossing", "weak_string", "fast_notes"] as const;
    for (const kind of kinds) {
      const p: Pattern = { ...SHIFT, kind, label: kind === "weak_string" ? "Notes on the A string" : SHIFT.label };
      const tip = quickTipFromAttempt(input(attempt({}, { accuracy: 0.6 }), { patterns: [p] }));
      expect(tip.drills[0].title.length).toBeGreaterThan(0);
      expect(tip.drills[0].steps).toMatch(/12/);
    }
  });
});

describe("plain wording", () => {
  const kinds = ["offbeat_timing", "position_shift", "string_crossing", "weak_string", "fast_notes"] as const;
  const runs: Array<[string, Attempt]> = [
    ["setup", attempt({ results: hits([70, 72, 68, 75, 71, 69, 73]) }, { meanOffsetMs: 71, spreadMs: 10 })],
    ["tempo", attempt({}, { accuracy: 0.5, weakRange: { from: 12, to: 13 } })],
    ["early", attempt({}, { meanOffsetMs: -55, spreadMs: 60, early: 9 })],
    ["late", attempt({}, { meanOffsetMs: 55, spreadMs: 60, late: 9 })],
    ["weak bars", attempt({}, { weakRange: { from: 5, to: 5 } })],
    ["wrong note", attempt({}, { topMistake: { wantedMidi: 31, playedMidi: 30, count: 3 } })],
    ["wrong octave", attempt({}, { topMistake: { wantedMidi: 31, playedMidi: 43, count: 3 } })],
    ["clean", attempt({}, { accuracy: 0.95 })],
    ["nothing special", attempt()],
  ];
  it.each(runs)("%s: two short sentences with no numbers but bars", (_, a) => {
    const patternSets: Pattern[][] = [[], ...kinds.map((kind) => [{ ...SHIFT, kind, label: "Notes on the A string" }])];
    for (const patterns of patternSets) {
      const tip = quickTipFromAttempt(input(a, { checkNotes: true, patterns }));
      expect(tip.summary.match(/[.!?](\s|$)/g)).toHaveLength(1);
      expect(tip.headline.length).toBeLessThanOrEqual(60);
      expect(tip.summary.length).toBeLessThanOrEqual(120);
      const all = [tip.headline, tip.summary, ...tip.drills.flatMap((d) => [d.title, d.steps])].join(" ");
      expect(all).not.toMatch(/\d\s?ms\b|offbeat|accuracy|against \d/i);
      expect(`${tip.headline} ${tip.summary}`).not.toMatch(/%/);
    }
  });
});

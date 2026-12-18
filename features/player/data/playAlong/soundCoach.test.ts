/**
 * The coach's use of how a take sounded: the tip drawn from the grades, the
 * "touch" focus, and the sound and history sections of the report.
 */
import { describe, expect, it } from "vitest";
import { sessionFromAnalysis } from "@/features/progress/data/practiceSessions";
import { quickTipFromAttempt, type Attempt } from "./coach";
import type { Summary } from "./playAlongSession";
import { buildAttemptReport, isAttemptReport, isQuickTip, type ReportContext } from "./report";
import { soundTip } from "./soundTip";
import { analyzeTake, type AnalysisNote, type TakeAnalysis } from "./takeAnalysis";
import type { ScoredNote } from "./usePlayAlong";

const SR = 8000;

/** 16 notes every half second; `shape` sets each pluck's loudness and stop. */
function take(shape: (i: number) => { amp?: number; stopAfter?: number; offsetMs?: number } = () => ({}), len = 0.5): TakeAnalysis {
  const notes: AnalysisNote[] = [];
  const samples = new Int16Array(SR * 10);
  for (let i = 0; i < 16; i++) {
    const { amp = 0.5, stopAfter, offsetMs = 0 } = shape(i);
    const due = 0.5 + i * 0.5;
    notes.push({ id: i, dueSec: due, lengthSec: len, offsetMs });
    const at = Math.round((due + offsetMs / 1000) * SR);
    for (let k = 0; k < 0.5 * SR; k++) {
      const t = k / SR;
      const damp = stopAfter !== undefined && t > stopAfter ? Math.exp(-(t - stopAfter) / 0.008) : 1;
      samples[at + k] = Math.round(32767 * amp * damp * Math.exp(-t / 1.5) * Math.sin(2 * Math.PI * 82 * t));
    }
  }
  return analyzeTake({ samples, sampleRate: SR, notes });
}

describe("soundTip", () => {
  it("offers a faster try when nearly every note is green", () => {
    const t = soundTip(take());
    expect(t.topic).toBe("clean");
    expect(t.summary).toMatch(/5 BPM faster/);
  });

  it("points notes left ringing to Long, then short", () => {
    const t = soundTip(take(() => ({}), 0.2));
    expect(t).toMatchObject({ topic: "length", drill: "long-short" });
    expect(t.headline).toMatch(/ringing/);
  });

  it("points uneven loudness to Finger check", () => {
    const t = soundTip(take((i) => ({ amp: i % 2 ? 0.12 : 0.5 })));
    expect(t).toMatchObject({ topic: "volume", drill: "finger-check" });
  });

  it("names the lean when timing is off", () => {
    const t = soundTip(take(() => ({ offsetMs: 70 })));
    expect(t).toMatchObject({ topic: "timing", drill: "even-eighths" });
    expect(t.headline).toMatch(/behind/);
  });

  it("does not send the player to another drill from inside one", () => {
    const t = soundTip(take(() => ({}), 0.2), { drill: "long-short" });
    expect(t.drill).toBeNull();
  });

  it("names the weaker finger in the finger check", () => {
    const t = soundTip(take(), { drill: "finger-check", fingerGapDb: -5 });
    expect(t.headline).toBe("Your index finger plucks softer.");
  });

  it("keeps every tip to two short sentences", () => {
    for (const t of [soundTip(take()), soundTip(take(() => ({}), 0.2)), soundTip(take(() => ({ offsetMs: 70 })))]) {
      expect(t.headline.length).toBeLessThanOrEqual(50);
      expect(t.summary.length).toBeLessThanOrEqual(120);
    }
  });
});

function summary(over: Partial<Summary> = {}): Summary {
  return {
    judged: 16, perfect: 14, good: 2, early: 0, late: 0, wrong: 0, miss: 0, hits: 16,
    accuracy: 1, meanOffsetMs: 4, spreadMs: 10, currentStreak: 16, bestStreak: 16,
    topMistake: null, bars: [], weakBars: [], weakRange: null, ...over,
  };
}

function attempt(s: Partial<Summary> = {}): Attempt {
  return {
    id: 3, context: "song_end", summary: summary(s), results: [],
    coveredBars: { from: 1, to: 4 }, playbackSpeedPercent: 100, targetSpeedPercent: 100,
    rampedTo: null, stop: null,
  };
}

describe("the touch focus", () => {
  const ringing = take(() => ({}), 0.2);
  const tip = soundTip(ringing);

  it("speaks to the sound when notes and timing were fine", () => {
    const q = quickTipFromAttempt({ attempt: attempt(), patterns: [], checkNotes: false, countInEnabled: true, sound: tip });
    expect(q.primaryFocus).toBe("touch");
    expect(q.headline).toBe(tip.headline);
    expect(q.actions).toContainEqual({ type: "open_drill", drill: "long-short", label: "Try Long, then short" });
  });

  it("leaves timing and misses first", () => {
    const q = quickTipFromAttempt({
      attempt: attempt({ accuracy: 0.5, miss: 8, hits: 8 }),
      patterns: [],
      checkNotes: false,
      countInEnabled: true,
      sound: tip,
    });
    expect(q.primaryFocus).toBe("tempo");
  });

  it("never opens a drill in the middle of a loop", () => {
    const a = { ...attempt(), context: "loop_pass" as const };
    const q = quickTipFromAttempt({ attempt: a, patterns: [], checkNotes: false, countInEnabled: true, sound: tip });
    expect(q.actions.some((x) => x.type === "open_drill")).toBe(false);
  });
});

function notes(): ScoredNote[] {
  return Array.from({ length: 16 }, (_, i) => ({
    id: i, key: String(i), scoreTime: i * 0.5, audioTime: 1 + i * 0.5, midi: 33,
    bar: Math.floor(i / 4) + 1, string: 2, fret: i % 2 ? 5 : 0,
    meta: { beatInBar: i % 4, durationBeats: 0.5, timeSig: [4, 4], occurrence: 1, bpm: 120 },
  }));
}

function ctx(over: Partial<ReportContext> = {}): ReportContext {
  return {
    song: { title: "Song", artist: "Band" },
    track: { name: "Bass", tuning: [28, 33, 38, 43], barCount: 4, timeSignatures: [{ fromBar: 1, sig: "4/4" }] },
    notes: notes(), patterns: [], profile: { level: null, style: [], goal: "" }, sync: null,
    checkNotes: false, timingWindow: "normal", latencyCalibrated: true, countInEnabled: true, recent: [],
    ...over,
  };
}

describe("the report's sound and history", () => {
  const ringing = take(() => ({}), 0.2);
  const tip = soundTip(ringing);

  it("leaves both out when not measured", () => {
    const r = buildAttemptReport(attempt(), ctx());
    expect(r.sound).toBeUndefined();
    expect(r.history).toBeUndefined();
    expect(isAttemptReport(r)).toBe(true);
  });

  it("adds the grades, the app's drill and the worst notes", () => {
    const r = buildAttemptReport(attempt(), ctx({ sound: { analysis: ringing, tip } }));
    expect(r.sound!.weakest).toBe("length");
    expect(r.sound!.suggestedDrill).toBe("long-short");
    expect(r.sound!.standoutNotes.rows.length).toBeGreaterThan(0);
    expect(r.sound!.standoutNotes.rows.length).toBeLessThanOrEqual(12);
    expect(r.sound!.standoutNotes.rows[0].slice(0, 5)).toEqual([1, 1, "A", 0, "long"]);
    expect(isAttemptReport(JSON.parse(JSON.stringify(r)))).toBe(true);
  });

  it("adds earlier days as a table", () => {
    const day = 86_400_000;
    const old = sessionFromAnalysis(take(), { songId: "s", bpm: 100, speedPercent: 80, now: 10 * day });
    const r = buildAttemptReport(attempt(), ctx({ history: [old], now: 13 * day }));
    expect(r.history!.rows).toEqual([[3, 80, 100, 100, 100, 100, 100]]);
    expect(isAttemptReport(r)).toBe(true);
  });

  it("rejects a sound section the app could not have built", () => {
    const r = buildAttemptReport(attempt(), ctx({ sound: { analysis: ringing, tip } }));
    expect(isAttemptReport({ ...r, sound: { ...r.sound, suggestedDrill: "rm -rf" } })).toBe(false);
    expect(isAttemptReport({ ...r, sound: { ...r.sound, extra: 1 } })).toBe(false);
    expect(isAttemptReport({ ...r, sound: { ...r.sound, greenPct: 400 } })).toBe(false);
  });

  it("accepts the drill button on a tip, and only for a real drill", () => {
    const q = quickTipFromAttempt({ attempt: attempt(), patterns: [], checkNotes: false, countInEnabled: true, sound: tip });
    expect(isQuickTip(q, new Set(), 4)).toBe(true);
    const bad = { ...q, actions: [{ type: "open_drill", drill: "nope", label: "Go" }] };
    expect(isQuickTip(bad, new Set(), 4)).toBe(false);
  });
});

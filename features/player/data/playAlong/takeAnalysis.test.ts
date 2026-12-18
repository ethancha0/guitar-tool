import { describe, expect, it } from "vitest";
import {
  analyzeTake,
  lengthGrade,
  loudnessEnvelope,
  noteTimeMap,
  timingGrade,
  volumeGrade,
  type AnalysisNote,
} from "./takeAnalysis";

const SR = 16000;

interface Pluck {
  /** When the string is struck, seconds. */
  at: number;
  amp?: number;
  /** When the player stops it; it rings on otherwise. */
  stopAt?: number;
  freq?: number;
}

/** A plucked bass: a decaying low tone, damped fast once stopped. */
function render(durSec: number, plucks: Pluck[], noise = 1e-4): Int16Array {
  const out = new Float32Array(Math.round(durSec * SR));
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) out[i] = noise * rand();
  plucks.forEach((p, k) => {
    const next = plucks[k + 1]?.at ?? durSec;
    const end = Math.min(next, durSec);
    const f = p.freq ?? 82;
    for (let i = Math.round(p.at * SR); i < Math.round(end * SR); i++) {
      const t = i / SR - p.at;
      let a = (p.amp ?? 0.5) * Math.exp(-t / 1.5) * Math.min(1, t / 0.003);
      if (p.stopAt !== undefined && i / SR > p.stopAt) a *= Math.exp(-(i / SR - p.stopAt) / 0.008);
      out[i] += a * Math.sin(2 * Math.PI * f * t);
    }
  });
  return Int16Array.from(out, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
}

/** `count` notes every `gap` seconds from 0.5 s, each written `len` long. */
function grid(count: number, gap: number, len: number): AnalysisNote[] {
  return Array.from({ length: count }, (_, i) => ({ id: i, dueSec: 0.5 + i * gap, lengthSec: len, offsetMs: 0 }));
}

describe("grades", () => {
  it("grades timing by the plan's thresholds", () => {
    expect(timingGrade(20)).toBe("green");
    expect(timingGrade(-45)).toBe("yellow");
    expect(timingGrade(90)).toBe("red");
    expect(timingGrade(null)).toBe("red");
  });

  it("grades volume against the typical note", () => {
    expect(volumeGrade(-2)).toBe("green");
    expect(volumeGrade(-5)).toBe("yellow");
    expect(volumeGrade(-9)).toBe("red");
    expect(volumeGrade(9)).toBe("yellow");
  });

  it("lets a note written to ring into the next one do so", () => {
    expect(lengthGrade(0.5, 0.5, true, 0.5).grade).toBe("green");
  });

  it("flags a short note left ringing into the next", () => {
    const r = lengthGrade(0.5, 0.25, true, 0.5);
    expect(r).toEqual({ grade: "red", rangOver: true });
  });

  it("flags a note cut far short", () => {
    expect(lengthGrade(0.1, 0.5, false, 0.5).grade).toBe("red");
    expect(lengthGrade(0.3, 0.5, false, 0.5).grade).toBe("yellow");
    expect(lengthGrade(0.45, 0.5, false, 0.5).grade).toBe("green");
  });

  it("does not ask a long note to outlast the string", () => {
    expect(lengthGrade(1.1, 3, false, 4).grade).toBe("green");
  });
});

describe("loudnessEnvelope", () => {
  it("keeps the bass and leaves out high sounds", () => {
    const low = loudnessEnvelope(render(0.5, [{ at: 0, freq: 82 }]), SR);
    const high = loudnessEnvelope(render(0.5, [{ at: 0, freq: 3000 }]), SR);
    const at = Math.round(0.1 / 0.005);
    expect(low[at] - high[at]).toBeGreaterThan(20);
  });

  it("has one value per 5 ms", () => {
    expect(loudnessEnvelope(new Int16Array(SR), SR)).toHaveLength(200);
  });
});

describe("analyzeTake", () => {
  const even = grid(12, 0.5, 0.5);

  it("calls an even, on-time, held take all green", () => {
    const samples = render(7, even.map((n) => ({ at: n.dueSec })));
    const a = analyzeTake({ samples, sampleRate: SR, notes: even });
    expect(a.soundReliable).toBe(true);
    expect(a.notes.every((n) => n.grade === "green")).toBe(true);
    expect(a.greenPct).toBe(100);
    expect(a.weakest).toBeNull();
  });

  it("finds a late note", () => {
    const notes = even.map((n) => (n.id === 5 ? { ...n, offsetMs: 80 } : n));
    const samples = render(7, notes.map((n) => ({ at: n.dueSec + n.offsetMs! / 1000 })));
    const a = analyzeTake({ samples, sampleRate: SR, notes });
    const late = a.notes.find((n) => n.id === 5)!;
    expect(late.grades.timing).toBe("red");
    expect(late.issue).toBe("late");
    expect(a.notes.filter((n) => n.grade !== "green").map((n) => n.id)).toEqual([5]);
  });

  it("finds a weak note", () => {
    const samples = render(7, even.map((n) => ({ at: n.dueSec, amp: n.id === 3 ? 0.15 : 0.5 })));
    const a = analyzeTake({ samples, sampleRate: SR, notes: even });
    const weak = a.notes.find((n) => n.id === 3)!;
    expect(weak.levelDb!).toBeLessThan(-8);
    expect(weak.grades.volume).toBe("red");
    expect(weak.issue).toBe("weak");
    expect(a.notes.filter((n) => n.grades.volume !== "green")).toHaveLength(1);
  });

  it("finds notes left ringing where the tab has a gap", () => {
    // Written as short notes with a rest after each, but never stopped.
    const notes = grid(12, 0.5, 0.2);
    const samples = render(7, notes.map((n) => ({ at: n.dueSec })));
    const a = analyzeTake({ samples, sampleRate: SR, notes });
    expect(a.notes.slice(0, -1).every((n) => n.rangOver && n.grades.length === "red")).toBe(true);
    expect(a.weakest).toBe("length");
    expect(a.length.rangOver).toBeGreaterThanOrEqual(11);
  });

  it("finds notes stopped too soon", () => {
    const samples = render(7, even.map((n) => ({ at: n.dueSec, stopAt: n.dueSec + 0.1 })));
    const a = analyzeTake({ samples, sampleRate: SR, notes: even });
    expect(a.notes.every((n) => n.issue === "short")).toBe(true);
    expect(a.length.cutShort).toBe(12);
  });

  it("accepts short notes stopped where written", () => {
    const notes = grid(12, 0.5, 0.25);
    const samples = render(7, notes.map((n) => ({ at: n.dueSec, stopAt: n.dueSec + 0.24 })));
    const a = analyzeTake({ samples, sampleRate: SR, notes });
    expect(a.notes.every((n) => n.grades.length === "green")).toBe(true);
  });

  it("calls a missed note red", () => {
    const notes = even.map((n) => (n.id === 2 ? { ...n, offsetMs: null } : n));
    const samples = render(7, notes.filter((n) => n.offsetMs !== null).map((n) => ({ at: n.dueSec })));
    const a = analyzeTake({ samples, sampleRate: SR, notes });
    const missed = a.notes.find((n) => n.id === 2)!;
    expect(missed.issue).toBe("missed");
    expect(missed.grade).toBe("red");
  });

  it("only grades timing with too few notes", () => {
    const notes = grid(4, 0.5, 0.5);
    const a = analyzeTake({ samples: render(3, notes.map((n) => ({ at: n.dueSec }))), sampleRate: SR, notes });
    expect(a.soundReliable).toBe(false);
    expect(a.soundWhyNot).toBe("few-notes");
    expect(a.notes.every((n) => n.grades.volume === null && n.grades.length === null)).toBe(true);
  });

  it("only grades timing when the notes barely stand out of the noise", () => {
    const samples = render(7, even.map((n) => ({ at: n.dueSec, amp: 0.05 })), 0.1);
    const a = analyzeTake({ samples, sampleRate: SR, notes: even });
    expect(a.soundWhyNot).toBe("noisy");
  });

  it("flags notes that hit full scale", () => {
    const samples = render(7, even.map((n) => ({ at: n.dueSec, amp: n.id === 0 ? 1.4 : 0.5 })));
    expect(analyzeTake({ samples, sampleRate: SR, notes: even }).clippedNotes).toBe(1);
  });

  it("notices when the landings after jumps go worse", () => {
    const notes = even.map((n) => ({ ...n, jump: n.id % 2 === 1, offsetMs: n.id % 2 === 1 ? 90 : 0 }));
    const samples = render(7, notes.map((n) => ({ at: n.dueSec + n.offsetMs / 1000 })));
    expect(analyzeTake({ samples, sampleRate: SR, notes }).jumpTrouble).toBe(true);
    expect(analyzeTake({ samples, sampleRate: SR, notes: notes.map((n) => ({ ...n, jump: false })) }).jumpTrouble).toBe(false);
  });
});

describe("noteTimeMap", () => {
  it("maps between takes at different speeds", () => {
    const map = noteTimeMap([
      [1, 2],
      [2, 4],
      [3, 6],
    ])!;
    expect(map(1.5)).toBeCloseTo(3);
    expect(map(0.5)).toBeCloseTo(1);
    expect(map(4)).toBeCloseTo(8);
  });

  it("shifts with one shared note, and is null with none", () => {
    expect(noteTimeMap([[1, 3]])!(2)).toBe(4);
    expect(noteTimeMap([])).toBeNull();
  });
});

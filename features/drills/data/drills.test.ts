import { describe, expect, it } from "vitest";
import { analyzeTake } from "@/features/player/data/playAlong/takeAnalysis";
import { buildDrill, clampBpm, cueAt, DRILL_IDS, LEAD_IN_SEC, makeDrillAudio } from "./drills";
import { checkLines, fingerGapDb } from "./drillResult";
import { drillScoredNotes } from "./useDrillRun";

describe("buildDrill", () => {
  it("makes about a minute of even 8ths on one note", () => {
    const d = buildDrill("even-eighths", 80);
    expect(d.bars).toBe(20);
    expect(d.notes).toHaveLength(160);
    expect(new Set(d.notes.map((n) => n.midi))).toEqual(new Set([33]));
    expect(d.notes[1].beat - d.notes[0].beat).toBe(0.5);
  });

  it("alternates ringing bars and short bars", () => {
    const d = buildDrill("long-short", 70);
    expect(d.notes.slice(0, 4).every((n) => n.lengthBeats === 1)).toBe(true);
    expect(d.notes.slice(4, 8).every((n) => n.lengthBeats === 0.5)).toBe(true);
    expect(cueAt(d, 4.5)?.text).toMatch(/Short/);
  });

  it("splits the finger check in two halves of at least 10 s", () => {
    const d = buildDrill("finger-check", 60);
    const index = d.notes.filter((n) => n.finger === "index");
    const middle = d.notes.filter((n) => n.finger === "middle");
    expect(index.length).toBe(middle.length);
    expect((index.length * 60) / 60).toBeGreaterThanOrEqual(10);
    expect(cueAt(d, index.length)?.text).toMatch(/middle/);
  });

  it("jumps between fret 1 and fret 5", () => {
    const d = buildDrill("the-shift", 60);
    expect(d.notes.slice(0, 4).map((n) => n.fret)).toEqual([1, 5, 1, 5]);
  });

  it("keeps the speed in range", () => {
    expect(clampBpm(10)).toBe(40);
    expect(clampBpm(500)).toBe(200);
    expect(buildDrill("the-shift", 1000).bpm).toBe(200);
  });
});

describe("makeDrillAudio", () => {
  it("counts in one bar, then starts beat 0 on time", () => {
    const d = buildDrill("long-short", 60);
    const a = makeDrillAudio(d, { sampleRate: 8000 });
    expect(a.countInSec).toEqual([LEAD_IN_SEC, LEAD_IN_SEC + 1, LEAD_IN_SEC + 2, LEAD_IN_SEC + 3]);
    expect(a.firstBeatSec).toBeCloseTo(LEAD_IN_SEC + 4);
    expect(a.durationSec).toBeGreaterThan(a.firstBeatSec + 32);
    // RIFF header + 16-bit mono.
    expect(a.bytes.length).toBe(44 + Math.round(a.durationSec * 8000) * 2);
  });

  it("puts a click on every beat, louder on beat 1", () => {
    const d = buildDrill("long-short", 60);
    const sr = 8000;
    const a = makeDrillAudio(d, { sampleRate: sr });
    const pcm = new Int16Array(a.bytes.buffer, 44);
    const peak = (sec: number) => {
      let m = 0;
      for (let i = Math.round(sec * sr); i < Math.round((sec + 0.02) * sr); i++) m = Math.max(m, Math.abs(pcm[i]));
      return m;
    };
    expect(peak(a.firstBeatSec)).toBeGreaterThan(peak(a.firstBeatSec + 1));
    expect(peak(a.firstBeatSec + 1)).toBeGreaterThan(1000);
    expect(peak(a.firstBeatSec + 0.5)).toBe(0);
    // Easy on the ears.
    expect(peak(a.firstBeatSec)).toBeLessThan(0.4 * 32767);
    const eighths = new Int16Array(makeDrillAudio(d, { sampleRate: sr, eighths: true }).bytes.buffer, 44);
    expect(Math.abs(eighths[Math.round((a.firstBeatSec + 0.5) * sr) + 10])).toBeGreaterThan(0);
  });
});

describe("drill notes for scoring", () => {
  it("places each note on the click track", () => {
    const d = buildDrill("even-eighths", 60);
    const notes = drillScoredNotes(d, 2.6);
    expect(notes[0].audioTime).toBeCloseTo(2.6);
    expect(notes[3].audioTime).toBeCloseTo(4.1);
    expect(notes[8].bar).toBe(2);
    expect(new Set(notes.map((n) => n.key)).size).toBe(notes.length);
    expect(DRILL_IDS).toHaveLength(4);
  });
});

/** Plucks of a given loudness every second, one per note. */
function plucks(amps: number[], sr = 8000): Int16Array {
  const out = new Int16Array(Math.round((amps.length + 1) * sr));
  amps.forEach((amp, k) => {
    for (let i = 0; i < 0.9 * sr; i++) {
      const t = i / sr;
      out[Math.round((0.5 + k) * sr) + i] = Math.round(32767 * amp * Math.exp(-t / 1.5) * Math.sin(2 * Math.PI * 82 * t));
    }
  });
  return out;
}

describe("finger check", () => {
  const d = buildDrill("finger-check", 60);
  const half = d.notes.filter((n) => n.finger === "index").length;
  const notes = d.notes.map((n) => ({ id: n.id, dueSec: 0.5 + n.beat, lengthSec: 1, offsetMs: 0 }));

  it("measures how much softer the middle finger is", () => {
    const amps = d.notes.map((n) => (n.finger === "index" ? 0.5 : 0.25));
    const a = analyzeTake({ samples: plucks(amps), sampleRate: 8000, notes });
    expect(half).toBeGreaterThan(3);
    expect(fingerGapDb(d, a)).toBeCloseTo(6, 0);
  });

  it("is null for other drills", () => {
    const a = analyzeTake({ samples: plucks(d.notes.map(() => 0.5)), sampleRate: 8000, notes });
    expect(fingerGapDb(buildDrill("even-eighths", 60), a)).toBeNull();
    expect(checkLines(d, a)[0]).toEqual({ check: "volume", focus: true, goodPct: 100 });
  });
});

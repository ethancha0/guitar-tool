import { describe, expect, it } from "vitest";
import { analyzeTake } from "@/features/player/data/playAlong/takeAnalysis";
import { fromRow, matches, mergeSessions, sanitizeSession, sessionFromAnalysis } from "./practiceSessions";

function take() {
  const sr = 8000;
  const samples = new Int16Array(sr * 7);
  const notes = Array.from({ length: 10 }, (_, i) => ({ id: i, dueSec: 0.5 + i * 0.5, lengthSec: 0.5, offsetMs: i === 3 ? 90 : 0 }));
  for (const n of notes) {
    const at = Math.round((n.dueSec + n.offsetMs / 1000) * sr);
    for (let i = 0; i < 0.45 * sr; i++) samples[at + i] = Math.round(16000 * Math.exp(-i / sr / 1.5) * Math.sin((2 * Math.PI * 82 * i) / sr));
  }
  return analyzeTake({ samples, sampleRate: sr, notes });
}

describe("sessionFromAnalysis", () => {
  it("keeps the scores and one compact entry per note", () => {
    const s = sessionFromAnalysis(take(), { drill: "even-eighths", bpm: 72.4, now: 1000 });
    expect(s.drill).toBe("even-eighths");
    expect(s.songId).toBeNull();
    expect(s.bpm).toBe(72);
    expect(s.scores.greenPct).toBe(90);
    expect(s.scores.timingPct).toBe(90);
    expect(s.notes).toHaveLength(10);
    expect(s.notes[0].expectedMs).toBe(0);
    expect(s.notes[3]).toMatchObject({ expectedMs: 1500, offsetMs: 90, grade: "red" });
    expect(s.audioPath).toBeNull();
    expect(sanitizeSession(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it("knows which version of the song was played", () => {
    const easy = sessionFromAnalysis(take(), { songId: "abc", bpm: 60, version: "easy" });
    expect(easy.scores.version).toBe("easy");
    expect(sanitizeSession(JSON.parse(JSON.stringify(easy)))).toEqual(easy);
    expect(sessionFromAnalysis(take(), { songId: "abc", bpm: 60, version: null }).scores).not.toHaveProperty("version");
  });

  it("belongs to a song or a drill, never both", () => {
    const s = sessionFromAnalysis(take(), { drill: "the-shift", songId: "abc", bpm: 60 });
    expect(s.songId).toBeNull();
    expect(sanitizeSession({ ...s, songId: "abc" })).toBeNull();
    expect(sanitizeSession({ ...s, drill: null })).toBeNull();
    expect(sanitizeSession({ ...s, drill: "not-a-drill", songId: null })).toBeNull();
  });
});

describe("reading sessions back", () => {
  const a = sessionFromAnalysis(take(), { songId: "s1", bpm: 90, now: 2000 });
  const b = sessionFromAnalysis(take(), { drill: "long-short", bpm: 70, now: 1000 });

  it("turns a table row into a session", () => {
    const s = fromRow({
      id: a.id,
      song_id: "s1",
      drill: null,
      bpm: 90,
      scores: a.scores,
      notes: a.notes,
      audio_path: null,
      created_at: new Date(2000).toISOString(),
    });
    expect(s).toEqual(a);
  });

  it("merges account and device copies once each, oldest first", () => {
    expect(mergeSessions([a], [b, a]).map((s) => s.id)).toEqual([b.id, a.id]);
  });

  it("filters by song or drill", () => {
    expect(matches(a, { songId: "s1" })).toBe(true);
    expect(matches(a, { drill: "long-short" })).toBe(false);
    expect(matches(b, { drill: "long-short" })).toBe(true);
    expect(matches(b, {})).toBe(true);
  });
});

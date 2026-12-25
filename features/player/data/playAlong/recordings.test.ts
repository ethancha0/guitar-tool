import { describe, expect, it } from "vitest";
import type { NoteResult } from "./playAlongSession";
import {
  addRecording,
  cleanRecordingName,
  formatSec,
  makeRecording,
  recordingClip,
  recordingDetail,
  recordingName,
  recordState,
  songAt,
  type Recording,
} from "./recordings";
import { takeTimeAt, type TakeAudio } from "./takeRecorder";
import { makeTake } from "./takes";
import type { ScoredNote } from "./usePlayAlong";

const note = (id: number, audioTime: number): ScoredNote => ({
  id,
  scoreTime: audioTime,
  audioTime,
  midi: 40,
  bar: id,
  key: `k${id}`,
  meta: { beatInBar: 0, durationBeats: 1, timeSig: [4, 4], occurrence: 1, bpm: 120 },
});
const hit = (id: number): NoteResult => ({
  id,
  verdict: "perfect",
  offsetMs: 0,
  playedMidi: null,
  final: true,
});
/** 10 s of song from 20 s in, at `rate`, with half a second of pre-roll. */
const sound = (rate = 1, seconds = 10): TakeAudio => {
  const span = seconds / rate;
  return {
    sampleRate: 100,
    samples: new Float32Array(Math.round((span + 1.5) * 100)),
    startCtx: 99.5,
    endCtx: 100 + span,
    markers: [{ ctxTime: 100, mediaTime: 20, rate, running: true }],
    latencySec: 0.2,
  };
};
const rec = (id: number, seconds = 10): Recording =>
  makeRecording(id, -id, 1, sound(1, seconds), [], null);

describe("makeRecording", () => {
  it("keeps a take with nothing scored, with the bars it covers", () => {
    const notes = [note(1, 15), note(2, 21), note(3, 25), note(4, 35)];
    const r = makeRecording(-1, 1, 1, sound(), notes, null);
    expect(r.scored).toBe(false);
    expect(r.notes).toEqual([]);
    expect(r.barRange).toEqual({ from: 2, to: 3 });
    expect(r.samples.length).toBe(1150);
  });

  it("has no bars when it covers no written note", () => {
    const r = makeRecording(-1, 1, 1, sound(), [note(1, 50)], null);
    expect(r.barRange).toBeNull();
    expect(recordingDetail(r)).toBe("No written notes");
  });

  it("keeps the scored notes when Play Along took the same stretch", () => {
    const notes = [note(2, 21), note(3, 25)];
    const take = makeTake(7, sound(), notes, [hit(2), hit(3)]);
    const r = makeRecording(-1, 1, 2, sound(), notes, take);
    expect(r.id).toBe(-1);
    expect(r.scored).toBe(true);
    expect(r.notes).toHaveLength(2);
    expect(r.pass).toBe(2);
  });
});

describe("addRecording", () => {
  it("puts the newest first and drops the oldest past the count", () => {
    let list: Recording[] = [];
    let dropped = 0;
    for (let i = 1; i <= 12; i++) {
      const out = addRecording(list, rec(i));
      list = out.list;
      dropped += out.dropped;
    }
    expect(list).toHaveLength(10);
    expect(list[0].id).toBe(12);
    expect(list[9].id).toBe(3);
    expect(dropped).toBe(2);
  });

  it("drops the oldest past the minutes, but never the newest", () => {
    const long = (id: number) => rec(id, 400);
    let { list } = addRecording([], long(1));
    ({ list } = addRecording(list, long(2)));
    ({ list } = addRecording(list, long(3)));
    // 3 × 401.5 s is past 20 minutes.
    expect(list.map((r) => r.id)).toEqual([3, 2]);
    expect(addRecording([], rec(9, 3000)).list).toHaveLength(1);
  });
});

describe("pinned takes", () => {
  it("never drops a pinned take, and doesn't count it", () => {
    let list: Recording[] = [{ ...rec(1), pinned: true }];
    let dropped = 0;
    for (let i = 2; i <= 13; i++) {
      const out = addRecording(list, rec(i));
      list = out.list;
      dropped += out.dropped;
    }
    expect(list).toHaveLength(11);
    expect(list.at(-1)!.id).toBe(1);
    expect(list.filter((r) => !r.pinned)).toHaveLength(10);
    expect(dropped).toBe(2);
  });

  it("leaves pinned minutes out of the limit", () => {
    const long = (id: number) => rec(id, 400);
    let { list } = addRecording([], { ...long(1), pinned: true });
    ({ list } = addRecording(list, { ...long(2), pinned: true }));
    ({ list } = addRecording(list, long(3)));
    ({ list } = addRecording(list, long(4)));
    expect(list.map((r) => r.id)).toEqual([4, 3, 2, 1]);
  });
});

describe("names", () => {
  it("uses a given name in place of the take number", () => {
    expect(recordingName({ number: 4, pass: 2, name: "Best groove" })).toBe("Best groove");
    expect(cleanRecordingName("  Best   groove ")).toBe("Best groove");
    expect(cleanRecordingName("   ")).toBeUndefined();
    expect(cleanRecordingName("x".repeat(100))).toHaveLength(60);
  });

  it("names passes only when there were several", () => {
    expect(recordingName({ number: 4, pass: 1 })).toBe("Take 4");
    expect(recordingName({ number: 4, pass: 2 })).toBe("Take 4 · pass 2");
  });

  it("gives the bars and a slowed speed", () => {
    const notes = [note(5, 21), note(8, 24)];
    expect(recordingDetail(makeRecording(-1, 1, 1, sound(), notes, null))).toBe("Bars 5–8");
    expect(recordingDetail(makeRecording(-1, 1, 1, sound(0.7), notes, null))).toBe("Bars 5–8 · 70%");
  });

  it("formats minutes and seconds", () => {
    expect(formatSec(0)).toBe("0:00");
    expect(formatSec(42.9)).toBe("0:42");
    expect(formatSec(136)).toBe("2:16");
  });
});

describe("songAt and recordingClip", () => {
  it("is the inverse of takeTimeAt", () => {
    for (const rate of [1, 0.7]) {
      const s = sound(rate);
      const at = takeTimeAt(s, 23)!;
      expect(songAt(s, at)!.mediaTime).toBeCloseTo(23, 6);
      expect(songAt(s, at)!.rate).toBe(rate);
    }
  });

  it("plays from any point to the end, lined up with the song", () => {
    const s = sound();
    const clip = recordingClip(s, 2)!;
    expect(clip.from).toBe(2);
    expect(clip.duration).toBeCloseTo(9.5, 6);
    // Sample 2 s in was heard at ctx 101.5, played at 101.3: song 21.3.
    expect(clip.mediaFrom).toBeCloseTo(21.3, 6);
    expect(recordingClip(s, 11.5)).toBeNull();
  });

  it("follows a speed change", () => {
    const s: TakeAudio = {
      ...sound(),
      markers: [
        { ctxTime: 100, mediaTime: 20, rate: 1, running: true },
        { ctxTime: 104, mediaTime: 24, rate: 0.5, running: true },
      ],
    };
    const at = songAt(s, 6.7)!;
    expect(at.rate).toBe(0.5);
    expect(at.mediaTime).toBeCloseTo(24 + 2 * 0.5, 6);
  });
});

describe("recordState", () => {
  const base = { armed: true, inputStatus: "live" as const, countingIn: false, playing: true };
  it("follows the press, the input and playback", () => {
    expect(recordState({ ...base, armed: false, playing: false })).toBe("idle");
    expect(recordState({ ...base, inputStatus: "starting", playing: false })).toBe("starting");
    expect(recordState({ ...base, playing: false })).toBe("starting");
    expect(recordState({ ...base, countingIn: true, playing: false })).toBe("counting");
    expect(recordState(base)).toBe("recording");
  });
  it("shows an input error, pressed or not", () => {
    expect(recordState({ ...base, inputStatus: "error" })).toBe("error");
    expect(recordState({ ...base, armed: false, inputStatus: "error" })).toBe("error");
  });
});

import { describe, expect, it } from "vitest";
import { songPieces } from "@/features/studio/data/songOnTake";
import { recordingClip, type Recording } from "@/features/player/data/playAlong/recordings";
import { clipTime, nextClipName } from "./clipNames";
import {
  clipSpan,
  MAX_CLIP_SEC,
  msAt,
  PEAKS_PER_SEC,
  playedStretches,
  spanOfMark,
  takeOf,
  videoFor,
  videoSecAt,
  type Session,
} from "./session";

const SR = 100;
const run = (ctxTime: number, mediaTime: number, rate = 1) => ({ ctxTime, mediaTime, rate, running: true });
const stop = (ctxTime: number, mediaTime: number) => ({ ctxTime, mediaTime, rate: 1, running: false });

/** Starts at context time 100. Played from 10 s, paused at 30, on from 40 at half speed, looped at 60. */
const session = {
  sampleRate: SR,
  startCtx: 100,
  latencySec: 0,
  markers: [stop(99, 0), run(110, 5), stop(130, 25), run(140, 25, 0.5), run(160, 5, 0.5)],
} as unknown as Session;
const cut = (from: number, to: number, s = session) => takeOf(s, new Float32Array(Math.round((to - from) * SR)), from);
const pieces = (from: number, to: number, s = session) => songPieces(cut(from, to, s), to - from);

describe("the song under a part of a session", () => {
  it("is where it was, inside one play", () => {
    expect(pieces(15, 20)).toEqual([{ from: 0, to: 5, media: 10, rate: 1 }]);
  });

  it("is silent before it began and while it was paused", () => {
    expect(pieces(5, 45)).toEqual([
      { from: 5, to: 25, media: 5, rate: 1 },
      { from: 35, to: 40, media: 25, rate: 0.5 },
    ]);
  });

  it("follows a jump back, as a loop makes", () => {
    const p = pieces(50, 70);
    expect(p).toHaveLength(2);
    expect(p[0].media).toBeCloseTo(30, 1);
    expect(p[1].from).toBeCloseTo(10, 1);
    expect(p[1].media).toBeCloseTo(5, 1);
  });

  it("has none in a pause, and the clip still plays", () => {
    expect(pieces(31, 39)).toEqual([]);
    const clip = recordingClip({ ...cut(31, 39), notes: [] } as unknown as Recording, 0);
    expect(clip?.duration).toBeCloseTo(8);
  });

  it("comes one input delay later", () => {
    expect(pieces(5, 15, { ...session, latencySec: 0.5 } as Session)[0]).toMatchObject({ from: 5.5, media: 5 });
  });

  it("is the whole song's place when a cut was played", () => {
    const over = { ...session, places: [{ cutSec: 0, songSec: 100 }, { cutSec: 10, songSec: 50 }] } as Session;
    expect(pieces(12, 20, over)).toEqual([
      { from: 0, to: 3, media: 107, rate: 1 },
      { from: 3, to: 8, media: 50, rate: 1 },
    ]);
  });

  it("says the same however the session is divided", () => {
    const at = (from: number, to: number, sec: number) => {
      const p = pieces(from, to).find((x) => sec - from >= x.from && sec - from < x.to);
      return p ? p.media + (sec - from - p.from) * p.rate : null;
    };
    for (const sec of [12, 29.5, 35, 41, 58, 62]) {
      const whole = at(0, 80, sec);
      const part = at(sec - 1.5, sec + 6.5, sec);
      if (whole === null) expect(part).toBeNull();
      else expect(part).toBeCloseTo(whole, 1);
    }
  });
});

describe("finding what was played", () => {
  const peaks = (parts: Array<[sec: number, level: number]>) =>
    Float32Array.from(parts.flatMap(([sec, level]) => Array.from({ length: sec * PEAKS_PER_SEC }, (_, i) => (i % 7 ? level * 0.8 : level))));

  it("keeps a short rest and splits at a long one", () => {
    const s = playedStretches(peaks([[10, 0.002], [20, 0.3], [2, 0.002], [20, 0.3], [30, 0.002], [15, 0.2], [5, 0.002]]));
    expect(s.map((x) => [x.from, x.to])).toEqual([
      [expect.closeTo(9.5, 0), expect.closeTo(52.5, 0)],
      [expect.closeTo(81.5, 0), expect.closeTo(97.5, 0)],
    ]);
  });

  it("finds one long stretch when they never stopped, and none in silence", () => {
    expect(playedStretches(peaks([[60, 0.3]]))).toHaveLength(1);
    expect(playedStretches(peaks([[60, 0.001]]))).toEqual([]);
    expect(playedStretches(new Float32Array(0))).toEqual([]);
  });

  it("drops a knock", () => {
    expect(playedStretches(peaks([[20, 0.001], [1, 0.4], [20, 0.001]]))).toEqual([]);
  });

  it("picks what was played just before a mark", () => {
    const played = [{ from: 10, to: 30 }, { from: 50, to: 200 }];
    // Pressed in the pause after, a while into a take, and deep in a long one.
    expect(spanOfMark(35, played, 300)).toEqual({ from: 10, to: 30 });
    expect(spanOfMark(60, played, 300)).toEqual({ from: 50, to: 60 });
    expect(spanOfMark(150, played, 300)).toEqual({ from: 120, to: 150 });
    // The next take had only just begun, so it was the one before.
    expect(spanOfMark(51, played, 300)).toEqual({ from: 10, to: 30 });
    expect(spanOfMark(5, played, 300)).toEqual({ from: 0, to: 5 });
    expect(spanOfMark(0, [], 300)).toEqual({ from: 0, to: 1 });
  });

  it("keeps a clip inside the session and its limits", () => {
    expect(clipSpan(20, 10, 100)).toEqual({ from: 10, to: 20 });
    expect(clipSpan(-5, 200, 100)).toEqual({ from: 0, to: 100 });
    expect(clipSpan(99.8, 99.9, 100)).toEqual({ from: 99, to: 100 });
    expect(clipSpan(0, 2000, 3000)).toEqual({ from: 0, to: MAX_CLIP_SEC });
  });
});

describe("the camera’s film", () => {
  // The interface runs 100 ppm fast, 0.27 s over 45 minutes.
  const clocks = Array.from({ length: 541 }, (_, i) => ({ ctx: 100 + i * 5, ms: 7000 + (i * 5000) / 1.0001 }));
  const filmed = { startCtx: 100, latencySec: 0, clocks, videos: [{ stream: 1, mimeType: "video/mp4", startMs: 8000, endMs: 7000 + 1_000_000 }, { stream: 2, mimeType: "video/mp4", startMs: 7000 + 1_100_000, endMs: 7000 + 2_700_000 }] };

  it("follows both clocks over an hour", () => {
    expect(videoSecAt(filmed, filmed.videos[0], 1)).toBeCloseTo(0, 3);
    expect(msAt(clocks, 100 + 2700)).toBeCloseTo(7000 + 2_699_730, 0);
    expect(msAt(clocks, 100 + 2702)).toBeCloseTo(7000 + 2_701_730, 0);
    expect(msAt([], 5)).toBeNull();
  });

  it("is the one that shows most of a clip", () => {
    expect(videoFor(filmed, { from: 10, to: 20 })?.stream).toBe(1);
    expect(videoFor(filmed, { from: 990, to: 1200 })?.stream).toBe(2);
    expect(videoFor(filmed, { from: 1020, to: 1080 })).toBeNull();
  });
});

describe("a clip’s name and time", () => {
  const clip = (name: string, recordedAt: number) => ({ name, recordedAt, number: 1, from: 0, to: 1 });
  it("counts on, whatever others are called", () => {
    expect(nextClipName([])).toBe("Clip 1");
    expect(nextClipName([clip("Clip 4", 1), clip("Verse", 2)])).toBe("Clip 5");
  });
  it("never shares a moment with another clip, which would replace it", () => {
    expect(clipTime({ startedAt: 1000, clips: [clip("a", 3000), clip("b", 3001)] }, 2)).toBe(3002);
  });
});

import { describe, expect, it } from "vitest";
import {
  MAX_TAKE_SEC,
  PRE_ROLL_SEC,
  TAIL_SEC,
  TakeRecorder,
  takeCovers,
  takeForFile,
  takeRateAt,
  takeTimeAt,
  type TakeAudio,
  type TakeMarker,
} from "./takeRecorder";
import { encodeWav } from "./wav";

const SR = 8000;
const BLOCK = 128;

/**
 * An input running from context time `from`, with a one-sample click at each of
 * `clicks` (context times). `until` feeds it, so events can land in between.
 */
function rig(clicks: number[], opts: { from?: number; drop?: [number, number] } = {}) {
  const rec = new TakeRecorder(SR);
  const start = opts.from ?? 100;
  let block = 0;
  const until = (t: number) => {
    for (; start + (block * BLOCK) / SR < t; block++) {
      const time = start + (block * BLOCK) / SR;
      if (opts.drop && time >= opts.drop[0] && time < opts.drop[1]) continue;
      const s = new Float32Array(BLOCK);
      for (const c of clicks) {
        const i = Math.round((c - time) * SR);
        if (i >= 0 && i < BLOCK) s[i] = 0.9;
      }
      rec.push(s, time);
    }
  };
  return { rec, until };
}

/** Distance from where the take says a moment is to the nearest click, seconds. */
function clickError(take: TakeAudio, at: number): number {
  let best = Infinity;
  take.samples.forEach((s, i) => {
    if (s > 0.3) best = Math.min(best, Math.abs(i / SR - at));
  });
  return best;
}

const mark = (ctxTime: number, mediaTime: number, rate = 1, running = true): TakeMarker => ({
  ctxTime,
  mediaTime,
  rate,
  running,
});

describe("TakeRecorder", () => {
  it.each([1, 0.7, 0.5])("finds each note within 5 ms at speed %s", (rate) => {
    const latency = 0.21;
    const notes = [30.1, 30.6, 31.4, 33.2];
    const t0 = 102.0137;
    const { rec, until } = rig(notes.map((m) => t0 + (m - 30) / rate + latency));
    until(t0);
    rec.begin(mark(t0, 30, rate));
    const end = t0 + 4 / rate;
    until(end);
    let take: TakeAudio | null = null;
    rec.finish(end, latency, (t) => (take = t));
    until(end + TAIL_SEC + 0.1);
    expect(take).not.toBeNull();
    // Without it the take would be played back with the mp3 itself, not its exact copy.
    expect(take!.exactSong).toBe(true);
    for (const m of notes) expect(clickError(take!, takeTimeAt(take!, m)!)).toBeLessThan(0.005);
  });

  it("follows a speed change in the middle", () => {
    // 2 s at full speed from 10, then 70%.
    const at = (m: number) => (m <= 12 ? 101 + (m - 10) : 103 + (m - 12) / 0.7);
    const notes = [10.5, 11.9, 12.2, 13.8];
    const { rec, until } = rig(notes.map((m) => at(m) + 0.1));
    until(101);
    rec.begin(mark(101, 10));
    until(103);
    rec.mark(mark(103, 12, 0.7));
    until(106);
    let take: TakeAudio | null = null;
    rec.finish(106, 0.1, (t) => (take = t));
    until(108);
    for (const m of notes) expect(clickError(take!, takeTimeAt(take!, m)!)).toBeLessThan(0.005);
    expect(takeRateAt(take!, 11)).toBe(1);
    expect(takeRateAt(take!, 13)).toBe(0.7);
    expect(takeForFile(take!).aligned).toBe(false);
  });

  it("keeps every loop pass apart, with the early first note and the late last one", () => {
    const latency = 0.15;
    const takes: TakeAudio[] = [];
    // Three passes over 20-24, back to back. The first note is struck 80 ms
    // early, before the rewind; the last is heard after it.
    const passes = [101, 105, 109];
    const played = [19.92, 21, 23.95];
    const { rec, until } = rig(passes.flatMap((p) => played.map((m) => p + (m - 20) + latency)));
    for (const p of passes) {
      until(p);
      if (rec.recording) rec.finish(p, latency, (t) => takes.push(t));
      rec.begin(mark(p, 20));
    }
    until(113);
    rec.finish(113, latency, (t) => takes.push(t));
    until(115);
    expect(takes).toHaveLength(3);
    for (const t of takes) {
      for (const m of played) expect(clickError(t, takeTimeAt(t, m)!)).toBeLessThan(0.005);
    }
  });

  it("trusts the later of two measurements of the same start", () => {
    const { rec, until } = rig([101.55]);
    until(101);
    rec.begin(mark(101, 5));
    // The sound really started 50 ms after "play".
    rec.mark(mark(101.05, 5));
    until(103);
    let take: TakeAudio | null = null;
    rec.finish(103, 0, (t) => (take = t));
    until(105);
    expect(clickError(take!, takeTimeAt(take!, 5.5)!)).toBeLessThan(0.005);
  });

  it("fills a skip in the input with silence", () => {
    const { rec, until } = rig([104], { drop: [102, 102.5] });
    until(101);
    rec.begin(mark(101, 0));
    until(105);
    let take: TakeAudio | null = null;
    rec.finish(105, 0, (t) => (take = t));
    until(107);
    expect(clickError(take!, takeTimeAt(take!, 3)!)).toBeLessThan(0.005);
  });

  it("has pre-roll and tail, and knows what it covers", () => {
    const { rec, until } = rig([]);
    until(105);
    rec.begin(mark(105, 50));
    until(108);
    let take: TakeAudio | null = null;
    rec.finish(108, 0, (t) => (take = t));
    expect(take).toBeNull();
    until(110);
    expect(take!.samples.length / SR).toBeCloseTo(3 + PRE_ROLL_SEC + TAIL_SEC, 1);
    expect(takeCovers(take!, 49)).toBe(false);
    expect(takeCovers(take!, 51)).toBe(true);
    expect(takeCovers(take!, 54)).toBe(false);
  });

  it("drops a tap on play, and hands over early when the input closes", () => {
    const { rec, until } = rig([]);
    const takes: TakeAudio[] = [];
    until(101);
    rec.begin(mark(101, 0));
    until(101.5);
    rec.finish(101.5, 0, (t) => takes.push(t));
    until(103);
    expect(takes).toHaveLength(0);
    rec.begin(mark(103, 0));
    until(105);
    rec.finish(105, 0, (t) => takes.push(t));
    rec.flush();
    expect(takes).toHaveLength(1);
  });

  it("stops growing at the limit", () => {
    const rec = new TakeRecorder(100);
    const second = new Float32Array(100);
    rec.push(second, 0);
    rec.begin(mark(1, 0));
    for (let t = 1; t < MAX_TAKE_SEC + 60; t++) rec.push(second, t);
    let take: TakeAudio | null = null;
    rec.finish(MAX_TAKE_SEC + 60, 0, (t) => (take = t));
    rec.push(second, MAX_TAKE_SEC + 60);
    expect(take!.samples.length).toBeLessThanOrEqual(MAX_TAKE_SEC * 100 + 100);
    expect(take!.samples.length).toBeGreaterThan(MAX_TAKE_SEC * 100 - 200);
  });
});

describe("takeForFile", () => {
  const take = (mediaStart: number): TakeAudio => {
    const { rec, until } = rig([102.2]);
    until(101);
    rec.begin(mark(101, mediaStart));
    until(104);
    let out: TakeAudio | null = null;
    rec.finish(104, 0.2, (t) => (out = t));
    until(106);
    return out!;
  };
  const click = (x: Float32Array) => x.findIndex((s) => s > 0.3) / SR;

  it("lines a full-speed take up with 0:00 of the song", () => {
    // Struck 1 s into the take: at 1 s, and at 31 s, of the song.
    expect(takeForFile(take(0)).aligned).toBe(true);
    expect(click(takeForFile(take(0)).samples)).toBeCloseTo(1, 2);
    expect(click(takeForFile(take(30)).samples)).toBeCloseTo(31, 2);
  });

  it("writes a playable WAV", () => {
    const w = encodeWav(new Int16Array([0, 100, -100]), SR);
    const dv = new DataView(w.buffer);
    expect(w.length).toBe(50);
    expect(dv.getUint32(24, true)).toBe(SR);
    expect(dv.getInt16(48, true)).toBe(-100);
  });
});

it("keeps the samples exactly as they came in", () => {
  const rec = new TakeRecorder(1000);
  const quiet = Float32Array.from({ length: 5000 }, (_, i) => 1e-6 * Math.sin(i));
  rec.push(quiet.subarray(0, 500), 9.5);
  rec.begin({ ctxTime: 10, mediaTime: 0, rate: 1, running: true });
  rec.push(quiet.subarray(500), 10);
  let take: TakeAudio | undefined;
  rec.finish(13, 0, (t) => (take = t));
  rec.flush();
  expect(take!.samples).toEqual(quiet.slice(0, take!.samples.length));
  expect(take!.samples.length).toBeGreaterThan(4000);
});

it("a refined marker corrects the last one from its start", () => {
  const rec = new TakeRecorder(1000);
  rec.begin({ ctxTime: 10, mediaTime: 20, rate: 1, running: true });
  for (let t = 9; t < 14; t += 0.1) rec.push(new Float32Array(100), t);
  rec.mark({ ctxTime: 10.35, mediaTime: 20.3, rate: 1, running: true }, true);
  let take: TakeAudio | undefined;
  rec.finish(13, 0, (t) => (take = t));
  rec.flush();
  expect(take!.markers).toHaveLength(1);
  expect(takeTimeAt(take!, 22)! + take!.startCtx).toBeCloseTo(12.05, 6);
});

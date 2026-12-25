import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildCutTimeline } from "./cutTimeline";
import { CutTransport } from "./cutTransport";
import type { CutEnding } from "./cutTypes";
import type { Stretcher } from "./stretcher";
import { testCut, testGrid, testSection } from "./testing";

/** Enough of an AudioContext to see what is scheduled when. The clock is the timers'. */
class FakeContext {
  sources: Array<{ when: number; offset: number; duration: number; stopped: number | null; rate: number }> = [];
  destination = {};
  private readonly t0 = performance.now();
  get currentTime() {
    return (performance.now() - this.t0) / 1000;
  }
  resume = () => Promise.resolve();
  createGain() {
    const curves: Array<[number, number]> = [];
    const gain = {
      value: 1,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      setTargetAtTime() {},
      cancelScheduledValues() {},
      // The real one throws when two curves overlap.
      setValueCurveAtTime(_: Float32Array, at: number, seconds: number) {
        if (curves.some(([a, b]) => at < b && at + seconds > a)) throw new Error("curves overlap");
        curves.push([at, at + seconds]);
      },
    };
    return { gain, connect() {}, disconnect() {} };
  }
  createBufferSource() {
    const log = { when: 0, offset: 0, duration: 0, stopped: null as number | null, rate: 1 };
    const all = this.sources;
    return {
      buffer: null,
      playbackRate: {
        set value(v: number) {
          log.rate = v;
        },
      },
      connect() {},
      start(when: number, offset: number, duration: number) {
        all.push(Object.assign(log, { when, offset, duration }));
      },
      stop(at: number) {
        log.stopped = at;
      },
    };
  }
}

const slowStretcher = (): Stretcher => {
  let ready = false;
  return {
    get ready() {
      return ready;
    },
    latencySec: 0.1,
    load: () =>
      new Promise((res) =>
        setTimeout(() => {
          ready = true;
          res();
        }, 100),
      ),
    connect: () => null,
    dispose() {},
  };
};

const CUT: CutEnding = { type: "cut", fadeSec: 4 };
const grid = testGrid(Array(8).fill(120));
const sections = [testSection("verse", 0, 3), testSection("chorus", 4, 8)];
const timeline = buildCutTimeline(testCut(["chorus", "verse"]), sections, grid);

function setup(stretcher: Stretcher | null = null) {
  const ctx = new FakeContext();
  const t = new CutTransport(ctx as unknown as AudioContext, { stretcher });
  t.setSound("original", { buffer: {} as AudioBuffer, offsetSec: 0, tail: null });
  t.setCut(timeline, CUT);
  const events: string[] = [];
  for (const e of ["play", "playing", "pause", "ended"]) t.addEventListener(e, () => events.push(e));
  return { ctx, t, events, live: () => ctx.sources.filter((s) => s.stopped === null) };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("playing a cut", () => {
  it("schedules every part at once, on the clock", async () => {
    const { ctx, t } = setup();
    await t.play();
    const [a, b] = ctx.sources;
    expect(ctx.sources).toHaveLength(2);
    expect(a.offset).toBeCloseTo(9, 6);
    expect(b.offset).toBeCloseTo(1 - 0.01, 6);
    // Half a crossfade before the join, 8 s in.
    expect(b.when - a.when).toBeCloseTo(8 - 0.01, 6);
  });

  it("follows the clock, and ends once", async () => {
    const { t, events } = setup();
    await t.play();
    await vi.advanceTimersByTimeAsync(5040);
    expect(t.currentTime).toBeCloseTo(5, 2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.paused).toBe(true);
    expect(t.currentTime).toBe(14);
    expect(events).toEqual(["play", "playing", "pause", "ended"]);
    await t.play();
    expect(t.currentTime).toBe(0);
  });

  it("pauses where it is and goes on from there", async () => {
    const { ctx, t } = setup();
    await t.play();
    await vi.advanceTimersByTimeAsync(9040);
    t.pause();
    expect(t.currentTime).toBeCloseTo(9, 2);
    ctx.sources.length = 0;
    await t.play();
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].offset).toBeCloseTo(2, 2);
  });

  it("seeks exactly onto a join while playing", async () => {
    const { ctx, t, live } = setup();
    await t.play();
    await vi.advanceTimersByTimeAsync(1000);
    t.currentTime = 8;
    expect(t.currentTime).toBe(8);
    // The verse, and what is left of the chorus's crossfade.
    expect(live().map((s) => s.offset)).toEqual([expect.closeTo(17, 6), expect.closeTo(1, 6)]);
    expect(live()[1].when).toBeCloseTo(ctx.currentTime + 0.04, 3);
  });

  it("plays a range once and goes back to its start", async () => {
    const { t, events } = setup();
    await t.playRange({ from: 4, to: 6 });
    await vi.advanceTimersByTimeAsync(2200);
    expect(t.paused).toBe(true);
    expect(t.currentTime).toBe(4);
    expect(events).not.toContain("ended");
  });

  it("loops a range, each pass on the end of the one before", async () => {
    const { ctx, t } = setup();
    const starts: number[] = [];
    await t.playRange({
      from: 4,
      to: 6,
      pass: (n) => (n < 3 ? { rate: 1, leadSec: 0.5, onScheduled: (_, at) => starts.push(at(4)) } : null),
    });
    await vi.advanceTimersByTimeAsync(9000);
    expect(starts).toHaveLength(3);
    expect(starts[1] - starts[0]).toBeCloseTo(2.5, 6);
    expect(starts[2] - starts[1]).toBeCloseTo(2.5, 6);
    expect(ctx.sources).toHaveLength(3);
    expect(t.paused).toBe(true);
  });

  it("gives each pass its speed, and the old one back afterwards", async () => {
    const { ctx, t } = setup();
    t.playbackRate = 0.8;
    await t.playRange({ from: 4, to: 6, pass: (n) => ({ rate: 0.5 + n * 0.25, leadSec: 0 }) });
    await vi.advanceTimersByTimeAsync(4500);
    expect(t.looping).toBe(true);
    expect(ctx.sources.slice(0, 2).map((s) => s.rate)).toEqual([0.5, 0.75]);
    // At half speed two seconds take four, and the next pass follows without a gap.
    expect(ctx.sources[1].when - ctx.sources[0].when).toBeCloseTo(4, 6);
    t.pause();
    expect(t.playbackRate).toBe(0.8);
    expect(t.currentTime).toBe(4);
  });

  it("goes back to the old speed when a seek leaves the loop, and keeps one set after that", async () => {
    const { t } = setup();
    await t.playRange({ from: 6, to: 10, pass: () => ({ rate: 0.6, leadSec: 0 }) });
    await vi.advanceTimersByTimeAsync(500);
    expect(t.playbackRate).toBe(0.6);
    t.seek(2);
    expect([t.looping, t.playbackRate]).toEqual([false, 1]);
    t.setRate(0.8);
    await vi.advanceTimersByTimeAsync(500);
    t.pause();
    expect(t.playbackRate).toBe(0.8);
  });

  it("starts a loop once when a sound arrives while the stretcher loads", async () => {
    const { ctx, t } = setup(slowStretcher());
    const passes: number[] = [];
    const started = t.playRange({
      from: 6,
      to: 10,
      pass: (n) => (passes.push(n), { rate: 0.5, leadSec: 0 }),
    });
    t.setSound("noBass", { buffer: {} as AudioBuffer, offsetSec: 0, tail: null });
    expect(ctx.sources).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(300);
    await started;
    expect(passes).toEqual([0]);
  });

  it("changes speed without losing its place", async () => {
    const { t, live } = setup();
    await t.play();
    await vi.advanceTimersByTimeAsync(2040);
    t.playbackRate = 0.5;
    await vi.advanceTimersByTimeAsync(1000);
    expect(live()[0].rate).toBe(0.5);
    expect(t.currentTime).toBeCloseTo(2.52, 1);
  });
});

describe("while the stretcher loads", () => {
  it("isn't started by a request that was overtaken", async () => {
    const { t, live } = setup(slowStretcher());
    await t.play();
    t.playbackRate = 0.5;
    t.setSound("original", { buffer: {} as AudioBuffer, offsetSec: 0, tail: null });
    t.setCut(timeline, CUT);
    void t.playRange({ from: 6, to: 10 });
    await vi.advanceTimersByTimeAsync(300);
    expect(t.inRange).toBe(true);
    expect(t.currentTime).toBeGreaterThanOrEqual(6);
    expect(live()).toHaveLength(2);
  });

  it("stays stopped when paused meanwhile", async () => {
    const { t, live } = setup(slowStretcher());
    t.playbackRate = 0.5;
    void t.play();
    t.pause();
    await vi.advanceTimersByTimeAsync(300);
    expect(t.paused).toBe(true);
    expect(live()).toHaveLength(0);
  });

  it("gets going when the speed changes a second time", async () => {
    const { t, events } = setup(slowStretcher());
    t.playbackRate = 0.5;
    void t.play();
    t.playbackRate = 0.75;
    await vi.advanceTimersByTimeAsync(400);
    expect(t.currentTime).toBeGreaterThan(0);
    expect(events).toEqual(["play", "playing"]);
  });
});

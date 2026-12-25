import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioClock, mediaTimeAtCtx, projectMediaTime } from "./audioClock";
import { FakeAudio, FakeContext } from "./testing/fakePlayback";

describe("projectMediaTime", () => {
  it("advances media time by elapsed context time at rate 1", () => {
    const anchor = { mediaTime: 10, ctxTime: 100, rate: 1, running: true };
    expect(projectMediaTime(anchor, 100)).toBeCloseTo(10, 9);
    expect(projectMediaTime(anchor, 100.5)).toBeCloseTo(10.5, 9);
    expect(projectMediaTime(anchor, 102)).toBeCloseTo(12, 9);
  });

  it("scales by playback rate", () => {
    const anchor = { mediaTime: 4, ctxTime: 0, rate: 0.5, running: true };
    expect(projectMediaTime(anchor, 2)).toBeCloseTo(5, 9);
    const fast = { mediaTime: 4, ctxTime: 0, rate: 1.5, running: true };
    expect(projectMediaTime(fast, 2)).toBeCloseTo(7, 9);
  });

  it("freezes when paused", () => {
    const anchor = { mediaTime: 30, ctxTime: 0, rate: 1, running: false };
    expect(projectMediaTime(anchor, 999)).toBe(30);
  });

  it("never projects backward before the anchor", () => {
    const anchor = { mediaTime: 5, ctxTime: 10, rate: 1, running: true };
    // ctxNow < ctxTime (clock skew) -> clamp elapsed at 0
    expect(projectMediaTime(anchor, 9)).toBe(5);
  });
});

describe("mediaTimeAtCtx", () => {
  const anchor = { mediaTime: 10, ctxTime: 100, rate: 0.5, running: true };

  it("projects forward at the playback rate", () => {
    expect(mediaTimeAtCtx(anchor, 102)).toBeCloseTo(11);
  });

  it("looks a little before the anchor instead of clamping to it", () => {
    expect(mediaTimeAtCtx(anchor, 99.9)).toBeCloseTo(9.95);
  });

  it("limits how far back it will look", () => {
    expect(mediaTimeAtCtx(anchor, 90)).toBeCloseTo(10 - 0.2 * 0.5);
  });

  it("holds still while paused", () => {
    expect(mediaTimeAtCtx({ ...anchor, running: false }, 150)).toBe(10);
  });
});

describe("AudioClock settling", () => {
  let ctx: FakeContext;
  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new FakeContext();
  });
  afterEach(() => vi.useRealTimers());

  const make = (lag: number, settle?: boolean) => {
    const el = new FakeAudio(ctx, lag);
    const refined: boolean[] = [];
    const clock = new AudioClock(el.real, {
      context: ctx.real,
      settle,
      onAnchor: (_, r) => refined.push(r),
    });
    const error = () => clock.mediaTimeAt(ctx.currentTime) - el.currentTime;
    return { el, clock, refined, error };
  };

  it("runs ahead by the start delay without it", () => {
    const { el, error, clock } = make(0.06, false);
    el.start(10);
    ctx.run(1);
    expect(error()).toBeCloseTo(0.06, 3);
    clock.dispose();
  });

  // The practice view forgot to ask for it, and judged every note 81-88 ms late.
  it("is exact once the sound is moving, at any speed, without being asked", () => {
    for (const rate of [1, 0.7]) {
      const { el, error, clock, refined } = make(0.06);
      el.playbackRate = rate;
      el.start(10);
      ctx.run(0.5);
      expect(error()).toBeCloseTo(0, 3);
      expect(refined).toEqual([false, false, true]);
      clock.dispose();
    }
  });

  it("expects of the next start what the last few took, whatever one odd one did", () => {
    const { el, error, clock } = make(0.06);
    for (const lag of [0.06, 0.06, 0.12, 0.06]) {
      el.lag = lag;
      el.start(10);
      ctx.run(0.6);
      expect(error()).toBeCloseTo(0, 3);
      el.pause();
    }
    el.start(10);
    ctx.run(0.1);
    expect(error()).toBeCloseTo(0, 3);
    clock.dispose();
  });

  it("knows a jump by when it was asked for, not by when the news of it comes", () => {
    const { el, error, clock } = make(0.06);
    el.start(5);
    ctx.run(0.6);
    // Finding the place takes 30 ms, and is learned from the first jump.
    for (const news of [0, 0.04, 0.02]) {
      el.jump(20, (sec) => ctx.run(sec), 0.03, news);
      expect(clock.startedAt).toBe(20);
      ctx.run(0.1);
      if (news) expect(error()).toBeCloseTo(0, 3);
      ctx.run(0.5);
      expect(error()).toBeCloseTo(0, 3);
    }
    // So late that the sound is already moving: then the element is right.
    el.jump(20, (sec) => ctx.run(sec), 0.03, 0.12);
    expect(error()).toBeCloseTo(0, 3);
    clock.dispose();
  });

  // "play" comes just before "playing", and a synth starts its first note on it.
  it("expects the delay from the moment it says play", () => {
    const { el, error, clock } = make(0.06);
    el.start(10);
    ctx.run(0.6);
    el.pause();
    el.start(20, ["play"]);
    ctx.run(0.1);
    expect(error()).toBeCloseTo(0, 3);
    clock.dispose();
  });

  it("drops a measurement when playback pauses first", () => {
    const { el, clock, refined } = make(0.06, true);
    el.start(10);
    ctx.run(0.2);
    el.pause();
    ctx.run(0.5);
    expect(refined).not.toContain(true);
    clock.dispose();
  });
});

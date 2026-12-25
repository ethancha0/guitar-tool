import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { playCountIn } from "./clickTrack";
import { FakeContext } from "./testing/fakePlayback";

describe("playCountIn", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const beats = (...leads: number[]) => leads.map((leadSec, i) => ({ leadSec, accent: i === 0 }));
  const count = (clicks: { leadSec: number; accent: boolean }[]) => {
    const ctx = new FakeContext();
    let startedAt = 0;
    playCountIn(ctx.real, clicks, { onComplete: () => (startedAt = ctx.currentTime) });
    ctx.run(3);
    const heard = ctx.heard("clicks").map((c) => c.at);
    return { heard, startedAt };
  };

  // Started on the beat, it was heard 45 to 76 ms after it.
  it("clicks the beats and starts the song a little before the next one", () => {
    const { heard, startedAt } = count(beats(2, 1.5, 1, 0.5));
    expect(heard.map((t) => t - heard[0])).toEqual([0, 0.5, 1, 1.5].map((t) => expect.closeTo(t, 5)));
    expect(startedAt).toBeCloseTo(heard[0] + 2 - 0.06, 2);
  });

  it("starts the song after the clicks have begun, however short the beat", () => {
    const { heard, startedAt } = count(beats(0.05));
    expect(startedAt).toBeCloseTo(heard[0], 2);
  });
});

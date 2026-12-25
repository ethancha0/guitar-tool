import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  andAtFromTripletFeel,
  buildClickGrid,
  firstAtOrAfter,
  heardBpm,
  SongMetronome,
} from "./metronome";
import { SyncMap } from "./syncMap";
import { FakeAudio, FakeContext } from "./testing/fakePlayback";

// Two bars of 4/4 at 120 BPM: a beat every 0.5 s.
const beats = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
const bars = [{ startSec: 0 }, { startSec: 2 }];

describe("buildClickGrid", () => {
  it("clicks every beat and accents beat 1", () => {
    const grid = buildClickGrid(beats, bars);
    expect(grid.map((c) => c.scoreTime)).toEqual(beats);
    expect(grid.filter((c) => c.accent).map((c) => c.scoreTime)).toEqual([0, 2]);
    expect(grid.some((c) => c.offbeat)).toBe(false);
  });

  it("adds the ands halfway between beats, the last one included", () => {
    const grid = buildClickGrid(beats, bars, { eighths: true });
    expect(grid).toHaveLength(16);
    const ands = grid.filter((c) => c.offbeat).map((c) => c.scoreTime);
    expect(ands).toEqual([0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75]);
    expect(grid.filter((c) => c.offbeat).every((c) => !c.accent)).toBe(true);
  });

  it("puts the swung and two-thirds of the way through the beat", () => {
    const swung = bars.map((b) => ({ ...b, andAt: 2 / 3 }));
    const ands = buildClickGrid(beats, swung, { eighths: true })
      .filter((c) => c.offbeat)
      .map((c) => c.scoreTime);
    expect(ands[0]).toBeCloseTo(1 / 3);
    expect(ands[1]).toBeCloseTo(0.5 + 1 / 3);
  });

  it("clicks 6/8 in two, with the 8ths between as the softer clicks", () => {
    // Two bars of 6/8: an 8th every 0.25 s.
    const eighths = Array.from({ length: 12 }, (_, i) => i * 0.25);
    const sixEight = [
      { startSec: 0, beats: 6, denominator: 8 },
      { startSec: 1.5, beats: 6, denominator: 8 },
    ];
    const plain = buildClickGrid(eighths, sixEight);
    expect(plain.map((c) => c.scoreTime)).toEqual([0, 0.75, 1.5, 2.25]);
    expect(plain.filter((c) => c.accent).map((c) => c.scoreTime)).toEqual([0, 1.5]);

    const sub = buildClickGrid(eighths, sixEight, { eighths: true });
    expect(sub).toHaveLength(12);
    expect(sub.filter((c) => !c.offbeat).map((c) => c.scoreTime)).toEqual([0, 0.75, 1.5, 2.25]);
  });

  it("follows a change of time signature", () => {
    // A bar of 4/4 at 0.5 s a beat, then a bar of 6/8 at 0.25 s an 8th.
    const mixed = [0, 0.5, 1, 1.5, 2, 2.25, 2.5, 2.75, 3, 3.25];
    const grid = buildClickGrid(mixed, [{ startSec: 0 }, { startSec: 2, beats: 6, denominator: 8 }]);
    expect(grid.map((c) => c.scoreTime)).toEqual([0, 0.5, 1, 1.5, 2, 2.75]);
  });

  it("keeps clicks in time order", () => {
    const grid = buildClickGrid(beats, bars, { eighths: true });
    const times = grid.map((c) => c.scoreTime);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
});

describe("andAtFromTripletFeel", () => {
  it("moves the and for 8th-note feels only", () => {
    expect(andAtFromTripletFeel(2)).toBeCloseTo(2 / 3);
    expect(andAtFromTripletFeel(4)).toBe(0.75);
    expect(andAtFromTripletFeel(1)).toBeUndefined();
    expect(andAtFromTripletFeel(0)).toBeUndefined();
  });
});

describe("heardBpm", () => {
  it("reads the score tempo with no map at full speed", () => {
    expect(heardBpm(beats, 1, (t) => t)).toBeCloseTo(120);
  });

  it("follows the recording through the map, and the playback speed", () => {
    // The band plays 10% slower than written.
    const slow = (t: number) => t * 1.1;
    expect(heardBpm(beats, 1, slow)).toBeCloseTo(120 / 1.1, 1);
    expect(heardBpm(beats, 1, (t) => t, 0.8)).toBeCloseTo(96);
  });

  it("ignores one odd beat gap", () => {
    const odd = [0, 0.5, 1, 1.2, 1.5, 2, 2.5, 3];
    expect(heardBpm(odd, 1.2, (t) => t)).toBeCloseTo(120);
  });

  it("is null with too few beats", () => {
    expect(heardBpm([0], 0, (t) => t)).toBeNull();
  });
});

describe("firstAtOrAfter", () => {
  it("finds the next click", () => {
    expect(firstAtOrAfter([0, 1, 2, 3], 1.5)).toBe(2);
    expect(firstAtOrAfter([0, 1, 2, 3], 1)).toBe(1);
    expect(firstAtOrAfter([0, 1, 2, 3], 9)).toBe(4);
    expect(firstAtOrAfter([], 0)).toBe(0);
  });
});

describe("SongMetronome with the recording", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const clicksOver = (map: SyncMap, from: number, sec: number, set?: (ctx: FakeContext, audio: FakeAudio) => void) => {
    const ctx = new FakeContext();
    const metronome = new SongMetronome(ctx.real);
    metronome.setClicks(buildClickGrid(beats, bars));
    metronome.setSyncMap(map);
    metronome.setEnabled(true);
    const audio = new FakeAudio(ctx, 0.05);
    set?.(ctx, audio);
    const detach = metronome.attach(audio.real);
    audio.start(from);
    ctx.run(sec);
    const heard = ctx.heard("clicks").map((c) => c.at + ctx.outputLatency - audio.heardAt(0));
    detach();
    return heard;
  };

  it("clicks on the beats, where the recording has them", () => {
    const heard = clicksOver(SyncMap.fromConstantOffset(1, 4), 0, 6);
    expect(heard).toHaveLength(8);
    heard.forEach((at, i) => expect(at).toBeCloseTo(1 + beats[i], 2));
  });

  it("is heard on the beats, however long the output takes", () => {
    for (const delay of [0.035, 0.25]) {
      const heard = clicksOver(SyncMap.fromConstantOffset(1, 4), 0, 6, (ctx) => (ctx.outputLatency = delay));
      expect(heard).toHaveLength(8);
      heard.forEach((at, i) => expect(at).toBeCloseTo(1 + beats[i], 2));
    }
  });

  // A third of a second in, the position of a slowed song moves on by 24 ms. A click due
  // just then used to be passed over, on every pass of a loop.
  it("misses no click when the position is corrected", () => {
    vi.stubGlobal("navigator", { userAgent: "Chrome/159.0.0.0" });
    for (const lag of [0.01, 0.05, 0.1]) {
      for (let from = 0.6; from < 1; from += 0.02) {
        const slowed = (_: FakeContext, audio: FakeAudio) => void Object.assign(audio, { playbackRate: 0.5, lag });
        const heard = clicksOver(SyncMap.fromConstantOffset(1, 4), from, 4, slowed);
        const beatsHeard = heard.slice(0, 3).map((at) => Math.round(at) / 2);
        expect(beatsHeard, `from ${from.toFixed(2)} s, heard after ${lag} s`).toEqual([1, 1.5, 2]);
      }
    }
    vi.unstubAllGlobals();
  });

  // The position is measured a few times over as playback gets going, and once more
  // a moment later.
  it("sounds the click it starts on once", () => {
    for (const start of [1, 2.996, 3, 3.004]) {
      const heard = clicksOver(SyncMap.fromConstantOffset(1, 4), start, 6);
      expect(heard.length, `from ${start} s`).toBe(start <= 1 ? 8 : 4);
    }
  });

  // Every beat it doesn't have maps to its first or last moment.
  it("doesn't click for what a recording leaves out at its start or end", () => {
    const stopsEarly = SyncMap.fromConstantOffset(1, 1).withTerminalAnchor(4, 2.7);
    expect(clicksOver(stopsEarly, 0, 6)).toHaveLength(4);
    const startsLate = SyncMap.fromPoints([
      { scoreTime: 2, audioTime: 0.2 },
      { scoreTime: 4, audioTime: 2.2 },
    ]);
    expect(clicksOver(startsLate, 0, 6)).toHaveLength(4);
  });
});

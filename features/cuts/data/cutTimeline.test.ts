import { describe, expect, it } from "vitest";

import { SyncMap, type SyncPoint } from "@/features/player/data/syncMap";
import {
  buildCutTimeline,
  cutBarAt,
  cutSyncPoints,
  cutToSong,
  joinWindow,
  RING_SEC,
  songToCut,
  type CutTimeline,
} from "./cutTimeline";
import { buildSongGrid, type SongGrid } from "./songGrid";
import type { CutEnding } from "./cutTypes";
import { testCut as cutOf, testGrid as grid, testSection as section } from "./testing";

/** Eight bars of two seconds: verse 0-3, chorus 4-7. The recording starts at 1 s. */
const steady = grid(Array(8).fill(120));
const VERSE = section("verse", 0, 4);
const CHORUS = section("chorus", 4, 8);
/** The verse without its last bar, so the chorus after it is a real join. */
const SHORT = section("short", 0, 3);
const sections = [VERSE, CHORUS, SHORT];

const songAt = (tl: CutTimeline, t: number) => cutToSong(tl, t)!.songSec;

describe("cut time and song time", () => {
  it("follows reordered sections", () => {
    const tl = buildCutTimeline(cutOf(["chorus", "verse"]), sections, steady);
    expect(tl.duration).toBeCloseTo(16);
    expect(songAt(tl, 0)).toBeCloseTo(9); // chorus starts 8 s into the tab, 9 into the recording
    expect(songAt(tl, 3)).toBeCloseTo(12);
    expect(songAt(tl, 8.5)).toBeCloseTo(1.5);
    expect(songToCut(tl, 9)).toEqual([expect.closeTo(0)]);
    expect(songToCut(tl, 1.5)).toEqual([expect.closeTo(8.5)]);
  });

  it("finds both places a section is used twice", () => {
    const tl = buildCutTimeline(cutOf(["chorus", "short", "chorus"]), sections, steady);
    expect(songToCut(tl, 10)).toEqual([expect.closeTo(1), expect.closeTo(15)]);
    expect(songAt(tl, 1)).toBeCloseTo(10);
    expect(songAt(tl, 15)).toBeCloseTo(10);
    expect(cutToSong(tl, 1)!.piece).toBe(0);
    expect(cutToSong(tl, 15)!.piece).toBe(2);
    expect(tl.bars.map((b) => b.songBar)).toEqual([4, 5, 6, 7, 0, 1, 2, 4, 5, 6, 7]);
  });

  it("has no cut time for what was cut out", () => {
    const tl = buildCutTimeline(cutOf(["chorus"]), sections, steady);
    expect(songToCut(tl, 2)).toEqual([]);
    expect(songToCut(tl, 0.5)).toEqual([]);
  });

  it("follows tempo changes", () => {
    // Two bars of 2 s, two of 4 s, one of 1 s.
    const g = grid([120, 120, 60, 60, 240]);
    const parts = [section("slow", 2, 4), section("fast", 4, 5), section("start", 0, 2)];
    const tl = buildCutTimeline(cutOf(["fast", "slow", "start"]), parts, g);
    expect(tl.bars.map((b) => b.start)).toEqual([0, 1, 5, 9, 11].map((t) => expect.closeTo(t)));
    expect(tl.duration).toBeCloseTo(13);
    expect(songAt(tl, 0.5)).toBeCloseTo(1 + 12.5);
    expect(songAt(tl, 6)).toBeCloseTo(1 + 9);
    expect(songToCut(tl, 1 + 3)).toEqual([expect.closeTo(12)]);
  });

  it("follows a performance that drifts from the written tempo", () => {
    // Written at a steady 2 s a bar; played as 2.2 s, then 1.8 s.
    const bars = [0, 1, 2, 3].map((i) => ({
      barIndex: i, occurence: 0, playbackIndex: i, scoreTimeSec: i * 2, beats: 4, denominator: 4,
    }));
    const map = SyncMap.fromPoints([
      { scoreTime: 0, audioTime: 0.5 },
      { scoreTime: 4, audioTime: 4.9 },
      { scoreTime: 8, audioTime: 8.5 },
    ]);
    const g = buildSongGrid({ bars, endSec: 8, beatSec: [0, 1, 2, 3, 4, 5, 6, 7] }, map, 9, true);
    const tl = buildCutTimeline(cutOf(["b", "a"]), [section("a", 0, 2), section("b", 2, 4)], g);
    expect(tl.bars.map((b) => b.start)).toEqual([0, 1.8, 3.6, 5.8].map((t) => expect.closeTo(t)));
    expect(tl.duration).toBeCloseTo(8);
  });

  it("counts repeated bars as played, so each pass keeps its own recording", () => {
    // Written bars 0,1 repeated: the second pass is played bars 2,3.
    const g = grid(Array(5).fill(120), { played: [0, 1, 0, 1, 2] });
    const second = section("second time", 2, 4);
    const tl = buildCutTimeline(cutOf(["second time"]), [second], g);
    expect(songAt(tl, 0)).toBeCloseTo(5);
    expect(songToCut(tl, 1.5)).toEqual([]); // the first pass isn't in it
    expect(tl.bars.map((b) => g.bars[b.songBar].barIndex)).toEqual([0, 1]);
  });

  it("gives the next part when asked exactly at a join, and the old one just before", () => {
    const tl = buildCutTimeline(cutOf(["chorus", "short", "chorus"]), sections, steady);
    expect(tl.joins.map((j) => j.at)).toEqual([expect.closeTo(8), expect.closeTo(14)]);
    const [first, second] = tl.joins;
    expect(cutToSong(tl, first.at)).toEqual({ piece: 1, songSec: expect.closeTo(1) });
    expect(cutToSong(tl, first.at - 0.001)).toEqual({ piece: 0, songSec: expect.closeTo(16.999) });
    expect(cutToSong(tl, second.at)).toEqual({ piece: 2, songSec: expect.closeTo(9) });
    expect(cutToSong(tl, second.at - 0.001)).toEqual({ piece: 1, songSec: expect.closeTo(6.999) });
    expect(cutBarAt(tl, first.at)).toBe(4);
    expect(cutBarAt(tl, second.at)).toBe(7);
    // There and back lands on the same spot.
    expect(songToCut(tl, songAt(tl, first.at))).toEqual([expect.closeTo(8)]);
  });

  it("stays inside the cut", () => {
    const tl = buildCutTimeline(cutOf(["chorus"]), sections, steady);
    expect(songAt(tl, -5)).toBeCloseTo(9);
    expect(songAt(tl, 99)).toBeCloseTo(17);
    const none = buildCutTimeline(cutOf([]), sections, steady);
    expect(cutToSong(none, 0)).toBeNull();
    expect(songToCut(none, 1)).toEqual([]);
    expect(cutBarAt(none, 0)).toBe(-1);
  });
});

describe("joins", () => {
  it("has nothing to join where the song goes on by itself", () => {
    const tl = buildCutTimeline(cutOf(["verse", "chorus"]), sections, steady);
    expect(tl.pieces).toHaveLength(1);
    expect(tl.parts).toHaveLength(2);
    expect(tl.joins).toEqual([{ entry: 1, barLine: 8, at: 8, seamless: true }].map((j) => ({
      ...j, barLine: expect.closeTo(8), at: expect.closeTo(8),
    })));
    expect(songAt(tl, 9)).toBeCloseTo(10);
  });

  it("moves the switch without moving the beat", () => {
    const tl = buildCutTimeline(cutOf(["chorus", ["verse", { nudgeMs: 150 }]]), sections, steady);
    expect(tl.joins[0]).toMatchObject({ barLine: expect.closeTo(8), at: expect.closeTo(8.15) });
    expect(tl.duration).toBeCloseTo(16);
    expect(songAt(tl, 8.1)).toBeCloseTo(17.1); // still the chorus's recording
    expect(songAt(tl, 8.2)).toBeCloseTo(1.2); // the verse, 0.2 s in, on the beat
  });

  it("moves the next part's beat, and everything after it, with timing", () => {
    const tl = buildCutTimeline(
      cutOf(["chorus", ["short", { timingMs: -40 }], "chorus"]),
      sections,
      steady,
    );
    expect(tl.bars[4].start).toBeCloseTo(7.96);
    expect(tl.bars[7].start).toBeCloseTo(13.96);
    expect(tl.duration).toBeCloseTo(21.96);
  });

  it("can't take over from before the recording starts", () => {
    const g = grid(Array(8).fill(120), { offset: 0.05 });
    const tl = buildCutTimeline(cutOf(["chorus", ["verse", { nudgeMs: -500 }]]), sections, g);
    expect(tl.joins[0].at).toBeCloseTo(7.95);
    expect(songAt(tl, tl.joins[0].at)).toBeCloseTo(0);
    expect(tl.pieces[1].fadeIn).toBeCloseTo(0); // nothing is recorded before it to fade in
  });

  it("keeps switches in order when a short part is nudged a long way", () => {
    const g = grid(Array(8).fill(240)); // one-second bars
    const one = [section("a", 0, 1), section("b", 5, 6), section("c", 2, 3)];
    const tl = buildCutTimeline(
      cutOf(["a", ["b", { nudgeMs: 1000 }], ["c", { nudgeMs: -1000 }]]),
      one,
      g,
    );
    const starts = tl.pieces.map((p) => p.start);
    expect(starts).toEqual([...starts].sort((x, y) => x - y));
    tl.pieces.forEach((p) => expect(p.end - p.start).toBeGreaterThanOrEqual(0.1 - 1e-9));
    expect(tl.bars.map((b) => b.start)).toEqual([0, 1, 2].map((t) => expect.closeTo(t)));
  });

  it("shows two bars each side of a join", () => {
    const tl = buildCutTimeline(cutOf(["chorus", "verse"]), sections, steady);
    expect(joinWindow(tl, 1, 2, 2)).toEqual({ from: expect.closeTo(4), to: expect.closeTo(12) });
  });
});

describe("start and end", () => {
  it("can start a cut a little before its first bar line", () => {
    const tl = buildCutTimeline(cutOf([["chorus", { nudgeMs: -250 }]]), sections, steady);
    expect(tl.bars[0].start).toBeCloseTo(0.25);
    expect(songAt(tl, 0)).toBeCloseTo(8.75);
    expect(tl.duration).toBeCloseTo(8.25);
  });

  it("leaves room for what rings on, or for the rest of the recording", () => {
    const at = (type: CutEnding["type"], ids: string[]) =>
      buildCutTimeline(cutOf(ids, { type, fadeSec: 4 }), sections, steady).duration;
    expect(at("cut", ["chorus"])).toBeCloseTo(8);
    expect(at("fade", ["chorus"])).toBeCloseTo(8);
    expect(at("ring", ["chorus"])).toBeCloseTo(8 + RING_SEC);
    expect(at("song", ["chorus"])).toBeCloseTo(8 + 3);
    expect(at("song", ["verse"])).toBeCloseTo(8); // the song doesn't end after the verse
  });

  it("leaves out a part whose section was deleted or isn't in the recording", () => {
    const tl = buildCutTimeline(cutOf(["gone", "verse"]), sections, steady);
    expect(tl.parts).toHaveLength(1);
    expect(tl.skipped).toHaveLength(1);
    // A recording that stops after bar 6.
    const short = { ...steady, bars: steady.bars.map((b, i) => ({ ...b, recorded: i < 6 })) };
    const kept = buildCutTimeline(cutOf(["chorus"]), sections, short);
    expect(kept.bars.map((b) => b.songBar)).toEqual([4, 5]);
  });
});

describe("cutSyncPoints", () => {
  const toMap = (points: SyncPoint[]) => SyncMap.fromPoints(points);

  it("puts the cursor on each bar line of the cut, whatever the order", () => {
    const g = grid([120, 120, 60, 60, 240]);
    const parts = [section("slow", 2, 4), section("fast", 4, 5), section("start", 0, 2)];
    const tl = buildCutTimeline(cutOf(["fast", ["slow", { timingMs: 30 }], "start"]), parts, g);
    const tabStarts = [0, 1, 5, 9, 11];
    const map = toMap(cutSyncPoints(tl, g, tabStarts, 13));
    tl.bars.forEach((b, i) => expect(map.scoreTimeToAudioTime(tabStarts[i])).toBeCloseTo(b.start));
    expect(map.scoreTimeToAudioTime(13)).toBeCloseTo(tl.musicEnd);
  });

  it("keeps the beats inside a bar where the player put them", () => {
    const bars = [0, 1].map((i) => ({
      barIndex: i, occurence: 0, playbackIndex: i, scoreTimeSec: i * 2, beats: 4, denominator: 4,
    }));
    // Beat 2 of bar 2 is dragged by 60 ms.
    const pts = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((t) => ({
      scoreTime: t,
      audioTime: t + (t === 2.5 ? 0.06 : 0),
    }));
    const g = buildSongGrid(
      { bars, endSec: 4, beatSec: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] },
      SyncMap.fromPoints(pts), 5, true,
    );
    const tl = buildCutTimeline(cutOf(["b", "a"]), [section("a", 0, 1), section("b", 1, 2)], g);
    const map = toMap(cutSyncPoints(tl, g, [0, 2], 4));
    expect(map.scoreTimeToAudioTime(0.5)).toBeCloseTo(0.56);
    expect(map.scoreTimeToAudioTime(2.5)).toBeCloseTo(2.5);
  });

  it("stays in time around bars the recording leaves out in the middle", () => {
    // Bars 4-7 of 12 aren't there: all eight seconds are folded into 4 ms.
    const bars = Array.from({ length: 12 }, (_, i) => ({
      barIndex: i, occurence: 0, playbackIndex: i, scoreTimeSec: i * 2, beats: 4, denominator: 4,
    }));
    const beatSec = Array.from({ length: 48 }, (_, i) => i / 2);
    const map = SyncMap.fromPoints(
      beatSec.map((t) => ({ scoreTime: t, audioTime: t <= 8 ? t : t < 16 ? 8 + (t - 8) / 2000 : t - 7.996 })),
    );
    const g = buildSongGrid({ bars, endSec: 24, beatSec }, map, 16.1, true);
    expect(g.bars.flatMap((b) => (b.recorded ? [] : [b.index]))).toEqual([4, 5, 6, 7]);

    const across = section("across", 2, 10);
    const [before, after, gone] = [section("before", 2, 6), section("after", 6, 10), section("gone", 4, 8)];
    const whole = buildCutTimeline(cutOf(["across"]), [across], g);
    const halves = buildCutTimeline(cutOf(["before", "gone", "after"]), [before, after, gone], g);
    expect(halves.skipped).toHaveLength(1);
    for (const tl of [whole, halves]) {
      expect(tl.musicEnd).toBeCloseTo(8, 1);
      const tabStarts = tl.bars.map((_, i) => i * 2);
      const cursor = toMap(cutSyncPoints(tl, g, tabStarts, tl.bars.length * 2));
      tl.bars.forEach((b, i) =>
        expect(Math.abs(cursor.scoreTimeToAudioTime(tabStarts[i]) - b.start)).toBeLessThan(0.01),
      );
    }
  });
});

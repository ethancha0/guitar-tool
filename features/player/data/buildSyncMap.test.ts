import { describe, expect, it } from "vitest";
import { buildPlaybackSyncMap } from "./buildSyncMap";
import { toAlphaTabBarSyncPoints } from "./syncMap";
import type { StoredSyncMap } from "@/features/library/data/songStore";

describe("buildPlaybackSyncMap", () => {
  const stored: StoredSyncMap = {
    points: [
      { scoreTime: 0, audioTime: 0 },
      { scoreTime: 100, audioTime: 101 },
    ],
    anchors: [{ scoreTime: 50, audioTime: 51 }],
    method: "dtw:mrmsdtw",
    status: "ok",
    createdAt: Date.now(),
  };

  it("applies anchors and sanitizes DTW maps", () => {
    const result = buildPlaybackSyncMap({
      stored,
      offsetMs: 0,
      scoreEndSec: 100,
      audioDurationSec: 105,
    });
    expect(result.syncSource).toBe("dtw");
    expect(result.syncMap).not.toBeNull();
    expect(result.syncMap!.scoreTimeToAudioTime(50)).toBeCloseTo(51, 3);
  });

  /**
   * The bug this guards: fixing the last few notes in the sync debugger left
   * playback untouched. The anchors were applied to the map but the player fed
   * alphaTab a bar-downbeat resampling of it, so any mid-bar correction was
   * dropped on the way in.
   */
  it("carries end-of-song anchors all the way into alphaTab's points", () => {
    const points = [];
    for (let s = 0; s <= 260; s += 1.8) points.push({ scoreTime: s, audioTime: s });
    const bars = [];
    for (let i = 0; i * 1.8 <= 260; i++) {
      bars.push({ barIndex: i, startSec: i * 1.8, occurence: 0 });
    }

    // Three consecutive notes hand-corrected near the end, all inside one bar.
    const anchors = [
      { scoreTime: 257.4, audioTime: 257.9 },
      { scoreTime: 257.8, audioTime: 258.24 },
      { scoreTime: 258.1, audioTime: 258.59 },
    ];

    const built = buildPlaybackSyncMap({
      stored: {
        points,
        anchors,
        method: "dtw:mrmsdtw",
        status: "ok",
        createdAt: Date.now(),
      },
      offsetMs: 0,
      scoreEndSec: 261,
      audioDurationSec: 261.5,
    });

    expect(built.syncSource).toBe("dtw");
    const flat = toAlphaTabBarSyncPoints(built.syncMap!, {
      bars,
      endSec: 261,
    });

    for (const a of anchors) {
      expect(built.syncMap!.scoreTimeToAudioTime(a.scoreTime)).toBeCloseTo(
        a.audioTime,
        6,
      );
      const wanted = Math.round(a.audioTime * 1000);
      expect(flat.some((p) => Math.abs(p.millisecondOffset - wanted) <= 1)).toBe(
        true,
      );
    }
  });

  // The clip that started all this: Monster's score is 203.3 s, its recording
  // 205.5 s, and the stretched fallback was 2.2 s behind by the last note.
  it("plays the fallback at the written tempo, not stretched over the tail", () => {
    const { syncMap, syncSource } = buildPlaybackSyncMap({
      stored: null,
      offsetMs: 300,
      scoreEndSec: 195.43,
      audioDurationSec: 199.87,
    });
    expect(syncSource).toBe("offset");
    expect(syncMap!.scoreTimeToAudioTime(0)).toBeCloseTo(0.3, 6);
    expect(syncMap!.scoreTimeToAudioTime(195.43)).toBeCloseTo(195.73, 6);
  });

  it("still stretches a score that would run past the recording", () => {
    const { syncMap } = buildPlaybackSyncMap({
      stored: null,
      offsetMs: 2000,
      scoreEndSec: 100,
      audioDurationSec: 101,
    });
    expect(syncMap!.scoreTimeToAudioTime(100)).toBeLessThan(101);
    expect(syncMap!.scoreTimeToAudioTime(100)).toBeGreaterThan(100.9);
  });

  describe("a song with no alignment, lined up by hand", () => {
    const handMap = (scoreEndSec: number, ...places: [scoreTime: number, audioTime: number][]) =>
      buildPlaybackSyncMap({
        stored: {
          points: [],
          anchors: places.map(([scoreTime, audioTime]) => ({ scoreTime, audioTime })),
          method: "anchor-only",
          status: "ok",
          createdAt: 1,
        },
        // Whatever was guessed before counts for nothing next to a place set by hand.
        offsetMs: 300,
        scoreEndSec,
        audioDurationSec: 230,
      });
    const byHand = (...places: [number, number][]) => handMap(200, ...places);

    // It used to pull two seconds either side of each place and leave the rest.
    it("runs straight from one place to the next, and on at the same pace", () => {
      const { syncMap, syncSource } = byHand([10, 18], [110, 120], [160, 171]);
      expect(syncSource).toBe("anchors");
      const at = (t: number) => syncMap!.scoreTimeToAudioTime(t);
      expect(at(60)).toBeCloseTo(69, 6);
      expect(at(135)).toBeCloseTo(145.5, 6);
      // 153 s of recording for 150 s of tab, first place to last.
      expect(at(0)).toBeCloseTo(18 - 10.2, 6);
      expect(at(200)).toBeCloseTo(171 + 40.8, 6);
    });

    it("moves the whole song with a single place, but still calls it a guess", () => {
      const { syncMap, syncSource } = byHand([4, 12]);
      expect(syncSource).toBe("offset");
      for (const t of [0, 4, 100, 200]) {
        expect(syncMap!.scoreTimeToAudioTime(t)).toBeCloseTo(t + 8, 6);
      }
    });

    // 30 ms of aim over two seconds is 1.5%: three seconds by the end of the song.
    it("doesn't take the song's pace from two places close together", () => {
      const { syncMap } = byHand([4, 12], [6, 14.03]);
      expect(syncMap!.scoreTimeToAudioTime(200)).toBeCloseTo(208.03, 6);
    });

    // It ran from 0:00 to the first place, which squeezed the missing start into it.
    it("keeps its pace when the recording starts later than the tab", () => {
      const { syncMap } = byHand([20, 8], [120, 108]);
      expect(syncMap!.scoreTimeToAudioTime(16)).toBeCloseTo(4, 6);
      expect(syncMap!.scoreTimeToAudioTime(5)).toBe(0);
      expect(syncMap!.holds(5)).toBe(false);
      expect(syncMap!.holds(16)).toBe(true);
    });

    // They broke the player page until the tab's length was known. The editor marks the
    // place that isn't followed.
    it.each([0, 200])("follows the first of two places that contradict each other", (end) => {
      const { syncMap, syncSource } = handMap(end, [2, 20], [4, 9]);
      expect(syncMap!.scoreTimeToAudioTime(2)).toBeCloseTo(20, 6);
      expect(syncMap!.scoreTimeToAudioTime(4)).toBeCloseTo(22, 6);
      expect(syncSource).toBe("offset");
    });
  });

  it("falls back to offset when points are invalid", () => {
    const bad: StoredSyncMap = {
      ...stored,
      points: [{ scoreTime: 0, audioTime: 10 }],
    };
    const result = buildPlaybackSyncMap({
      stored: bad,
      offsetMs: 200,
      scoreEndSec: 100,
      audioDurationSec: 105,
    });
    expect(result.syncSource).toBe("offset");
  });
});

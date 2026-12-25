import { describe, expect, it } from "vitest";

import { buildPlaybackSyncMap } from "@/features/player/data/buildSyncMap";
import type { Recording } from "@/features/player/data/playAlong/recordings";
import { barsInSong, cutSync, cutTabParts, recordingOnSong, songBars, songPlaces } from "./cutPlayback";
import { buildCutTimeline, cutToSong } from "./cutTimeline";
import { testCut, testGrid, testSection } from "./testing";

// Two-second bars; the recording starts at 1 s. Chorus (bars 5-8), then verse (bars 1-3).
const grid = testGrid(Array(8).fill(120));
const tl = buildCutTimeline(testCut(["chorus", "verse"]), [testSection("verse", 0, 3), testSection("chorus", 4, 8)], grid);

describe("a cut for the player", () => {
  it("names the song's bars", () => {
    expect(cutTabParts(tl)).toEqual([
      { name: "chorus", startBar: 4, endBar: 8 },
      { name: "verse", startBar: 0, endBar: 3 },
    ]);
    expect(songBars(tl, grid)).toEqual([5, 6, 7, 8, 1, 2, 3]);
    expect(barsInSong(songBars(tl, grid), { from: 2, to: 3 })).toEqual({ from: 6, to: 7 });
    expect(barsInSong(songBars(tl, grid), { from: 4, to: 5 })).toEqual({ from: 1, to: 8 });
  });

  it("starts each part where the song has it", () => {
    for (const p of songPlaces(tl)) expect(cutToSong(tl, p.cutSec + 0.01)!.songSec).toBeCloseTo(p.songSec + 0.01);
  });

  it("puts every bar of its tab where the sound has it", () => {
    const tab = { bars: tl.bars.map((_, i) => ({ scoreTimeSec: i * 2 })), endSec: 14 } as Parameters<typeof cutSync>[2];
    const { syncMap, syncSource } = buildPlaybackSyncMap({
      stored: cutSync(tl, grid, tab, tl.duration),
      offsetMs: 0,
      scoreEndSec: 14,
      audioDurationSec: tl.duration,
    });
    expect(syncSource).toBe("dtw");
    tl.bars.forEach((b, i) => expect(syncMap!.scoreTimeToAudioTime(i * 2)).toBeCloseTo(b.start, 2));
  });

  it("keeps a take as one of the song", () => {
    const rec = {
      markers: [{ ctxTime: 100, mediaTime: 6, rate: 1, running: true }],
      endCtx: 104,
      number: 3,
      pass: 2,
      scored: true,
      notes: [{}],
      barRange: { from: 4, to: 5 },
    } as unknown as Recording;
    const kept = recordingOnSong(rec, { name: "Short", places: songPlaces(tl), songBars: songBars(tl, grid) });
    expect(kept).toMatchObject({ jumps: true, scored: false, notes: [], barRange: { from: 1, to: 8 }, name: "Short, take 3, pass 2" });
    expect(kept.markers.map((m) => [m.ctxTime, m.mediaTime])).toEqual([
      [100, expect.closeTo(15)],
      [expect.closeTo(102), expect.closeTo(1)],
    ]);
  });
});

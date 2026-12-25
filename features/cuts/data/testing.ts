/** Songs and sections for the tests of this folder. */

import { SyncMap } from "@/features/player/data/syncMap";
import { newEntry, type CutEnding, type JoinSettings, type SongSection } from "./cutTypes";
import { buildSongGrid, type SongGrid } from "./songGrid";

/** Bars of 4/4, one per tempo given, with the recording starting `offset` s before bar 1. */
export function testGrid(
  tempos: number[],
  opts: { offset?: number; after?: number; played?: number[]; synced?: boolean } = {},
): SongGrid {
  const { offset = 1, after = 3, played, synced = true } = opts;
  let t = 0;
  const beatSec: number[] = [];
  const bars = tempos.map((bpm, i) => {
    const at = t;
    for (let b = 0; b < 4; b++) beatSec.push(t + (b * 60) / bpm);
    t += 240 / bpm;
    return {
      barIndex: played?.[i] ?? i,
      occurence: 0,
      playbackIndex: i,
      scoreTimeSec: at,
      beats: 4,
      denominator: 4,
    };
  });
  const map = SyncMap.fromPoints([
    { scoreTime: 0, audioTime: offset },
    { scoreTime: t, audioTime: t + offset },
  ]);
  return buildSongGrid({ bars, endSec: t, beatSec }, map, t + offset + after, synced);
}

export const testSection = (id: string, startBar: number, endBar: number, name = id): SongSection => ({
  id,
  songId: "s",
  name,
  startBar,
  endBar,
  source: "manual",
});

export const testCut = (
  ids: Array<string | [string, Partial<JoinSettings>]>,
  ending: CutEnding = { type: "cut", fadeSec: 4 },
) => ({
  entries: ids.map((x) => (typeof x === "string" ? newEntry(x) : newEntry(x[0], x[1]))),
  ending,
});

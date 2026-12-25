/**
 * Every bar of the song in the order it is played, with where it is in the tab and in the
 * recording. Built from the sync data the player uses, so a cut lands where the player's
 * cursor says the bar line is. Pure.
 */

import type { ScoreTimeline } from "@/features/player/data/scoreTimeline";
import type { SyncMap } from "@/features/player/data/syncMap";

export interface GridBar {
  /** Position in played order, from 0. What sections and cuts count in. */
  index: number;
  /** The written bar's index in the tab. Repeated bars share one. */
  barIndex: number;
  /** Tab time, seconds. */
  scoreStart: number;
  scoreEnd: number;
  /** Recording time, seconds. */
  audioStart: number;
  audioEnd: number;
  /** Time signature. */
  beats: number;
  denominator: number;
  /** The recording has this bar. One that starts late or stops early lacks some. */
  recorded: boolean;
}

export interface SongGrid {
  bars: GridBar[];
  /** Every beat, in tab time. */
  beatSec: readonly number[];
  audioDuration: number;
  /** False when nothing but a start offset ties the tab to the recording. */
  synced: boolean;
  toAudio: (scoreSec: number) => number;
}

/** A bar shorter than this in the recording is one it doesn't have. */
const MIN_BAR_SEC = 0.05;

export function buildSongGrid(
  timeline: Pick<ScoreTimeline, "bars" | "endSec" | "beatSec">,
  map: SyncMap,
  audioDuration: number,
  synced: boolean,
): SongGrid {
  const inside = (t: number) => Math.max(0, Math.min(audioDuration, t));
  const bars = timeline.bars.map((b, i): GridBar => {
    const scoreStart = b.scoreTimeSec;
    const scoreEnd = timeline.bars[i + 1]?.scoreTimeSec ?? timeline.endSec;
    const audioStart = inside(map.scoreTimeToAudioTime(scoreStart));
    const audioEnd = Math.max(audioStart, inside(map.scoreTimeToAudioTime(scoreEnd)));
    return {
      index: i,
      barIndex: b.barIndex,
      scoreStart,
      scoreEnd,
      audioStart,
      audioEnd,
      beats: b.beats,
      denominator: b.denominator,
      recorded: map.holds(scoreStart) && audioEnd - audioStart > MIN_BAR_SEC,
    };
  });
  return {
    bars,
    beatSec: timeline.beatSec,
    audioDuration,
    synced,
    toAudio: (t) => map.scoreTimeToAudioTime(t),
  };
}

/** How long bars `[startBar, endBar)` last in the recording. */
export function barsDuration(grid: SongGrid, startBar: number, endBar: number): number {
  const first = grid.bars[startBar];
  const last = grid.bars[endBar - 1];
  return first && last ? Math.max(0, last.audioEnd - first.audioStart) : 0;
}

/** The bar playing at a recording time, or the nearest one. -1 without bars. */
export function barAtAudio(grid: SongGrid, audioSec: number): number {
  let lo = 0;
  let hi = grid.bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (grid.bars[mid].audioStart <= audioSec + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return grid.bars.length ? lo : -1;
}

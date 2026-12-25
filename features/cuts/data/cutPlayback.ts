/** What the player needs to play a cut in place of the whole song. Pure. */

import type { StoredSyncMap } from "@/features/library/data/songStore";
import type { ScoreTimeline } from "@/features/player/data/scoreTimeline";
import { cleanRecordingName, type Recording } from "@/features/player/data/playAlong/recordings";
import { markersOnSong, type SongPlace } from "@/features/player/data/playAlong/songPlaces";
import { TAIL_SEC } from "@/features/player/data/playAlong/takeRecorder";
import type { CutTabPart } from "./cutTab";
import { cutSyncPoints, type CutTimeline } from "./cutTimeline";
import type { SongGrid } from "./songGrid";

export interface CutPlayback {
  id: string;
  name: string;
  /** The cut's sound, rendered. */
  audio: Blob;
  /** The same without the bass, once it is ready and when this browser has that recording. */
  noBass: Blob | null;
  /** Where the cut's tab is in `audio`. */
  sync: StoredSyncMap;
  /** Bar lines come from a sync that is only a guess. */
  guessed: boolean;
  places: readonly SongPlace[];
  /** The song's written bar number for each bar of the cut's tab. */
  songBars: readonly number[];
}

/** The cut's parts as the tab builder wants them. */
export function cutTabParts(tl: CutTimeline): CutTabPart[] {
  return tl.parts.map((p, i) => {
    const bars = tl.bars.filter((b) => b.entry === i);
    return { name: p.section.name, startBar: bars[0].songBar, endBar: bars[bars.length - 1].songBar + 1 };
  });
}

/** `tab` is where the cut's own tab has its bars; `audioSec` is how long its sound is. */
export function cutSync(tl: CutTimeline, grid: SongGrid, tab: Pick<ScoreTimeline, "bars" | "endSec">, audioSec: number): StoredSyncMap {
  return {
    points: cutSyncPoints(tl, grid, tab.bars.map((b) => b.scoreTimeSec), tab.endSec),
    method: "cut",
    status: "ok",
    createdAt: 0,
    scoreEndSec: tab.endSec,
    audioDurationSec: audioSec,
  };
}

export const songPlaces = (tl: CutTimeline): SongPlace[] =>
  tl.pieces.map((p) => ({ cutSec: p.start, songSec: p.songStart }));

export const songBars = (tl: CutTimeline, grid: SongGrid): number[] =>
  tl.bars.map((b) => grid.bars[b.songBar].barIndex + 1);

/** The song's bars behind a range of the cut's. Parts can be in any order, so not just the two ends. */
export function barsInSong(bars: readonly number[], range: { from: number; to: number }): { from: number; to: number } {
  const played = bars.slice(range.from - 1, range.to);
  return played.length ? { from: Math.min(...played), to: Math.max(...played) } : range;
}

/** A take played over the cut, as a take of the song (see `songPlaces.ts`). */
export function recordingOnSong(rec: Recording, cut: Pick<CutPlayback, "name" | "places" | "songBars">): Recording {
  const barRange = rec.barRange && barsInSong(cut.songBars, rec.barRange);
  const pass = rec.pass > 1 ? `, pass ${rec.pass}` : "";
  return {
    ...rec,
    markers: markersOnSong(rec.markers, cut.places, rec.endCtx + TAIL_SEC),
    jumps: true,
    // Their times and bars are the cut's.
    notes: [],
    scored: false,
    barRange,
    bars: barRange ?? { from: 1, to: 1 },
    name: cleanRecordingName(`${cut.name.slice(0, 36)}, take ${rec.number}${pass}`),
  };
}

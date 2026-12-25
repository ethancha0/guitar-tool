"use client";

/**
 * Where a take's bars and notes fall, in seconds of the take: for the lines on the
 * timeline and for "Line up for me". Worked out from the song's tab each time, so
 * takes from before the editor have them too.
 */

import { fetchSyncMapFromAccount } from "@/features/library/data/supabaseSongStore";
import { getAudioSync } from "@/features/library/data/songStore";
import type { Song } from "@/features/library/types/song";
import { base64ToBytes } from "@/features/library/data/tabFile";
import { buildPlaybackSyncMap } from "@/features/player/data/buildSyncMap";
import type { Recording } from "@/features/player/data/playAlong/recordings";
import { extractScoreTimeline } from "@/features/player/data/scoreTimeline";
import type { SyncMap } from "@/features/player/data/syncMap";
import { extractTrackTab } from "@/features/player/data/trackSynth";
import { songPieces, type SongPiece } from "./songOnTake";

export interface Guide {
  bars: Array<{ sec: number; bar: number }>;
  beats: number[];
  /** Written notes, in order. Empty when the tab isn't lined up with the recording. */
  notes: number[];
}

/** Every moment of the take at which the song passed `media`: a repeat comes once a pass. */
export function takeTimesOf(pieces: readonly SongPiece[], media: number): number[] {
  return pieces.flatMap((p) => {
    const sec = p.from + (media - p.media) / p.rate;
    return sec >= p.from && sec < p.to ? [sec] : [];
  });
}

/** Every moment of the take at which this place in the tab came by: none where the recording leaves it out. */
export function takeTimesOfTab(pieces: readonly SongPiece[], map: SyncMap, scoreSec: number): number[] {
  return map.holds(scoreSec) ? takeTimesOf(pieces, map.scoreTimeToAudioTime(scoreSec)) : [];
}

export async function loadGuide(
  song: Pick<Song, "id" | "tabData"> | undefined,
  take: Recording,
  track: number,
  lengthSec: number,
): Promise<Guide | null> {
  const pieces = songPieces(take, lengthSec);
  if (!pieces.length || !song?.tabData) return null;
  const local = getAudioSync(song.id);
  const stored = local?.syncMap ?? (await fetchSyncMapFromAccount(song.id, local?.tab).catch(() => null));
  const bytes = base64ToBytes(song.tabData);
  const timeline = await extractScoreTimeline(bytes);
  const { syncMap, syncSource } = buildPlaybackSyncMap({
    stored: stored ?? null,
    offsetMs: local?.offsetMs ?? 0,
    scoreEndSec: stored?.scoreEndSec ?? timeline.endSec,
    audioDurationSec: stored?.audioDurationSec ?? 0,
  });
  if (!syncMap) return null;
  const at = (scoreSec: number) => takeTimesOfTab(pieces, syncMap, scoreSec);
  const inOrder = (x: number[]) => x.sort((a, b) => a - b);
  // A guess at where the song starts is no place to line a bass up with.
  const sure = syncSource === "dtw";
  const notes = sure ? (await extractTrackTab(bytes, track)).notes.flatMap((n) => at(n.scoreTime)) : [];
  return {
    bars: timeline.bars
      .flatMap((b) => at(b.scoreTimeSec).map((sec) => ({ sec, bar: b.barIndex + 1 })))
      .sort((a, b) => a.sec - b.sec),
    beats: inOrder(timeline.beatSec.flatMap(at)),
    notes: inOrder(notes),
  };
}

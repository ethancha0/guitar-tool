/**
 * Takes and sessions played over a cut of a song (docs/song-cuts.md) are kept in the whole
 * song's time. So they play, open in the editor and save like any other, and nothing
 * happens to them when the cut is changed or deleted. Pure.
 */

import type { TakeMarker } from "./takeRecorder";

/** From `cutSec` of the cut on, the song is heard from `songSec`. Oldest first. */
export interface SongPlace {
  cutSec: number;
  songSec: number;
}

/** On a join is already the next place, also when it was measured a hair early. */
const EPS = 1e-3;

/** Markers of where the cut was, as markers of where the song was: one more at every join passed. */
export function markersOnSong(
  markers: readonly TakeMarker[],
  places: readonly SongPlace[],
  /** Context time after which nothing was heard. */
  endCtx = Infinity,
): TakeMarker[] {
  if (!places.length) return [...markers];
  return markers.flatMap((m, i) => {
    let at = 0;
    while (at + 1 < places.length && places[at + 1].cutSec <= m.mediaTime + EPS) at += 1;
    const out = [{ ...m, mediaTime: places[at].songSec + (m.mediaTime - places[at].cutSec) }];
    if (!m.running || m.rate <= 0) return out;
    const until = Math.min(endCtx, markers[i + 1]?.ctxTime ?? Infinity);
    for (at += 1; at < places.length; at++) {
      const ctxTime = m.ctxTime + (places[at].cutSec - m.mediaTime) / m.rate;
      if (ctxTime >= until) break;
      out.push({ ...m, ctxTime, mediaTime: places[at].songSec });
    }
    return out;
  });
}

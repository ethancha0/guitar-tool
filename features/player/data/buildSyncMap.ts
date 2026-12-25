"use client";

import {
  isSolvedMap,
  type StoredSyncMap,
  type SyncAnchor,
} from "@/features/library/data/songStore";
import { SyncMap, type SyncMapDiagnostics, type SyncPoint } from "./syncMap";

/**
 * What playback follows: the aligner's map, places lined up by hand, or only a start
 * offset at the written tempo.
 */
export type SyncSource = "dtw" | "anchors" | "offset" | "none";

export interface BuildSyncMapOptions {
  stored: StoredSyncMap | null;
  offsetMs: number;
  scoreEndSec: number;
  audioDurationSec: number;
}

export interface BuildSyncMapResult {
  syncMap: SyncMap | null;
  syncSource: SyncSource;
  syncWarning?: string;
  repairs: string[];
  anchors: SyncAnchor[];
}

/**
 * Single entry point for turning persisted sync settings into the playback map.
 * Applies anchors, sanitizes DTW tails, and extends to the score end — the same
 * pipeline in the player and on the sync-debug page.
 */
export function buildPlaybackSyncMap(
  opts: BuildSyncMapOptions,
): BuildSyncMapResult {
  const { stored, offsetMs, scoreEndSec, audioDurationSec } = opts;
  const anchors = stored?.anchors ?? [];
  let warning: string | undefined;
  const repairs: string[] = [];

  if (stored && isSolvedMap(stored)) {
    try {
      const diagnostics: SyncMapDiagnostics = {
        method: stored.method,
        ...(stored.diagnostics ?? {}),
      };
      let map = SyncMap.fromPoints(stored.points, diagnostics);
      if (anchors.length) {
        map = map.withAnchors(anchors);
      }
      const sanitized = map.sanitize({
        scoreEndSec: scoreEndSec || undefined,
        audioDurationSec: audioDurationSec || undefined,
      });
      repairs.push(...sanitized.repairs);
      const syncWarning = repairs.length
        ? `Sync map repaired: ${repairs.join("; ")}.`
        : undefined;
      return {
        syncMap: sanitized.map,
        syncSource: "dtw",
        syncWarning,
        repairs,
        anchors,
      };
    } catch (err) {
      warning = `Stored sync map was rejected (${(err as Error).message}); using the linear offset fallback.`;
    }
  }

  if (anchors.length) {
    const places = inOrder(anchors);
    const sanitized = mapThroughAnchors(places, scoreEndSec).sanitize({
      scoreEndSec: scoreEndSec || undefined,
      audioDurationSec: audioDurationSec || undefined,
    });
    return {
      syncMap: sanitized.map,
      // One place says where the song starts, but not how fast the recording goes.
      syncSource: places.length > 1 ? "anchors" : "offset",
      syncWarning: warning,
      repairs: sanitized.repairs,
      anchors,
    };
  }

  if (scoreEndSec > 0 || audioDurationSec > 0) {
    return {
      syncMap: fallbackMap(offsetMs / 1000, scoreEndSec, audioDurationSec),
      syncSource: "offset",
      syncWarning: warning,
      repairs,
      anchors,
    };
  }

  return { syncMap: null, syncSource: "none", syncWarning: warning, repairs, anchors };
}

/**
 * The places in the order of the tab, without any that lies further back in the recording
 * than the one before it. The editor says which those are.
 */
function inOrder(anchors: readonly SyncAnchor[]): SyncAnchor[] {
  const places: SyncAnchor[] = [];
  for (const a of [...anchors].sort((x, y) => x.scoreTime - y.scoreTime)) {
    const before = places[places.length - 1];
    if (!before || a.audioTime > before.audioTime) places.push(a);
  }
  return places;
}

/** Two places closer together than this say too little about how fast the recording goes. */
const MIN_RATE_SPAN_SEC = 20;

/**
 * The map for a song the aligner has none for, from the places lined up by hand:
 * straight from each one to the next. Before the first and after the last it goes at
 * the pace between those two, or at the written tempo when they don't tell.
 *
 * Bending the fallback map towards each place, as is done with a solved map, only
 * moves two seconds either side of it. The rest of the song stayed where it was.
 */
function mapThroughAnchors(
  places: readonly SyncAnchor[],
  scoreEndSec: number,
): SyncMap {
  const placed: SyncPoint[] = places.map(({ scoreTime, audioTime }) => ({
    scoreTime,
    audioTime,
    confidence: 1,
    source: "anchor",
  }));
  const first = placed[0];
  const last = placed[placed.length - 1];
  const span = last.scoreTime - first.scoreTime;
  const pace = (last.audioTime - first.audioTime) / span;
  const rate = span >= MIN_RATE_SPAN_SEC && pace > 0.5 && pace < 2 ? pace : 1;

  const points = [...placed];
  if (first.scoreTime > 0.001) {
    const start = first.audioTime - first.scoreTime * rate;
    if (start >= 0) points.unshift({ scoreTime: 0, audioTime: start });
    // The recording leaves out the start of the tab.
    else if (first.audioTime > 0.001) {
      points.unshift({ scoreTime: first.scoreTime - first.audioTime / rate, audioTime: 0 });
    }
  }
  const end = Math.max(scoreEndSec, last.scoreTime + 1);
  points.push({
    scoreTime: end,
    audioTime: last.audioTime + (end - last.scoreTime) * rate,
  });
  return SyncMap.fromPoints(points, { method: "anchor-only" });
}

/**
 * The map to play on when there is no alignment: the score at its written
 * tempo, starting `offsetSec` into the recording.
 *
 * It used to stretch the score over the whole recording, so that the last note
 * landed on the recording's last sample. But recordings run on past the last
 * note (an outro, a fade, silence), and stretching spreads that tail across the
 * song: 4.5 s of extra recording put the cursor 4.4 s behind by the end. The
 * written tempo is right far more often than the recording's length is.
 *
 * Stretching remains for a score that would otherwise run past the end of the
 * recording, which a map must not do.
 */
function fallbackMap(
  offsetSec: number,
  scoreEndSec: number,
  audioDurationSec: number,
): SyncMap {
  const scoreSpan = scoreEndSec || Math.max(audioDurationSec - offsetSec, 1);
  const fits =
    !(audioDurationSec > 0) ||
    offsetSec + scoreSpan < audioDurationSec - FALLBACK_TAIL_MARGIN_SEC;
  return fits
    ? SyncMap.fromConstantOffset(offsetSec, scoreSpan)
    : SyncMap.fromOffset(offsetSec, scoreSpan, audioDurationSec);
}

/** Keeps the fallback's last point clear of the recording's final sample. */
const FALLBACK_TAIL_MARGIN_SEC = 0.05;

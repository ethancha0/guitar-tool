"use client";

/**
 * Background DTW alignment jobs.
 *
 * A newly imported song has no score↔audio mapping, so the player falls back to
 * a straight line until someone opens the dev diagnostics panel and asks for
 * DTW. Instead, an import enqueues the alignment here: the run happens off the
 * import path (it takes tens of seconds to minutes), and the result is written
 * with `patchAudioSync`, whose change event an already-open player picks up —
 * so the cursor snaps into place mid-session without a reload.
 *
 * Runs are serialized: `/api/align` spawns fluidsynth + Python per request, and
 * two of those competing for the dev machine is slower than doing them in turn.
 */

import { useSyncExternalStore } from "react";
import {
  getAudioSync,
  isPlayableMap,
  isSolvedMap,
  patchAudioSync,
  syncMapStamp,
  type AlignFailure,
  type StoredSyncMap,
  type SyncAnchor,
} from "@/features/library/data/songStore";
import { DtwSyncGenerator } from "./syncGenerator";
import { alignCapability } from "./alignCapability";
import { getBackingAudio } from "./audioStore";
import { ALIGNER_VERSION } from "./alignerVersion";
import {
  fetchAlignmentFromAccount,
  fetchSyncMapFromAccount,
} from "@/features/library/data/supabaseSongStore";
import { applyRemoteSyncMap } from "@/features/library/data/songStore";

/**
 * How long to watch the account row for a map CI is solving, and how often: as
 * long as the job may run (`timeout-minutes` in align-song.yml). Most take a few
 * minutes, but installing alone once took nine.
 */
const DISPATCH_POLL_MS = 10_000;
const DISPATCH_TIMEOUT_MS = 20 * 60_000;

export interface AlignmentJob {
  songId: string;
  state: "queued" | "running" | "done" | "failed";
  message?: string;
}

export interface AlignmentRequest {
  songId: string;
  /** Raw Guitar Pro file bytes. */
  gpBytes: Uint8Array;
  audioBlob: Blob;
  /**
   * Score length in seconds. Unknown at import time (only alphaTab knows it);
   * the aligner then falls back to the bar timeline it derives from the GP file.
   */
  scoreDurationSec?: number;
  audioDurationSec?: number;
  /** Manual corrections to solve between, if the song already has any. */
  anchors?: SyncAnchor[];
  /** Align even when the song already has a stored map. */
  force?: boolean;
  /** Align even while a run is under way, as that one is for the song's old tab. */
  restart?: boolean;
}

const jobs = new Map<string, AlignmentJob>();
const listeners = new Set<() => void>();

function setJob(songId: string, job: Omit<AlignmentJob, "songId">): AlignmentJob {
  const next = { songId, ...job };
  jobs.set(songId, next);
  listeners.forEach((l) => l());
  return next;
}

function hasUsableMap(songId: string): boolean {
  return isPlayableMap(getAudioSync(songId)?.syncMap);
}

/**
 * A run that never started (signed out, not an account song, the server's GitHub
 * token expired) or was cut off (the connection dropped) says nothing about the
 * song. Record why, but not `failed`, which is never retried on open, so the
 * song aligns once the cause is gone.
 */
function noAnswer(
  songId: string,
  message: string,
  reason?: AlignFailure,
): AlignmentJob {
  patchAudioSync(songId, {
    dtwStatus: hasUsableMap(songId) ? "ready" : undefined,
    dtwMessage: message,
    dtwReason: reason,
    dtwQueuedAt: undefined,
    realignedFor: undefined,
  });
  return setJob(songId, { state: "failed", message });
}

/** The aligner ran and could not produce a map. */
function failed(
  songId: string,
  message: string,
  reason?: AlignFailure,
): AlignmentJob {
  const usable = hasUsableMap(songId);
  patchAudioSync(songId, {
    dtwStatus: usable ? "ready" : "failed",
    dtwMessage: message,
    dtwReason: reason,
    dtwQueuedAt: undefined,
    // A song that plays while it's lined up again loses nothing by another try. One
    // that doesn't would be held up on every open, so that waits for "Try again".
    realignedFor: usable && reason === "interrupted" ? undefined : ALIGNER_VERSION,
  });
  return setJob(songId, { state: "failed", message });
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Schedules DTW alignment for a song. Resolves once that song's run has
 * finished — or immediately with `null` when there is nothing to do (already
 * aligned, already queued, or alignment unavailable in this build).
 */
export function queueAlignment(
  req: AlignmentRequest,
): Promise<AlignmentJob | null> {
  // Whether alignment is possible is the server's answer, not a build flag;
  // `align` asks and reports the reason if it is not. See `alignCapability`.
  if (typeof window === "undefined") return Promise.resolve(null);

  const active = jobs.get(req.songId);
  if (!req.restart && (active?.state === "queued" || active?.state === "running")) {
    return Promise.resolve(null);
  }
  if (!req.force && hasUsableMap(req.songId)) return Promise.resolve(null);

  // Hold the player only when there is nothing usable to fall back on. That is
  // the real question, and it is not the same as `force`: a fresh import has no
  // mapping and must wait for one, while a manual re-align of an already-synced
  // song should keep playing on the map it has until the better one arrives.
  if (!hasUsableMap(req.songId)) {
    patchAudioSync(req.songId, { dtwStatus: "pending" });
  }
  setJob(req.songId, { state: "queued", message: "Alignment queued…" });
  const run = chain.then(() => align(req));
  // Keep the chain alive: one failed run must not cancel everything behind it.
  chain = run.catch(() => undefined);
  return run;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Alignment by GitHub Action: ask the server to fire the run, then watch the
 * song's account row for the map the workflow writes.
 *
 * Nothing is uploaded — the workflow pulls the files from storage itself — so
 * the recording never has to fit through a serverless request body.
 */
async function alignByDispatch(req: AlignmentRequest): Promise<AlignmentJob> {
  const res = await fetch("/api/align/dispatch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ songId: req.songId }),
  }).catch((err: Error) => err);

  if (res instanceof Error) {
    return noAnswer(
      req.songId,
      `Could not queue alignment: ${res.message}`,
      "interrupted",
    );
  }
  const body = (await res.json().catch(() => ({}))) as {
    message?: string;
    dispatchedAt?: number;
  };
  if (!res.ok) {
    return noAnswer(
      req.songId,
      body.message ?? `Could not queue alignment (${res.status}).`,
    );
  }

  // Handed off. `queued` blocks the player exactly as `pending` does — an
  // unaligned song is not worth practising against — but says the wait is on
  // CI, which the overlay reports so a multi-minute run does not read as a
  // stall. A song that already has a usable map keeps playing on it.
  const since = body.dispatchedAt ?? Date.now();
  patchAudioSync(req.songId, {
    ...(hasUsableMap(req.songId) ? {} : { dtwStatus: "queued" as const }),
    dtwQueuedAt: since,
    dtwMessage: undefined,
    dtwReason: undefined,
    // The answer comes to the account row even if nobody is watching for it.
    realignedFor: ALIGNER_VERSION,
  });
  setJob(req.songId, {
    state: "running",
    message: "Aligning on CI… the map will appear when the run finishes.",
  });

  return pollForDispatchedMap(req.songId, since);
}

/**
 * Watches the song's account row for the outcome of a CI run requested at
 * `since`: a map solved after it, or a failure the run reported after it.
 *
 * Both have to be newer than the request. A song being re-aligned already has
 * a map on its row, and taking that for the answer would end the wait at once
 * with nothing changed.
 *
 * Split out because it has to be resumable: the player blocks on a `queued`
 * song, and a reload loses the in-memory job while the run carries on. Without
 * a way to pick the watch back up, that reload would leave the song blocked
 * with nobody looking for its map.
 */
async function pollForDispatchedMap(
  songId: string,
  since: number,
): Promise<AlignmentJob> {
  const deadline = Date.now() + DISPATCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(DISPATCH_POLL_MS);
    const { map, lastRun } = await fetchAlignmentFromAccount(songId).catch(
      () => ({ map: null, lastRun: null }),
    );
    if (map && isSolvedMap(map) && map.createdAt > since) {
      applyRemoteSyncMap(songId, map);
      return setJob(songId, {
        state: "done",
        message: `Aligned on CI: ${map.points.length} points via ${map.method}.`,
      });
    }
    if (lastRun && lastRun.at > since) {
      return failed(songId, lastRun.message, lastRun.reason);
    }
  }

  // By now the run was stopped too, or never got a machine. The next open checks the
  // account for a late map first, and asks again if there is none.
  return noAnswer(
    songId,
    "Lining this song up took too long. It tries again when you next open it.",
    "interrupted",
  );
}

/**
 * Re-attaches to a run that was already dispatched — after a reload, or when
 * the song is opened in another tab. Does not dispatch anything: the run is
 * already out there, and starting a second one would supersede it.
 */
export function resumeDispatchedAlignment(
  songId: string,
): Promise<AlignmentJob | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const active = jobs.get(songId);
  if (active?.state === "queued" || active?.state === "running") {
    return Promise.resolve(null);
  }
  setJob(songId, {
    state: "running",
    message: "Waiting for the alignment run to finish…",
  });
  // Deliberately off `chain`: this is waiting, not working, and must not hold
  // up a local alignment queued behind it.
  return pollForDispatchedMap(songId, getAudioSync(songId)?.dtwQueuedAt ?? 0);
}

async function align(req: AlignmentRequest): Promise<AlignmentJob> {
  const capability = await alignCapability();
  if (capability.mode === "unavailable") {
    return noAnswer(
      req.songId,
      capability.message ?? "Alignment is not available here.",
    );
  }
  if (capability.mode === "dispatch") return alignByDispatch(req);

  setJob(req.songId, {
    state: "running",
    message: "Matching the tab to the recording. This can take a minute.",
  });

  const existing = getAudioSync(req.songId)?.syncMap;
  const anchors = req.anchors ?? existing?.anchors ?? [];

  try {
    const result = await new DtwSyncGenerator().generate({
      songId: req.songId,
      gpBytes: req.gpBytes,
      audioBlob: req.audioBlob,
      scoreDurationSec: req.scoreDurationSec ?? 0,
      audioDurationSec: req.audioDurationSec ?? 0,
      anchors,
    });

    if (result.status === "failed" || result.points.length < 2) {
      const message = result.message ?? "DTW alignment failed.";
      return result.reason === "interrupted"
        ? noAnswer(req.songId, message, result.reason)
        : failed(req.songId, message, result.reason);
    }

    // Manual corrections survive a re-run, those made while it ran too.
    const now = getAudioSync(req.songId)?.syncMap;
    const stored: StoredSyncMap = {
      points: result.points,
      anchors: now ? now.anchors : anchors,
      method: result.method,
      status: result.status === "low-confidence" ? "low-confidence" : "ok",
      scoreEndSec: result.scoreDurationSec ?? req.scoreDurationSec ?? undefined,
      audioDurationSec: result.audioDurationSec ?? req.audioDurationSec ?? undefined,
      diagnostics: result.diagnostics as Record<string, unknown> | undefined,
      alignerVersion: result.alignerVersion,
      createdAt: Date.now(),
    };
    // The map replaces the linear offset entirely, so clear the manual nudge.
    patchAudioSync(req.songId, {
      syncMap: stored,
      offsetMs: 0,
      dtwStatus: "ready",
      dtwMessage: undefined,
      dtwReason: undefined,
      realignedFor: ALIGNER_VERSION,
    });

    return setJob(req.songId, {
      state: "done",
      message:
        result.status === "low-confidence"
          ? `Aligned with low confidence — review suspicious sections. ${result.message ?? ""}`
          : `Aligned: ${result.points.length} points via ${result.method}.`,
    });
  } catch (err) {
    return failed(req.songId, `DTW alignment error: ${(err as Error).message}`);
  }
}

/**
 * Make sure an opened song ends up with the best mapping there is.
 *
 * - **No map here:** take the account's, and failing that run the alignment
 *   that never happened. Import queues DTW in the tab that did the importing,
 *   so a reload or a closed tab mid-run leaves the song `pending` behind the
 *   player's overlay, and a second device never had the map at all.
 * - **A map here:** take the account's when it is newer, so a re-alignment or
 *   an anchor edited on one device reaches the others.
 * - **A map from an older aligner:** re-align once, playing the old map until
 *   the new one lands, so existing songs pick up improvements.
 *
 * This deliberately takes no cancel signal. It used to live in a player effect
 * that cancelled it whenever a dependency changed, and the recording's duration
 * always arrives during the account lookup, so it never got past that lookup
 * for anyone signed in. Everything it does is keyed by song id and written to
 * the store, so finishing after the player has moved on is harmless.
 */
export async function recoverAlignment(
  songId: string,
  gpBytes: () => Uint8Array,
): Promise<void> {
  if (typeof window === "undefined") return;
  const active = jobs.get(songId)?.state;
  if (active === "queued" || active === "running") return;

  const remote = await fetchSyncMapFromAccount(songId).catch(() => null);
  // Read after the lookup: another run may have finished during it.
  const local = getAudioSync(songId)?.syncMap;
  if (
    remote &&
    (!local || !isPlayableMap(local) || syncMapStamp(remote) > syncMapStamp(local))
  ) {
    applyRemoteSyncMap(songId, remote);
  }

  const settings = getAudioSync(songId);
  const map = settings?.syncMap;
  if (map && isPlayableMap(map)) {
    const stale =
      map.method.startsWith("dtw") &&
      (map.alignerVersion ?? 1) < ALIGNER_VERSION &&
      (settings?.realignedFor ?? 0) < ALIGNER_VERSION;
    if (!stale) return;
    const audioBlob = await getBackingAudio(songId);
    if (!audioBlob) return;
    await queueAlignment({
      songId,
      gpBytes: gpBytes(),
      audioBlob,
      anchors: map.anchors,
      force: true,
    });
    return;
  }

  // A run is already out there; re-dispatching would supersede it and, for
  // someone who keeps reopening the song, it would never finish. Watch it
  // instead: the player is blocked on this song until the map lands.
  if (settings?.dtwStatus === "queued") {
    await resumeDispatchedAlignment(songId);
    return;
  }
  // A genuine failure is not retried on every open; it costs a minute of CPU
  // each time, and the status shows a Try again button. A `failed` with no
  // reason predates reasons being kept, when a run that never started (an
  // expired token) was recorded the same way, so it gets one more go.
  if (settings?.dtwStatus === "failed" && settings.dtwMessage) return;

  const audioBlob = await getBackingAudio(songId);
  if (!audioBlob) return;
  await queueAlignment({ songId, gpBytes: gpBytes(), audioBlob, force: true });
}

// --- React binding -------------------------------------------------------------

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** The latest alignment job for a song this page load, if any. */
export function getAlignmentJob(songId: string): AlignmentJob | undefined {
  return jobs.get(songId);
}

/** The latest alignment job for a song, if one has been scheduled this session. */
export function useAlignmentJob(songId: string): AlignmentJob | undefined {
  return useSyncExternalStore(
    subscribe,
    () => jobs.get(songId),
    () => undefined,
  );
}

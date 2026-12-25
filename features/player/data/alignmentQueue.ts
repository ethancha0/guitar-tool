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
 * Runs on this machine take turns: `/api/align` spawns fluidsynth + Python per
 * request, and two of those competing for it is slower than one after the other.
 */

import { useSyncExternalStore } from "react";
import {
  applyRemoteSyncMap,
  getAudioSync,
  hasUnsavedPlaces,
  isPlayableMap,
  isSolvedMap,
  mergePlaces,
  patchAudioSync,
  pushSyncMap,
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
  type AccountAlignment,
  type AlignmentRunRecord,
} from "@/features/library/data/supabaseSongStore";

/**
 * How long to watch the account row for a map CI is solving, and how often: as
 * long as the job may run (`timeout-minutes` in align-song.yml). Most take a few
 * minutes, but installing alone once took nine.
 */
const DISPATCH_POLL_MS = 10_000;
const DISPATCH_TIMEOUT_MS = 20 * 60_000;
/** How long the player waits for it. After that the song plays without a map meanwhile. */
const HOLD_MS = 10 * 60_000;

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
  /**
   * Align even while a run is under way, as that one is for the song's old tab. What
   * comes of it no longer counts.
   */
  restart?: boolean;
}

/** Tells a run whether its outcome is still wanted. */
type Wanted = () => boolean;

/** Each song's latest run. */
const latest = new Map<string, Wanted>();

function newRun(songId: string): Wanted {
  const wanted = () => latest.get(songId) === wanted;
  latest.set(songId, wanted);
  return wanted;
}

const jobs = new Map<string, AlignmentJob>();
const listeners = new Set<() => void>();

function setJob(songId: string, job: Omit<AlignmentJob, "songId">): AlignmentJob {
  const next = { songId, ...job };
  jobs.set(songId, next);
  listeners.forEach((l) => l());
  return next;
}

function isBusy(songId: string): boolean {
  const state = jobs.get(songId)?.state;
  return state === "queued" || state === "running";
}

function hasUsableMap(songId: string): boolean {
  return isPlayableMap(getAudioSync(songId)?.syncMap);
}

/**
 * A run that never started (signed out, not an account song, the server's GitHub token
 * expired) says nothing about the song. Record why, but not as a failure, so the song is
 * lined up once the cause is gone.
 */
function noAnswer(
  songId: string,
  message: string,
  reason?: AlignFailure,
): AlignmentJob {
  const failedBefore = getAudioSync(songId)?.dtwStatus === "failed";
  patchAudioSync(songId, {
    dtwStatus: hasUsableMap(songId) ? "ready" : failedBefore ? "failed" : undefined,
    dtwMessage: message,
    dtwReason: reason,
    dtwQueuedAt: undefined,
    realignedFor: undefined,
  });
  return setJob(songId, { state: "failed", message });
}

/** A run ended without a map: the aligner found none, or it was cut off. */
function failed(
  songId: string,
  message: string,
  reason?: AlignFailure,
): AlignmentJob {
  patchAudioSync(songId, {
    dtwStatus: hasUsableMap(songId) ? "ready" : "failed",
    dtwMessage: message,
    dtwReason: reason,
    dtwQueuedAt: undefined,
    // Being cut off says nothing about the song, so that is tried again on the next open.
    realignedFor: reason === "interrupted" ? undefined : ALIGNER_VERSION,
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
  if (isBusy(req.songId) && !req.restart) return Promise.resolve(null);
  if (!req.force && hasUsableMap(req.songId)) return Promise.resolve(null);

  // Hold the player only for a song's first map: it is not worth practising against
  // before that. A song that has one keeps playing on it until the better one arrives,
  // and one without that failed before could be played, so it still can.
  if (!hasUsableMap(req.songId) && getAudioSync(req.songId)?.dtwStatus !== "failed") {
    patchAudioSync(req.songId, { dtwStatus: "pending" });
  }
  setJob(req.songId, { state: "queued", message: "Alignment queued…" });
  return align(req, newRun(req.songId));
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
async function alignByDispatch(
  req: AlignmentRequest,
  wanted: Wanted,
): Promise<AlignmentJob | null> {
  await shareCorrections(req.songId);
  if (!wanted()) return null;
  const res = await fetch("/api/align/dispatch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ songId: req.songId }),
  }).catch((err: Error) => err);
  if (!wanted()) return null;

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

  // Handed off. `queued` holds the player exactly as `pending` does, but says the wait
  // is on CI, which the overlay reports so a multi-minute run does not read as a stall.
  const since = body.dispatchedAt ?? Date.now();
  patchAudioSync(req.songId, {
    ...(getAudioSync(req.songId)?.dtwStatus === "pending" && { dtwStatus: "queued" as const }),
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

  return pollForDispatchedMap(req.songId, since, wanted);
}

/** What the account has on the song as this device knows it. Nothing if it can't say. */
function accountAlignment(songId: string): Promise<AccountAlignment> {
  return fetchAlignmentFromAccount(songId, getAudioSync(songId)?.tab).catch(() => ({
    known: false,
    map: null,
    lastRun: null,
  }));
}

/**
 * The run reads the corrections from the account, so the newest have to be there. They
 * stayed on the device until places lined up by hand counted without a map.
 */
async function shareCorrections(songId: string): Promise<void> {
  const syncMap = getAudioSync(songId)?.syncMap;
  if (!syncMap?.anchors?.length && !hasUnsavedPlaces(songId)) return;
  const { map: theirs } = await accountAlignment(songId);
  if (theirs && syncMap && syncMapStamp(theirs) >= syncMapStamp(syncMap)) return;
  await pushSyncMap(songId).catch((err) =>
    console.error("[alignmentQueue] could not save the corrections to the account", err),
  );
}

/** The places lined up by hand, as something to compare. */
function places(anchors: readonly SyncAnchor[] | undefined): string {
  return JSON.stringify((anchors ?? []).map((a) => [a.scoreTime, a.audioTime]));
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
 * with nobody looking for its map. `waited` is how long the run had been out by then.
 */
async function pollForDispatchedMap(
  songId: string,
  since: number,
  wanted: Wanted,
  waited = 0,
): Promise<AlignmentJob | null> {
  // Counted on this device's clock, which may not agree with the server's.
  const askedAt = Date.now() - waited;
  const placesThen = getAudioSync(songId)?.syncMap?.anchors;
  for (;;) {
    const { map, lastRun } = await accountAlignment(songId);
    if (!wanted()) return null;
    if (map && isSolvedMap(map) && map.createdAt > since) {
      const mine = getAudioSync(songId)?.syncMap?.anchors;
      applyRemoteSyncMap(songId, map);
      // The run may have read the places just before the last one was set here.
      const anchors = mergePlaces(placesThen, mine, map.anchors);
      if (places(anchors) !== places(map.anchors)) {
        patchAudioSync(songId, { syncMap: { ...map, anchors } });
      }
      return setJob(songId, {
        state: "done",
        message: `Aligned on CI: ${map.points.length} points via ${map.method}.`,
      });
    }
    if (lastRun && lastRun.at > since) {
      return failed(songId, lastRun.message, lastRun.reason);
    }
    const out = Date.now() - askedAt;
    if (out >= DISPATCH_TIMEOUT_MS) break;
    if (out >= HOLD_MS && getAudioSync(songId)?.dtwStatus === "queued") {
      patchAudioSync(songId, { dtwStatus: undefined });
    }
    await sleep(DISPATCH_POLL_MS);
  }

  return gaveUp(songId);
}

/**
 * By now the run was stopped too, or never got a machine. The next open checks the
 * account for a late map first, and asks again if there is none.
 */
function gaveUp(songId: string): AlignmentJob {
  return failed(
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
  const since = getAudioSync(songId)?.dtwQueuedAt;
  if (typeof window === "undefined" || isBusy(songId) || since === undefined) {
    return Promise.resolve(null);
  }
  setJob(songId, {
    state: "running",
    message: "Waiting for the alignment run to finish…",
  });
  return pollForDispatchedMap(songId, since, newRun(songId), Math.max(0, Date.now() - since));
}

async function align(req: AlignmentRequest, wanted: Wanted): Promise<AlignmentJob | null> {
  const capability = await alignCapability();
  if (!wanted()) return null;
  if (capability.mode === "unavailable") {
    return noAnswer(
      req.songId,
      capability.message ?? "Alignment is not available here.",
    );
  }
  // Asking is quick and waiting is no work, so songs needn't take turns at it.
  if (capability.mode === "dispatch") return alignByDispatch(req, wanted);

  const run = chain.then(() => alignHere(req, wanted));
  // Keep the chain alive: one failed run must not cancel everything behind it.
  chain = run.catch(() => undefined);
  return run;
}

/** Alignment by this server, or a worker behind it, in one long request. */
async function alignHere(req: AlignmentRequest, wanted: Wanted): Promise<AlignmentJob | null> {
  if (!wanted()) return null;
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
    if (!wanted()) return null;

    if (result.status === "failed" || result.points.length < 2) {
      return failed(req.songId, result.message ?? "DTW alignment failed.", result.reason);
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
      dtwQueuedAt: undefined,
      realignedFor: ALIGNER_VERSION,
    });

    return setJob(req.songId, {
      state: "done",
      message:
        result.status === "low-confidence" && result.message
          ? result.message
          : `Aligned: ${result.points.length} points via ${result.method}.`,
    });
  } catch (err) {
    if (!wanted()) return null;
    return failed(req.songId, `DTW alignment error: ${(err as Error).message}`);
  }
}

/** A refusal that still holds, and that this device doesn't know of. */
function refusedByThis(run: AlignmentRunRecord, songId: string): boolean {
  const { syncMap, dtwReason } = getAudioSync(songId) ?? {};
  return (
    run.reason === "mismatch" &&
    dtwReason !== "mismatch" &&
    (run.alignerVersion ?? 0) >= ALIGNER_VERSION &&
    !(syncMap && isSolvedMap(syncMap) && syncMap.createdAt > run.at)
  );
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
 * - **A song an older aligner refused:** the same, whether it has no map or was
 *   lined up by hand since. One that this aligner refused isn't asked about again, on
 *   any device.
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
  if (typeof window === "undefined" || isBusy(songId)) return;

  // A place that couldn't be saved when it was set, for want of a connection.
  if (hasUnsavedPlaces(songId)) await pushSyncMap(songId).catch(() => {});

  const { map: remote, lastRun } = await accountAlignment(songId);
  // Read after the lookup: another run may have finished during it.
  const local = getAudioSync(songId)?.syncMap;
  if (
    remote &&
    (!local ||
      (isPlayableMap(remote) && !isPlayableMap(local)) ||
      syncMapStamp(remote) > syncMapStamp(local)) &&
    !hasUnsavedPlaces(songId)
  ) {
    applyRemoteSyncMap(songId, remote);
  }

  // A run is already out there; re-dispatching would supersede it and, for
  // someone who keeps reopening the song, it would never finish. Watch it instead,
  // unless it ended while nobody was looking.
  const askedAt = getAudioSync(songId)?.dtwQueuedAt;
  if (askedAt !== undefined) {
    if (lastRun && lastRun.at > askedAt) failed(songId, lastRun.message, lastRun.reason);
    else if (Date.now() - askedAt >= DISPATCH_TIMEOUT_MS) gaveUp(songId);
    else {
      await resumeDispatchedAlignment(songId);
      return;
    }
  }
  // Refused by this aligner when another device asked, so it isn't asked again here.
  else if (lastRun && refusedByThis(lastRun, songId)) {
    failed(songId, lastRun.message, lastRun.reason);
  }

  const settings = getAudioSync(songId);
  const map = settings?.syncMap;
  const asked = (settings?.realignedFor ?? 0) >= ALIGNER_VERSION;
  if (map && isPlayableMap(map)) {
    const older = isSolvedMap(map)
      ? map.method.startsWith("dtw") && (map.alignerVersion ?? 1) < ALIGNER_VERSION
      : !!settings?.dtwMessage;
    if (!older || asked) return;
  }
  // A genuine failure is not retried on every open: it costs a minute of CPU each
  // time, and this aligner would say the same again. A newer one may not.
  else if (settings?.dtwStatus === "failed" && asked) return;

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

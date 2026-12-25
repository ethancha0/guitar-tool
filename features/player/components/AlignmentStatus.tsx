"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Loader2, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  AUDIO_SYNC_EVENT,
  AUDIO_SYNC_KEY,
  getAudioSync,
  getImportedSong,
  isBrowserOnly,
} from "@/features/library/data/songStore";
import { useAlignCapability } from "@/features/player/data/alignCapability";
import { useAlignmentJob } from "@/features/player/data/alignmentQueue";
import type { SyncSource } from "@/features/player/data/buildSyncMap";
import { useAccount } from "@/lib/supabase/useAccount";

type Status =
  | { kind: "running"; first: boolean }
  | { kind: "approximate"; reason: string; action: "retry" | "by-hand" | null }
  | { kind: "refused" }
  | { kind: "low-confidence" }
  | { kind: "other-key"; semitones: number }
  | { kind: "left-out" };

/** The settings this reads, as a string so the snapshot compares by value. */
function readSettings(songId: string): string {
  const s = getAudioSync(songId);
  return JSON.stringify([
    s?.dtwStatus,
    s?.dtwMessage,
    s?.dtwReason,
    s?.syncMap?.status,
    s?.syncMap?.anchors?.length,
    s?.syncMap?.diagnostics?.recordingSemitones,
    s?.syncMap?.diagnostics?.refineBeatsLeftOut,
  ]);
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === AUDIO_SYNC_KEY) onChange();
  };
  window.addEventListener(AUDIO_SYNC_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(AUDIO_SYNC_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Says, in the player itself, when playback is not following a good alignment
 * and why. Without it the only sign was the diagnostics panel, so a song on
 * the straight-line fallback just looked like a song that drifts.
 *
 * Silent when the alignment is fine, and while the player's own overlay is
 * already explaining a wait.
 */
export function AlignmentStatus({
  songId,
  syncSource,
  waiting,
  onRetry,
  className,
}: {
  songId: string;
  syncSource: SyncSource;
  /** The player is blocked behind its alignment overlay. */
  waiting: boolean;
  onRetry: () => void;
  className?: string;
}) {
  const settings = useSyncExternalStore(
    subscribe,
    () => readSettings(songId),
    () => "[]",
  );
  const [dtwStatus, dtwMessage, dtwReason, mapStatus, places, semitones, leftOut] =
    JSON.parse(settings) as [string?, string?, string?, string?, number?, number?, number?];
  const job = useAlignmentJob(songId);
  const capability = useAlignCapability();
  const account = useAccount();
  const [dismissed, setDismissed] = useState<string | null>(null);

  const running = job?.state === "queued" || job?.state === "running";
  const browserOnly = isBrowserOnly(getImportedSong(songId));
  // CI reads the song from the account, so it needs both; a dev machine aligns
  // whatever it is handed.
  const canRun =
    capability.mode === "local" ||
    (capability.mode === "dispatch" &&
      account.status === "signed-in" &&
      !browserOnly);

  let status: Status | null = null;
  if (waiting) status = null;
  else if (running) {
    status = { kind: "running", first: syncSource !== "dtw" && syncSource !== "anchors" };
  } else if (syncSource === "offset") {
    // One place lined up by hand says where the song starts. A tab the aligner found
    // doesn't fit won't fit the next time either.
    const byHand = !!places || dtwReason === "mismatch";
    status = {
      kind: "approximate",
      reason: places
        ? places > 1
          ? "The places you lined up contradict each other."
          : "Only one place is lined up. Do the same with a note near the end."
        : (dtwMessage ??
          (browserOnly && capability.mode === "dispatch"
            ? "This song is only in this browser. Save it to your account from the library to align it."
            : dtwStatus === "failed"
              ? "Alignment failed."
              : "This song isn't aligned yet.")),
      action: byHand ? "by-hand" : canRun ? "retry" : null,
    };
  } else if (syncSource === "dtw" && dtwReason === "mismatch" && !((places ?? 0) > 1)) {
    // A newer check found that they don't fit, but the map from an older one is still
    // what plays. Whoever has lined up places since has seen to it.
    status = { kind: "refused" };
  } else if (syncSource === "dtw" && mapStatus === "low-confidence") {
    status = { kind: "low-confidence" };
  } else if (syncSource === "dtw" && semitones) {
    status = { kind: "other-key", semitones };
  } else if (syncSource === "dtw" && leftOut) {
    status = { kind: "left-out" };
  }

  // Hiding one message should not hide the next, different one.
  const key = status ? `${status.kind}:${"reason" in status ? status.reason : ""}` : "";
  if (!status || dismissed === key) return null;

  return (
    <div
      role="status"
      className={cn(
        "glass pointer-events-auto flex max-w-[min(92vw,560px)] items-center gap-3 rounded-[22px] py-2 pl-4 pr-1.5 text-[13px] leading-[18px]",
        className,
      )}
    >
      {status.kind === "running" ? (
        <>
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-muted" />
          <span className="text-ink-muted">
            {status.first ? "Lining the tab up" : "Improving sync"} with the
            recording. Keep playing; it switches over when it&rsquo;s ready.
          </span>
        </>
      ) : status.kind === "refused" ? (
        <>
          <span className="min-w-0">
            <span className="font-semibold text-accent">The timing may be wrong.</span>{" "}
            <span className="text-ink-muted">
              The tab and the recording don&rsquo;t seem to match.
            </span>
          </span>
          <ByHandLink songId={songId}>Line up by hand</ByHandLink>
        </>
      ) : status.kind === "low-confidence" ? (
        <>
          <span className="min-w-0">
            <span className="font-semibold">Timing may be off in places.</span>{" "}
            <span className="text-ink-muted">
              The tab and the recording only partly match.
            </span>
          </span>
          <ByHandLink songId={songId}>Check</ByHandLink>
        </>
      ) : status.kind === "other-key" ? (
        <span className="min-w-0">
          <span className="font-semibold">
            This recording is {interval(status.semitones)}{" "}
            {status.semitones < 0 ? "lower" : "higher"} than the tab.
          </span>{" "}
          <span className="text-ink-muted">
            {status.semitones < 0
              ? `To match it, tune down ${interval(status.semitones)}.`
              : `To match it, tune up ${interval(status.semitones)}.`}{" "}
            Play Along can then only check your timing, not your notes.
          </span>
        </span>
      ) : status.kind === "left-out" ? (
        <span className="min-w-0">
          <span className="font-semibold">
            This recording leaves out part of the tab.
          </span>{" "}
          <span className="text-ink-muted">The cursor jumps over it.</span>
        </span>
      ) : (
        <span className="line-clamp-2 min-w-0" title={status.reason}>
          <span className="font-semibold text-accent">Approximate timing.</span>{" "}
          <span className="text-ink-muted">{status.reason}</span>
        </span>
      )}
      {status.kind === "approximate" && status.action === "by-hand" && (
        <ByHandLink songId={songId}>Line up by hand</ByHandLink>
      )}
      {status.kind === "approximate" && status.action === "retry" && (
        <Button
          variant="plain"
          size="sm"
          onClick={onRetry}
          className="shrink-0"
        >
          {dtwStatus === "failed" || dtwMessage ? "Try again" : "Align now"}
        </Button>
      )}
      <Button
        variant="ghost"
        size="iconSm"
        aria-label="Hide"
        onClick={() => setDismissed(key)}
        className="shrink-0"
      >
        <X className="h-4 w-4" strokeWidth={2} />
      </Button>
    </div>
  );
}

function interval(semitones: number): string {
  const n = Math.abs(semitones);
  return n === 1 ? "a semitone" : `${n} semitones`;
}

/** The page where notes of the tab are matched to the recording by hand. */
function ByHandLink({ songId, children }: { songId: string; children: string }) {
  return (
    <Link
      href={`/sync-debug/${encodeURIComponent(songId)}`}
      className={cn(buttonVariants({ variant: "plain", size: "sm" }), "shrink-0")}
    >
      {children}
    </Link>
  );
}

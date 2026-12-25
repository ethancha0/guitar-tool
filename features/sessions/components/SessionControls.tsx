"use client";

/** A session in the player: starting one, and what shows while and after it runs. */

import Link from "next/link";
import { Flag, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import type { VideoQuality } from "@/features/player/data/playAlong/cameraQuality";
import { formatBytes } from "@/features/player/data/playAlong/recordingIndex";
import { formatSec } from "@/features/player/data/playAlong/recordings";
import { bytesPerHour, useFreeSpace } from "../data/room";
import { MAX_SESSION_SEC, sessionSec } from "../data/session";
import type { SessionEnded, useSessionRecorder } from "../data/useSessionRecorder";

export const sessionHref = (id: string) => `/progress/recordings/session?id=${encodeURIComponent(id)}`;

/** In Record's menu. */
export function StartSession({ video, onStart }: { video: VideoQuality | null; onStart: () => void }) {
  const free = useFreeSpace();
  const hour = bytesPerHour(video);
  const tight = free !== null && free < hour;
  return (
    <div className="mt-1 flex items-center justify-between gap-4 border-t border-rule pt-3">
      <p className="min-w-0 text-[13px] leading-[18px] text-ink-muted">
        <span className="block text-sm font-semibold text-ink">Record a whole session</span>
        Keeps going through pauses and loops, and you pick clips afterwards. An hour takes about {formatBytes(hour)}
        {free !== null && (
          <>
            , <span className={tight ? "text-accent" : undefined}>{formatBytes(free)} is free</span>
          </>
        )}
        .
      </p>
      <Button size="sm" onClick={onStart}>
        Start
      </Button>
    </div>
  );
}

type Running = ReturnType<typeof useSessionRecorder>;

/** While it runs, above the playback bar. */
export function SessionBar({
  session,
  waiting,
  inputError,
  cameraError,
  onReconnect,
  onCamera,
  onStop,
}: {
  session: Running;
  /** Pressed, and the input isn't open yet. */
  waiting: boolean;
  inputError: string | null;
  cameraError: string | null;
  onReconnect: () => void;
  /** Tries the camera again. */
  onCamera: () => void;
  onStop: () => void;
}) {
  const trouble = inputError
    ? { text: inputError, action: "Reconnect", go: onReconnect }
    : session.running && !session.heard
      ? { text: "No sound is coming in.", action: "Reconnect", go: onReconnect }
      : cameraError
        ? { text: `${cameraError} Your bass is still recording.`, action: "Reopen camera", go: onCamera }
        : null;
  return (
    <section aria-label="Session recording" className="glass glass-thick pointer-events-auto w-full rounded-xl px-4 py-2.5 md:w-auto">
      <div className="flex items-center gap-3">
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
        <p className="min-w-0 flex-1 text-sm tabular-nums">
          <span className="font-semibold">{waiting ? "Starting" : formatSec(session.sec)}</span>
          {!waiting && <span className="text-ink-muted"> · {formatBytes(session.bytes)}</span>}
        </p>
        <Button variant="secondary" size="sm" disabled={waiting} onClick={session.mark} title="Mark what you just played (M)" className="tabular-nums">
          <Flag className="h-4 w-4" strokeWidth={2} />
          Mark{session.marks ? ` · ${session.marks}` : ""}
        </Button>
        <Button size="sm" onClick={onStop} aria-label="Stop the session">
          Stop
        </Button>
      </div>
      {trouble && (
        <div role="alert" className="mt-2 flex items-center justify-between gap-3 border-t border-rule pt-2 md:max-w-[420px]">
          <p className="text-[13px] leading-[18px] text-accent">{trouble.text}</p>
          <Button variant="secondary" size="sm" onClick={trouble.go}>
            {trouble.action}
          </Button>
        </div>
      )}
    </section>
  );
}

const WHY: Record<SessionEnded["why"], string | null> = {
  stopped: null,
  full: "The disk is full, so it stopped. Everything up to then is saved.",
  failed: "Saving stopped working, so it stopped. Everything up to then is saved.",
  long: `It stopped by itself after ${MAX_SESSION_SEC / 3600} hours.`,
};

export function SessionSaved({ ended, onClose }: { ended: SessionEnded; onClose: () => void }) {
  const { session, why } = ended;
  return (
    <section role="status" className="glass glass-thick pointer-events-auto w-full rounded-xl px-5 py-4 md:w-[380px]">
      <div className="flex items-start justify-between gap-3">
        <h2 className="pt-1 text-[17px] font-semibold leading-6">Session saved</h2>
        <Button variant="secondary" size="iconSm" aria-label="Close" onClick={onClose} className="-mr-1">
          <X className="h-4 w-4" strokeWidth={2} />
        </Button>
      </div>
      <p className="mt-1 text-sm leading-5 text-ink-muted">
        {formatSec(sessionSec(session))}, {formatBytes(session.bytes)}
        {session.marks.length ? `, ${session.marks.length} marked` : ""}. {WHY[why] ?? "It stays on this device until you delete it."}
      </p>
      <Link href={sessionHref(session.id)} className={buttonVariants({ size: "sm", className: "mt-3" })}>
        Find clips
      </Link>
    </section>
  );
}

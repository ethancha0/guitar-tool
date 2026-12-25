"use client";

import Link from "next/link";
import { AudioLines, Video } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import { formatBytes } from "@/features/player/data/playAlong/recordingIndex";
import { formatSec } from "@/features/player/data/playAlong/recordings";
import { sessionDate } from "@/features/progress/components/ProgressChart";
import { sessionSec, type Session } from "../data/session";
import { useSessions } from "../data/useSessions";
import { DeleteSession } from "./DeleteSession";
import { sessionHref } from "./SessionControls";

/** Whole sessions, each with the room it takes. Nothing when there are none. */
export function SessionList({ songId, titleOf }: { /** Of this song only. */ songId?: string; titleOf: (songId: string) => string }) {
  const all = useSessions();
  const sessions = all.sessions.filter((s) => !songId || s.songId === songId);
  if (!sessions.length) return null;
  return (
    <section aria-label="Sessions">
      <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-xl font-bold tracking-[-0.02em]">Sessions</h2>
        <p className="text-sm text-ink-muted">{formatBytes(sessions.reduce((n, s) => n + s.bytes, 0))} on this device</p>
      </div>
      <ul className="rounded-lg bg-paper px-4 md:px-5">
        {sessions.map((s) => {
          const running = all.running.has(s.id);
          const Icon = s.videos.length ? Video : AudioLines;
          return (
            <li key={s.id} className="flex min-h-[68px] items-center gap-3 border-b border-rule py-2.5 last:border-b-0">
              <Icon aria-hidden className="hidden h-5 w-5 shrink-0 text-ink-muted sm:block" strokeWidth={1.75} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold leading-5">{titleOf(s.songId) || s.songTitle}</p>
                <p className="text-[13px] leading-[18px] text-ink-muted">
                  {[
                    sessionDate(s.startedAt, true),
                    running ? "Recording now" : formatSec(sessionSec(s)),
                    formatBytes(s.bytes),
                    s.marks.length ? `${s.marks.length} marked` : "",
                    s.clips.length ? `${s.clips.length} ${s.clips.length === 1 ? "clip" : "clips"}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {!running && (
                <>
                  <Link href={sessionHref(s.id)} className={buttonVariants({ variant: "secondary", size: "sm" })} aria-label={`Open the session of ${sessionDate(s.startedAt, true)}`}>
                    Open
                  </Link>
                  <DeleteSession session={s} size="iconSm" />
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

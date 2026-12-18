"use client";

import { useEffect, useRef, useState } from "react";
import type { Attempt, QuickTip } from "./coach";
import {
  mergeTipText,
  tipDraft,
  toRecentAttempt,
  type AttemptReport,
  type RecentAttempt,
  type TipText,
} from "./report";

/** Loop passes ask Claude at most this often, and only when the advice changed. */
export const LOOP_PASS_COOLDOWN_MS = 60_000;
/**
 * A take is handed over a second after playback stops, then measured. The
 * request waits this long at most for it, so the tip can speak to the sound.
 */
export const SOUND_WAIT_MS = 2500;
const RECENT_MAX = 10;

/**
 * Earlier attempts per song for this page visit. Module scope, so turning Play
 * Along off and on keeps them, and a reload clears them.
 */
const recentBySong = new Map<string, Array<RecentAttempt & { attemptId: number }>>();

/** The attempts on this song before `attemptId`, oldest first. */
export function recentBefore(songId: string, attemptId: number): RecentAttempt[] {
  return (recentBySong.get(songId) ?? [])
    .filter((a) => a.attemptId < attemptId)
    .map(({ attemptId: _id, ...rest }) => rest);
}

/**
 * Where the shown text came from. "local" means the coach asked and fell back
 * (no key, offline, an error); "rules" means it did not ask this time.
 */
export type TipSource = "rules" | "local" | "claude";

/**
 * The quick tip to show: the local one at once, then Claude's text over it if
 * a better one arrives. The focus and buttons always stay the local ones.
 */
export function useQuickTip({
  songId,
  attempt,
  local,
  enabled,
  buildReport,
  soundPending = false,
}: {
  songId: string;
  attempt: Attempt | null;
  /** The rule-based tip for `attempt`, or null when it is not coachable. */
  local: QuickTip | null;
  /** The quick tips setting. */
  enabled: boolean;
  /** Builds the report for `attempt`, given the attempts before it. */
  buildReport: (attempt: Attempt, recent: readonly RecentAttempt[]) => AttemptReport | null;
  /** This attempt's sound is still being measured. */
  soundPending?: boolean;
}): { tip: QuickTip | null; source: TipSource; pending: boolean } {
  const [upgrade, setUpgrade] = useState<{ id: number; text: TipText } | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [fellBackId, setFellBackId] = useState<number | null>(null);

  /** The attempts before the current one, captured once per attempt id. */
  const history = useRef<{ id: number; before: RecentAttempt[] } | null>(null);
  const lastLoopCall = useRef<{ id: number; at: number; key: string } | null>(null);
  // The latest inputs, read when a new attempt arrives without re-running for them.
  const latest = useRef({ local, enabled, buildReport, soundPending });
  latest.current = { local, enabled, buildReport, soundPending };

  const attemptId = attempt?.id ?? null;
  useEffect(() => {
    if (!attempt) return;
    // Effects can run twice for one attempt (React's dev checks, a remount):
    // record it once, and keep the history from before it.
    if (history.current?.id !== attempt.id) {
      const recent = recentBySong.get(songId) ?? [];
      history.current = { id: attempt.id, before: recent };
      if (attempt.summary.judged > 0) {
        recentBySong.set(
          songId,
          [...recent, { ...toRecentAttempt(attempt), attemptId: attempt.id }].slice(-RECENT_MAX),
        );
      }
    }
    const before = history.current.before;

    const { local: tip, enabled: on } = latest.current;
    if (!on || !tip) return;
    if (attempt.context === "loop_pass") {
      // The auto-ramp and the strip cover most loop passes; only ask again
      // when the advice itself has moved on.
      const key = `${tip.primaryFocus}:${tip.drills[0]?.patternId ?? ""}:${tip.drills[0]?.title ?? ""}`;
      const last = lastLoopCall.current;
      if (
        last &&
        last.id !== attempt.id &&
        (Date.now() - last.at < LOOP_PASS_COOLDOWN_MS || last.key === key)
      ) {
        return;
      }
      lastLoopCall.current = { id: attempt.id, at: Date.now(), key };
    }

    const ctrl = new AbortController();
    setPendingId(attempt.id);
    let waited = 0;
    let wait: ReturnType<typeof setTimeout> | null = null;
    const send = (report: AttemptReport, draft: QuickTip) => {
      fetch("/api/coach/tip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report, draft: tipDraft(draft) }),
        signal: ctrl.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { text: TipText | null } | null) => {
          if (data?.text) setUpgrade({ id: attempt.id, text: data.text });
          else setFellBackId(attempt.id);
        })
        .catch(() => {
          // Offline, or aborted for a newer attempt: the local tip stays.
          if (!ctrl.signal.aborted) setFellBackId(attempt.id);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPendingId((p) => (p === attempt.id ? null : p));
        });
    };
    const ask = () => {
      // Read again after waiting: the local tip may now speak to the sound.
      const now = latest.current;
      if (ctrl.signal.aborted) return;
      if (now.soundPending && waited < SOUND_WAIT_MS) {
        waited += 100;
        wait = setTimeout(ask, 100);
        return;
      }
      const report = now.buildReport(attempt, before);
      const draft = now.local ?? tip;
      if (!report) {
        setPendingId((p) => (p === attempt.id ? null : p));
        return;
      }
      send(report, draft);
    };
    ask();
    return () => {
      if (wait) clearTimeout(wait);
      ctrl.abort();
      setPendingId((p) => (p === attempt.id ? null : p));
    };
    // Only a new attempt starts a request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId, songId]);

  if (!local || !attempt) return { tip: local, source: "rules", pending: false };
  const text = upgrade?.id === attempt.id ? upgrade.text : null;
  return {
    tip: text ? mergeTipText(local, text) : local,
    source: text ? "claude" : fellBackId === attempt.id ? "local" : "rules",
    pending: pendingId === attempt.id,
  };
}

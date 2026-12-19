"use client";

/** Talks to `/api/coach/live`, `/api/coach/review` and `/api/coach/usage`. */

import type { LiveEvent, LiveRequest, ReviewReply, ReviewRequest } from "./protocol";

/**
 * Streams one reply. Calls `onEvent` for each event; resolves once the reply is
 * complete. `onClosed` comes a little later, when the server has saved its cost.
 */
export function streamCoach(req: LiveRequest, onEvent: (e: LiveEvent) => void, signal?: AbortSignal, onClosed?: () => void): Promise<void> {
  return new Promise((resolve) => {
    void readStream(
      req,
      (e) => {
        onEvent(e);
        if (e.type === "done") resolve();
      },
      signal,
    ).finally(() => {
      resolve();
      onClosed?.();
    });
  });
}

async function readStream(req: LiveRequest, onEvent: (e: LiveEvent) => void, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/coach/live", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal,
    });
  } catch (err) {
    if (!signal?.aborted) onEvent({ type: "error", message: "The coach can't be reached." });
    void err;
    return;
  }
  if (!res.ok || !res.body) {
    const msg = res.status === 401 ? "Sign in to use the coach." : "The coach can't answer right now.";
    onEvent({ type: "error", message: msg });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        try {
          onEvent(JSON.parse(line.slice(6)) as LiveEvent);
        } catch {
          /* a broken event is skipped */
        }
      }
    }
  } catch {
    if (!signal?.aborted) onEvent({ type: "error", message: "The coach was cut off." });
  }
}

export interface CoachUsage {
  /** This account may use live mode and the natural voice. */
  liveAllowed: boolean;
  /** Spent since the 1st, or null when the server can't tell. */
  monthUsd: number | null;
  capUsd: number;
}

export async function loadUsage(): Promise<CoachUsage | null> {
  try {
    const res = await fetch("/api/coach/usage");
    return res.ok ? ((await res.json()) as CoachUsage) : null;
  } catch {
    return null;
  }
}

export async function reviewSession(req: ReviewRequest): Promise<ReviewReply | null> {
  try {
    const res = await fetch("/api/coach/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) return null;
    const { reply } = (await res.json()) as { reply: ReviewReply | null };
    return reply;
  } catch {
    return null;
  }
}

/**
 * "Ask the coach": the shape of a chat request and its limits. Pure, shared by
 * the browser (to stay inside the limits) and the route (to enforce them).
 */

import type { QuickTip } from "./coach";
import { isAttemptReport, isQuickTip, type AttemptReport } from "./report";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
}

/** A chat about one run: the report and the tip the player saw. */
export interface RunThread {
  kind: "run";
  report: AttemptReport;
  tip: QuickTip;
}

export interface ChatRequest {
  thread: RunThread;
  messages: ChatMessage[];
}

/** One server-sent event from the chat route. */
export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "done" }
  | { type: "error"; message: string };

export const CHAT_LIMITS = {
  userMessages: 20,
  userChars: 1000,
  /** Replies are capped by max_tokens; this only bounds what is echoed back. */
  assistantChars: 12000,
  totalMessages: 41,
} as const;

export const CHAT_UNAVAILABLE = "The coach can't chat right now.";
export const CHAT_SIGN_IN = "Sign in to chat with the coach.";

export function userMessageCount(messages: readonly ChatMessage[]): number {
  return messages.filter((m) => m.role === "user").length;
}

/** Alternating turns, user first and last, each within its limit. */
export function isChatMessages(x: unknown): x is ChatMessage[] {
  if (!Array.isArray(x) || x.length === 0 || x.length > CHAT_LIMITS.totalMessages) return false;
  let users = 0;
  for (let i = 0; i < x.length; i++) {
    const m = x[i] as Partial<ChatMessage> | null;
    const role = i % 2 === 0 ? "user" : "assistant";
    if (!m || typeof m !== "object" || m.role !== role || typeof m.text !== "string") return false;
    if (Object.keys(m).some((k) => k !== "role" && k !== "text")) return false;
    const max = role === "user" ? CHAT_LIMITS.userChars : CHAT_LIMITS.assistantChars;
    if (m.text.length > max || m.text.trim().length === 0) return false;
    if (role === "user") users++;
  }
  return users <= CHAT_LIMITS.userMessages && x.length % 2 === 1;
}

export function isChatRequest(x: unknown): x is ChatRequest {
  if (!x || typeof x !== "object") return false;
  const { thread, messages } = x as { thread?: unknown; messages?: unknown };
  if (!thread || typeof thread !== "object") return false;
  const t = thread as Partial<RunThread>;
  if (t.kind !== "run" || !isAttemptReport(t.report)) return false;
  const ids = new Set(t.report.patterns.map((p) => p.id));
  return isQuickTip(t.tip, ids, t.report.song.barCount) && isChatMessages(messages);
}

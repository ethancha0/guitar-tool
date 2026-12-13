"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { QuickTip } from "./coach";
import {
  CHAT_LIMITS,
  CHAT_SIGN_IN,
  CHAT_UNAVAILABLE,
  userMessageCount,
  type ChatEvent,
  type ChatMessage,
} from "./chat";
import type { AttemptReport } from "./report";

/** A chat about one run. Once it has messages it stays put as new runs come in. */
export interface RunChat {
  attemptId: number;
  tip: QuickTip;
  report: AttemptReport;
  messages: ChatMessage[];
}

export type SendResult = "sent" | "failed";

/** Splits a server-sent event stream into its JSON events. */
export function parseSse(buffer: string): { events: ChatEvent[]; rest: string } {
  const events: ChatEvent[] = [];
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    for (const line of part.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      try {
        events.push(JSON.parse(line.slice(6)) as ChatEvent);
      } catch {
        /* a malformed event is skipped */
      }
    }
  }
  return { events, rest };
}

export function useCoachChat() {
  const [chat, setChat] = useState<RunChat | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const chatRef = useRef(chat);
  chatRef.current = chat;

  useEffect(() => () => abortRef.current?.abort(), []);

  /** Ends the chat; the card goes back to following the latest tip. */
  const reset = useCallback(() => {
    abortRef.current?.abort();
    setChat(null);
    setStreaming(false);
    setError(null);
  }, []);

  /**
   * Sends a question. `about` starts a new chat when there is none. Resolves
   * "failed" when nothing came back, so the input can give the text back.
   */
  const send = useCallback(
    async (
      text: string,
      about: { attemptId: number; tip: QuickTip; report: AttemptReport },
    ): Promise<SendResult> => {
      const question = text.trim().slice(0, CHAT_LIMITS.userChars);
      const base = chatRef.current ?? { ...about, messages: [] };
      if (!question || streaming || userMessageCount(base.messages) >= CHAT_LIMITS.userMessages) {
        return "failed";
      }
      const history: ChatMessage[] = [...base.messages, { role: "user", text: question }];
      setChat({ ...base, messages: [...history, { role: "assistant", text: "" }] });
      setStreaming(true);
      setError(null);

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let reply = "";
      let failure: string | null = null;
      try {
        const res = await fetch("/api/coach/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            thread: { kind: "run", report: base.report, tip: base.tip },
            messages: history,
          }),
          signal: ctrl.signal,
        });
        if (res.status === 401) failure = CHAT_SIGN_IN;
        else if (!res.ok || !res.body) failure = CHAT_UNAVAILABLE;
        else {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            const parsed = parseSse(buffer + decoder.decode(value, { stream: true }));
            buffer = parsed.rest;
            for (const ev of parsed.events) {
              if (ev.type === "text") {
                reply += ev.delta;
                const shown = reply;
                setChat((c) =>
                  c ? { ...c, messages: [...history, { role: "assistant", text: shown }] } : c,
                );
              } else if (ev.type === "error") {
                failure = ev.message;
              }
            }
          }
        }
      } catch {
        if (ctrl.signal.aborted) return "failed";
        failure = CHAT_UNAVAILABLE;
      }
      if (abortRef.current === ctrl) abortRef.current = null;
      setStreaming(false);
      if (failure) setError(failure);

      if (!reply.trim()) {
        // Nothing came back: take the question off so the thread still
        // alternates, and give it back to the input.
        setChat((c) => (c && base.messages.length === 0 ? null : c ? { ...c, messages: base.messages } : c));
        return "failed";
      }
      return "sent";
    },
    [streaming],
  );

  return {
    chat,
    streaming,
    error,
    send,
    reset,
    /** True once the chat has hit its question limit. */
    full: chat ? userMessageCount(chat.messages) >= CHAT_LIMITS.userMessages : false,
  };
}

import type Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import {
  CHAT_UNAVAILABLE,
  type ChatEvent,
  type ChatRequest,
} from "@/features/player/data/playAlong/chat";
import { CHAT_MODEL } from "./claude";
import { CHAT_SYSTEM } from "./prompts";

export const CHAT_TIMEOUT_MS = 60_000;
const CUT_SHORT = "The coach couldn't finish that answer.";

type StreamBody = BetaMessageStreamParams;

/** The slice of the SDK the chat uses, so tests can pass a fake. */
export interface ChatClient {
  beta: {
    messages: {
      stream(
        body: StreamBody,
        options?: { timeout?: number; signal?: AbortSignal },
      ): AsyncIterable<Anthropic.Beta.Messages.BetaRawMessageStreamEvent> & {
        finalMessage(): Promise<{ stop_reason: string | null }>;
      };
    };
  };
}

/** The request body Claude gets: the run's data rides on the first user turn. */
export function chatRequestBody(req: ChatRequest): StreamBody {
  const [first, ...rest] = req.messages;
  return {
    model: CHAT_MODEL,
    max_tokens: 4000,
    system: CHAT_SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: `Run data (JSON):\n${JSON.stringify(req.thread)}` },
          { type: "text", text: first.text },
        ],
      },
      // Earlier replies go back as plain text; thinking is never re-sent.
      ...rest.map((m) => ({ role: m.role, content: m.text })),
    ],
    output_config: { effort: "low" },
    // Caches the run data and earlier turns between messages.
    cache_control: { type: "ephemeral" },
    // If Sonnet declines, the API retries on a fallback model in the same stream.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
}

/** Streams one reply as chat events. Never throws. */
export async function* streamChat(
  client: ChatClient | null,
  req: ChatRequest,
  signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
  if (!client) {
    yield { type: "error", message: CHAT_UNAVAILABLE };
    return;
  }
  let sent = false;
  try {
    const stream = client.beta.messages.stream(chatRequestBody(req), {
      timeout: CHAT_TIMEOUT_MS,
      signal,
    });
    for await (const ev of stream) {
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta" && ev.delta.text) {
        sent = true;
        yield { type: "text", delta: ev.delta.text };
      }
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") {
      console.warn("[coach] chat refused");
      yield { type: "error", message: sent ? CUT_SHORT : CHAT_UNAVAILABLE };
      return;
    }
    yield { type: "done" };
  } catch (err) {
    if (!signal?.aborted) {
      console.warn(`[coach] chat failed: ${err instanceof Error ? err.name : "unknown"}`);
    }
    yield { type: "error", message: sent ? CUT_SHORT : CHAT_UNAVAILABLE };
  }
}

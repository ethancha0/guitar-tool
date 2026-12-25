/**
 * The one place the coach talks to Claude. Server only: the key lives in
 * `ANTHROPIC_API_KEY` and never reaches the browser.
 *
 * Every failure (no key, API error, timeout, refusal, a reply cut short or one
 * that fails its guard) comes back as a reason, not a throw, so a route can
 * always fall back to the local coach.
 */

import Anthropic from "@anthropic-ai/sdk";

if (typeof window !== "undefined") {
  throw new Error("lib/coach/claude.ts is server-only");
}

export const TIP_MODEL = "claude-haiku-5-5";
export const CHAT_MODEL = "claude-sonnet-5-5";

/** The slice of the SDK client the coach uses, so tests can pass a fake. */
export interface CoachClient {
  messages: {
    create(
      body: Anthropic.MessageCreateParamsNonStreaming,
      options?: { timeout?: number; signal?: AbortSignal },
    ): PromiseLike<Anthropic.Message>;
  };
}

let shared: Anthropic | null = null;

/** The shared client, or null when no key is configured. */
export function coachClient(): CoachClient | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  shared ??= new Anthropic({ maxRetries: 1 });
  return shared;
}

export type CallFailure =
  | "no_key"
  | "timeout"
  | "rate_limited"
  | "api_error"
  | "refusal"
  | "max_tokens"
  | "invalid";

export type CallResult<T> = { ok: true; value: T } | { ok: false; reason: CallFailure };

export interface StructuredCall<T> {
  model: string;
  system: string;
  /** The user turn: the data, as JSON text. */
  user: string;
  schema: Record<string, unknown>;
  effort: "low" | "medium" | "high";
  maxTokens: number;
  timeoutMs: number;
  /** Runs on the parsed reply; only a reply that passes is returned. */
  guard: (x: unknown) => x is T;
  signal?: AbortSignal;
  /** Told what was used, whether or not the reply was good. */
  onUsage?: (model: string, usage: Anthropic.Usage) => Promise<void>;
}

/** One structured-output request. Never throws. */
export async function structuredCall<T>(
  client: CoachClient | null,
  call: StructuredCall<T>,
): Promise<CallResult<T>> {
  if (!client) return { ok: false, reason: "no_key" };
  let message: Anthropic.Message;
  try {
    message = await client.messages.create(
      {
        model: call.model,
        max_tokens: call.maxTokens,
        system: call.system,
        messages: [{ role: "user", content: call.user }],
        output_config: {
          effort: call.effort,
          format: { type: "json_schema", schema: call.schema },
        },
      },
      { timeout: call.timeoutMs, signal: call.signal },
    );
  } catch (err) {
    return { ok: false, reason: failureOf(err) };
  }

  if (message.usage) await call.onUsage?.(message.model, message.usage);

  // Check why it stopped before reading the content.
  if (message.stop_reason === "refusal") return { ok: false, reason: "refusal" };
  if (message.stop_reason === "max_tokens") return { ok: false, reason: "max_tokens" };
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  return call.guard(parsed) ? { ok: true, value: parsed } : { ok: false, reason: "invalid" };
}

/** The reason behind an SDK error. */
export function failureOf(err: unknown): CallFailure {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (err instanceof Anthropic.APIUserAbortError) return "timeout";
  if (err instanceof Anthropic.RateLimitError) return "rate_limited";
  return "api_error";
}

/** Log why a call fell back, never what was in it. */
export function logFallback(route: string, reason: CallFailure): void {
  if (reason === "no_key") return;
  console.warn(`[coach] ${route} fell back to local: ${reason}`);
}

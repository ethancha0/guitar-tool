import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { structuredCall, type CoachClient } from "./claude";

const isGreeting = (x: unknown): x is { hi: string } =>
  typeof x === "object" && x !== null && typeof (x as { hi?: unknown }).hi === "string";

function reply(over: Partial<Anthropic.Message> & { text?: string } = {}): Anthropic.Message {
  const { text = '{"hi":"there"}', ...rest } = over;
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text, citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
    ...rest,
  } as Anthropic.Message;
}

function client(impl: () => Promise<Anthropic.Message>): CoachClient & { create: ReturnType<typeof vi.fn> } {
  const create = vi.fn(impl);
  return { messages: { create }, create };
}

const call = {
  model: "claude-haiku-5-5",
  system: "sys",
  user: "{}",
  schema: { type: "object" },
  effort: "low" as const,
  maxTokens: 100,
  timeoutMs: 1000,
  guard: isGreeting,
};

describe("structuredCall", () => {
  it("reports a missing key without calling out", async () => {
    expect(await structuredCall(null, call)).toEqual({ ok: false, reason: "no_key" });
  });

  it("sends a structured-output request and returns the guarded reply", async () => {
    const c = client(async () => reply());
    expect(await structuredCall(c, call)).toEqual({ ok: true, value: { hi: "there" } });
    const [body, options] = c.create.mock.calls[0];
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.output_config).toEqual({
      effort: "low",
      format: { type: "json_schema", schema: { type: "object" } },
    });
    expect(body.messages).toEqual([{ role: "user", content: "{}" }]);
    expect(options.timeout).toBe(1000);
  });

  it.each([
    ["refusal", reply({ stop_reason: "refusal" }), "refusal"],
    ["a cut-off reply", reply({ stop_reason: "max_tokens" }), "max_tokens"],
    ["broken JSON", reply({ text: "{hi" }), "invalid"],
    ["a reply that fails its guard", reply({ text: '{"bye":1}' }), "invalid"],
  ])("falls back on %s", async (_name, message, reason) => {
    expect(await structuredCall(client(async () => message), call)).toEqual({ ok: false, reason });
  });

  it("maps SDK errors to reasons, never throwing", async () => {
    const timeout = client(async () => {
      throw new Anthropic.APIConnectionTimeoutError();
    });
    expect(await structuredCall(timeout, call)).toEqual({ ok: false, reason: "timeout" });
    const broken = client(async () => {
      throw new Error("socket hang up");
    });
    expect(await structuredCall(broken, call)).toEqual({ ok: false, reason: "api_error" });
  });
});

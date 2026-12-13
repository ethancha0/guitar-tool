import { describe, expect, it, vi } from "vitest";
import { CHAT_UNAVAILABLE, type ChatEvent, type ChatRequest } from "@/features/player/data/playAlong/chat";
import { chatRequestBody, streamChat } from "./chat";
import { fakeChatClient as fakeClient, report, tip, type FakeEvent as Ev } from "./testFixtures";

const req: ChatRequest = {
  thread: { kind: "run", report, tip },
  messages: [
    { role: "user", text: "Why bar 5?" },
    { role: "assistant", text: "The shift." },
    { role: "user", text: "How do I practise it?" },
  ],
};

const text = (t: string): Ev => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } });

async function collect(gen: AsyncGenerator<ChatEvent>) {
  const out: ChatEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe("chatRequestBody", () => {
  it("sends the run data with the first question, then plain turns", () => {
    const body = chatRequestBody(req);
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.messages).toHaveLength(3);
    const first = body.messages[0].content as Array<{ type: string; text: string }>;
    expect(first[0].text).toMatch(/^Run data \(JSON\):\n\{"kind":"run"/);
    expect(first[1].text).toBe("Why bar 5?");
    expect(body.messages[1]).toEqual({ role: "assistant", content: "The shift." });
    expect(body.messages[2]).toEqual({ role: "user", content: "How do I practise it?" });
  });

  it("caches, falls back on refusals and uses no tools", () => {
    const body = chatRequestBody(req);
    expect(body.cache_control).toEqual({ type: "ephemeral" });
    expect(body.fallbacks).toBe("default");
    expect(body.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.tools).toBeUndefined();
    expect(body.system).toMatch(/expert, encouraging bass teacher/);
  });
});

describe("streamChat", () => {
  it("can't chat without a key", async () => {
    expect(await collect(streamChat(null, req))).toEqual([{ type: "error", message: CHAT_UNAVAILABLE }]);
  });

  it("streams text and ends with done, skipping thinking", async () => {
    const { client } = fakeClient([
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } },
      text("Play the "),
      text("shift slowly."),
    ]);
    expect(await collect(streamChat(client, req))).toEqual([
      { type: "text", delta: "Play the " },
      { type: "text", delta: "shift slowly." },
      { type: "done" },
    ]);
  });

  it("reports a refusal, saying so differently once text has arrived", async () => {
    const before = fakeClient([], "refusal").client;
    expect(await collect(streamChat(before, req))).toEqual([{ type: "error", message: CHAT_UNAVAILABLE }]);
    const after = fakeClient([text("Sure, ")], "refusal").client;
    const events = await collect(streamChat(after, req));
    expect(events[0]).toEqual({ type: "text", delta: "Sure, " });
    expect(events[1]).toMatchObject({ type: "error", message: "The coach couldn't finish that answer." });
  });

  it("turns a dropped connection into an error event", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { client } = fakeClient([text("a")], "end_turn", 0);
    expect(await collect(streamChat(client, req))).toEqual([{ type: "error", message: CHAT_UNAVAILABLE }]);
  });
});

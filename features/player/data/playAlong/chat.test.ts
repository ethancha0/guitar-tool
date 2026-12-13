import { describe, expect, it } from "vitest";
import { report, tip } from "@/lib/coach/testFixtures";
import { CHAT_LIMITS, isChatMessages, isChatRequest, type ChatMessage } from "./chat";
import { parseSse } from "./useCoachChat";

const u = (text = "Why do I rush bar 5?"): ChatMessage => ({ role: "user", text });
const a = (text = "Probably the shift."): ChatMessage => ({ role: "assistant", text });

describe("isChatMessages", () => {
  it("takes alternating turns that start and end with the player", () => {
    expect(isChatMessages([u()])).toBe(true);
    expect(isChatMessages([u(), a(), u()])).toBe(true);
    expect(isChatMessages([])).toBe(false);
    expect(isChatMessages([u(), a()])).toBe(false);
    expect(isChatMessages([u(), u()])).toBe(false);
    expect(isChatMessages([a(), u()])).toBe(false);
  });

  it("enforces the limits", () => {
    expect(isChatMessages([u("x".repeat(CHAT_LIMITS.userChars))])).toBe(true);
    expect(isChatMessages([u("x".repeat(CHAT_LIMITS.userChars + 1))])).toBe(false);
    expect(isChatMessages([u("   ")])).toBe(false);
    const turns = (n: number) => Array.from({ length: n * 2 - 1 }, (_, i) => (i % 2 ? a() : u()));
    expect(isChatMessages(turns(CHAT_LIMITS.userMessages))).toBe(true);
    expect(isChatMessages(turns(CHAT_LIMITS.userMessages + 1))).toBe(false);
  });

  it("rejects other roles and extra fields", () => {
    expect(isChatMessages([{ role: "system", text: "hi" }])).toBe(false);
    expect(isChatMessages([{ ...u(), name: "x" }])).toBe(false);
  });
});

describe("isChatRequest", () => {
  const ok = () => JSON.parse(JSON.stringify({ thread: { kind: "run", report, tip }, messages: [u()] }));

  it("accepts a run chat", () => {
    expect(isChatRequest(ok())).toBe(true);
  });

  it.each([
    ["a session thread", (b: any) => (b.thread.kind = "session")],
    ["a bad report", (b: any) => (b.thread.report.accuracyPct = -1)],
    ["a button past the last bar", (b: any) => (b.thread.tip.actions[1].toBar = 99)],
    ["an unknown button", (b: any) => (b.thread.tip.actions.push({ type: "delete_song", label: "x" }))],
    ["four buttons", (b: any) => b.thread.tip.actions.push(b.thread.tip.actions[0])],
    ["no messages", (b: any) => (b.messages = [])],
  ])("rejects %s", (_name, mutate) => {
    const b = ok();
    mutate(b);
    expect(isChatRequest(b)).toBe(false);
  });
});

describe("parseSse", () => {
  it("splits complete events and keeps a partial one for later", () => {
    const { events, rest } = parseSse(
      'data: {"type":"text","delta":"Hi"}\n\ndata: {"type":"done"}\n\ndata: {"type":"te',
    );
    expect(events).toEqual([{ type: "text", delta: "Hi" }, { type: "done" }]);
    expect(rest).toBe('data: {"type":"te');
    expect(parseSse(rest + 'xt","delta":"!"}\n\n').events).toEqual([{ type: "text", delta: "!" }]);
  });

  it("skips malformed events", () => {
    expect(parseSse("data: {nope\n\n").events).toEqual([]);
  });
});

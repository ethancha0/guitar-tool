import { beforeEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ value: null as null | { openaiAllowed: boolean } }));
const spent = vi.hoisted(() => ({ value: 0 as number | null }));
const readAloud = vi.hoisted(() => vi.fn(() => new Blob(["pcm"]).stream()));
vi.mock("@/lib/coach/access", () => ({
  coachAccount: async () => account.value,
  monthlyCapUsd: () => 30,
  monthSpentUsd: async () => spent.value,
  recordUsage: async () => {},
}));
vi.mock("@/lib/coach/openaiVoice", () => ({ readAloud }));

import { POST } from "./route";

const post = (body: unknown) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  account.value = { openaiAllowed: true };
  spent.value = 0;
  vi.clearAllMocks();
});

describe("the natural quiet voice", () => {
  it("streams sound for an allowed account", async () => {
    const res = await post({ text: " Clean. " });
    expect(res.headers.get("content-type")).toBe("audio/pcm");
    expect(await res.text()).toBe("pcm");
    expect(readAloud).toHaveBeenCalledWith("Clean.", expect.any(Function), expect.anything());
  });
  it("is refused without access, over the cap, unreadable, or with bad text", async () => {
    expect((await post({ text: "" })).status).toBe(400);
    expect((await post({ text: "x".repeat(601) })).status).toBe(400);
    spent.value = 30;
    expect((await post({ text: "hi" })).status).toBe(402);
    spent.value = null;
    expect((await post({ text: "hi" })).status).toBe(402);
    account.value = { openaiAllowed: false };
    expect((await post({ text: "hi" })).status).toBe(403);
    expect(readAloud).not.toHaveBeenCalled();
  });
});

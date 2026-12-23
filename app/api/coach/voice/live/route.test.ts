import { beforeEach, describe, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ value: null as null | { openaiAllowed: boolean; userId: string } }));
const spent = vi.hoisted(() => ({ value: 0 as number | null }));
const recordUsage = vi.hoisted(() => vi.fn(async () => {}));
const createLiveSession = vi.hoisted(() => vi.fn(async () => ({ ok: true, id: "live_1", sdp: "v=0 answer" }) as unknown));
vi.mock("@/lib/coach/access", () => ({
  coachAccount: async () => account.value,
  monthlyCapUsd: () => 30,
  monthSpentUsd: async () => spent.value,
  recordUsage,
}));
vi.mock("@/lib/coach/openaiVoice", async (real) => ({ ...(await real<object>()), createLiveSession }));

import { PATCH, POST } from "./route";

const req = (method: string, body: unknown) => new Request("http://x/api/coach/voice/live", { method, body: JSON.stringify(body) });
const offer = { sdp: "v=0 offer", personality: "friend", context: "" };

beforeEach(() => {
  account.value = { openaiAllowed: true, userId: "u" };
  spent.value = 1;
  vi.clearAllMocks();
});

describe("opening a live session", () => {
  it("is refused to everyone not named, before anything is spent", async () => {
    for (const who of [null, { openaiAllowed: false, userId: "u" }]) {
      account.value = who;
      expect((await POST(req("POST", offer))).status).toBe(403);
    }
    expect(createLiveSession).not.toHaveBeenCalled();
  });
  it("is refused at the cap, and when the total can't be read", async () => {
    spent.value = 30;
    expect((await POST(req("POST", offer))).status).toBe(402);
    spent.value = null;
    expect((await POST(req("POST", offer))).status).toBe(503);
    expect(createLiveSession).not.toHaveBeenCalled();
  });
  it("rejects a bad offer or personality", async () => {
    expect((await POST(req("POST", { ...offer, sdp: "nope" }))).status).toBe(400);
    expect((await POST(req("POST", { ...offer, personality: "pirate" }))).status).toBe(400);
  });
  it("returns the answer and charges the opening seconds", async () => {
    const res = await POST(req("POST", offer));
    expect(await res.json()).toEqual({ id: "live_1", sdp: "v=0 answer", leftUsd: 29, startSeconds: 15 });
    expect(recordUsage).toHaveBeenCalledWith(account.value, "live", expect.closeTo(0.0125), { seconds: 15, ref: "live_1" });
  });
  it("charges nothing when the provider refuses", async () => {
    createLiveSession.mockResolvedValueOnce({ ok: false, status: 500 });
    expect((await POST(req("POST", offer))).status).toBe(502);
    expect(recordUsage).not.toHaveBeenCalled();
  });
});

describe("reporting seconds", () => {
  it("records whole seconds and says what's left", async () => {
    const res = await PATCH(req("PATCH", { id: "live_1", seconds: 59.6 }));
    expect(await res.json()).toEqual({ leftUsd: 29 });
    expect(recordUsage).toHaveBeenCalledWith(account.value, "live", expect.closeTo(0.05), { seconds: 60, ref: "live_1" });
  });
  it("nothing left when the total can't be read", async () => {
    spent.value = null;
    expect(await (await PATCH(req("PATCH", { id: "live_1", seconds: 5 }))).json()).toEqual({ leftUsd: 0 });
  });
  it("rejects nonsense", async () => {
    for (const seconds of [0, -5, "x", 99999]) expect((await PATCH(req("PATCH", { id: "a", seconds }))).status).toBe(400);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachClient } from "@/lib/coach/claude";
import { draft, report } from "@/lib/coach/testFixtures";

const fake = vi.hoisted(() => ({
  client: null as CoachClient | null,
  user: null as { id: string } | null,
}));

vi.mock("@/lib/coach/claude", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/coach/claude")>()),
  coachClient: () => fake.client,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: fake.user } }) } }),
}));

const { POST } = await import("./route");

const claudeText = {
  headline: "Nail the bar 5 shift",
  summary: "Most misses come right after the jump from fret 3 to 8 on A in bar 5.",
  drills: [{ patternId: "p1", title: "Shift pairs", steps: "Play fret 3 then 8 on A, 10 times at 60%." }],
  encouragement: "Your groove outside the shift is steady.",
};

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/coach/tip", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

function replying(text: string, stop_reason = "end_turn"): CoachClient {
  return {
    messages: {
      create: async () =>
        ({ content: [{ type: "text", text }], stop_reason }) as never,
    },
  };
}

beforeEach(() => {
  fake.client = null;
  fake.user = null;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/coach/tip", () => {
  it("needs a signed-in user when accounts are on", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test");
    const res = await post({ report, draft });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Sign in to use the coach." });

    fake.user = { id: "u1" };
    expect((await post({ report, draft })).status).toBe(200);
  });

  it("rejects bad bodies", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ report: { ...report, accuracyPct: 900 }, draft })).status).toBe(400);
    expect((await post({ report, draft: { ...draft, primaryFocus: "vibes" } })).status).toBe(400);
    expect(
      (await post({ report, draft: { ...draft, drills: [{ patternId: "p7", title: "x", steps: "y" }] } })).status,
    ).toBe(400);
    expect((await post({ report: { ...report, padding: "x".repeat(70_000) }, draft })).status).toBe(413);
  });

  it("stays local without a key", async () => {
    const res = await post({ report, draft });
    expect(await res.json()).toEqual({ text: null, source: "local" });
  });

  it.each([
    ["an API error", { messages: { create: async () => { throw new Error("boom"); } } }],
    ["a refusal", replying(JSON.stringify(claudeText), "refusal")],
    ["an invented pattern id", replying(JSON.stringify({ ...claudeText, drills: [{ patternId: "p9", title: "x", steps: "y" }] }))],
    ["text that is not JSON", replying("Sure! Here's a tip")],
  ])("stays local on %s", async (_name, client) => {
    fake.client = client as CoachClient;
    expect(await (await post({ report, draft })).json()).toEqual({ text: null, source: "local" });
  });

  it("returns only Claude's text, never focus or buttons", async () => {
    fake.client = replying(JSON.stringify(claudeText));
    const data = await (await post({ report, draft })).json();
    expect(data).toEqual({ text: claudeText, source: "claude" });
    expect(data.text).not.toHaveProperty("actions");
    expect(data.text).not.toHaveProperty("primaryFocus");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArrangeClient, ArrangeResult } from "@/lib/versions/arrange";
import type { VersionsReply } from "@/features/versions/data/protocol";

const fake = vi.hoisted(() => ({
  client: null as ArrangeClient | null,
  user: null as { id: string } | null,
  arrange: vi.fn(),
  spent: 0 as number | null,
  recorded: [] as number[],
}));

vi.mock("@/lib/coach/claude", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/coach/claude")>()),
  coachClient: () => fake.client,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: fake.user } }) } }),
}));
vi.mock("@/lib/coach/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/coach/access")>()),
  monthSpentUsd: async () => fake.spent,
  recordUsage: async (_account: unknown, _kind: string, usd: number) => void fake.recorded.push(usd),
}));
vi.mock("@/lib/versions/arrange", () => ({ arrangeVersions: fake.arrange }));

const { POST } = await import("./route");

const passage = {
  title: "Test",
  artist: null,
  part: {
    tuning: [28, 33, 38, 43],
    bars: [[[0, 1, 3, 16]]],
    grids: [{ slots: 16, beat: 4, perQuarter: 4 }],
    bpm: [120],
    sections: [null],
  },
  from: 1,
  total: 1,
  levels: ["solo"],
  rated: "easy",
};
const reply: VersionsReply = { levels: { solo: [[[0, 1, 3, 16]]] }, replaced: {}, usd: 0.2 };

const post = (body: unknown, signal?: AbortSignal) =>
  POST(
    new Request("http://localhost/api/versions", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      signal,
    }),
  );

const signIn = () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test");
  fake.user = { id: "u1" };
};

beforeEach(() => {
  fake.client = {} as ArrangeClient;
  fake.user = null;
  fake.spent = 0;
  fake.recorded = [];
  fake.arrange.mockResolvedValue({ ok: true, reply } satisfies ArrangeResult);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("POST /api/versions", () => {
  it("returns the versions and meters what they cost", async () => {
    signIn();
    const res = await post(passage);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(reply);
    expect(fake.recorded).toEqual([0.2]);
  });

  it("needs a signed-in user when accounts are on", async () => {
    signIn();
    fake.user = null;
    const res = await post(passage);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ reason: "signed_out" });
  });

  it("turns away a body it can't read", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ ...passage, levels: ["expert"] })).status).toBe(400);
    expect((await post({ ...passage, title: "x".repeat(200_000) })).status).toBe(413);
    expect(fake.arrange).not.toHaveBeenCalled();
  });

  it("says so when there is no key, and when this month's limit is reached", async () => {
    fake.client = null;
    const none = await post(passage);
    expect([none.status, await none.json()]).toEqual([503, { reason: "no_key" }]);

    fake.client = {} as ArrangeClient;
    signIn();
    fake.spent = 30;
    const over = await post(passage);
    expect([over.status, await over.json()]).toEqual([402, { reason: "limit" }]);
    expect(fake.arrange).not.toHaveBeenCalled();
  });

  it("gives the reason when Claude has no answer, and still meters it", async () => {
    signIn();
    fake.arrange.mockResolvedValue({ ok: false, reason: "refusal", usd: 0.1 });
    expect(await (await post(passage)).json()).toEqual({ reason: "refusal", usd: 0.1 });
    expect(fake.recorded).toEqual([0.1]);
    fake.arrange.mockResolvedValue({ ok: false, reason: "invalid", usd: 0 });
    expect(await (await post(passage)).json()).toEqual({ reason: "failed", usd: 0 });
  });

  it("keeps the connection open while Claude works", async () => {
    vi.useFakeTimers();
    let finish = (_: ArrangeResult) => {};
    fake.arrange.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const res = await post(passage);
    const text = res.text();
    await vi.advanceTimersByTimeAsync(35_000);
    finish({ ok: true, reply });
    expect(await text).toBe(`   ${JSON.stringify(reply)}`);
    expect(JSON.parse(await text)).toEqual(reply);
  });

  it("stops Claude when the browser goes away", async () => {
    fake.arrange.mockReturnValue(new Promise(() => {}));
    const res = await post(passage);
    const signal = fake.arrange.mock.calls[0][2].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await res.body!.cancel();
    expect(signal.aborted).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeChatClient, report, tip } from "@/lib/coach/testFixtures";

const fake = vi.hoisted(() => ({ client: null as unknown, user: null as { id: string } | null }));

vi.mock("@/lib/coach/claude", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/coach/claude")>()),
  coachClient: () => fake.client,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: fake.user } }) } }),
}));

const { POST } = await import("./route");

const thread = { kind: "run", report, tip };
const ask = (text = "How do I fix bar 5?") => ({ thread, messages: [{ role: "user", text }] });

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/coach/chat", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

async function events(res: Response) {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((chunk) => JSON.parse(chunk.replace(/^data: /, "")));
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

describe("POST /api/coach/chat", () => {
  it("asks a signed-out player to sign in", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test");
    const res = await post(ask());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Sign in to chat with the coach." });
  });

  it("rejects invalid or oversized threads", async () => {
    expect((await post("nope")).status).toBe(400);
    expect((await post(ask("x".repeat(1001)))).status).toBe(400);
    expect(
      (await post({ thread, messages: [{ role: "user", text: "a" }, { role: "user", text: "b" }] })).status,
    ).toBe(400);
    expect(
      (await post({ thread, messages: [{ role: "user", text: "a" }, { role: "assistant", text: "b" }] })).status,
    ).toBe(400);
    expect((await post({ ...ask(), padding: "x".repeat(300_000) })).status).toBe(413);
  });

  it("sends one error event without a key", async () => {
    const res = await post(ask());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^text\/event-stream/);
    expect(await events(res)).toEqual([{ type: "error", message: "The coach can't chat right now." }]);
  });

  it("streams the reply as text events, then done", async () => {
    const { client, stream } = fakeChatClient([
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Loop it " } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "at 60%." } },
    ]);
    fake.client = client;
    expect(await events(await post(ask()))).toEqual([
      { type: "text", delta: "Loop it " },
      { type: "text", delta: "at 60%." },
      { type: "done" },
    ]);
    expect(stream).toHaveBeenCalledTimes(1);
  });
});

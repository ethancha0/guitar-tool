import { describe, expect, it } from "vitest";
import { isAllowed, monthlyCapUsd, monthSpentUsd, monthStart, recordUsage, type CoachAccount } from "./access";
import { claudeCostUsd, liveCostUsd, voiceCostUsd } from "./pricing";
import { liveSessionConfig, readAloudCost } from "./openaiVoice";

describe("who may go live", () => {
  const user = { id: "ABC-1", email: "Me@Example.com" };
  it("only accounts that are named, by email or id, any case", () => {
    expect(isAllowed("me@example.com", user)).toBe(true);
    expect(isAllowed("other@example.com, abc-1", user)).toBe(true);
    expect(isAllowed("other@example.com", user)).toBe(false);
  });
  it("nobody when the list is missing, or nobody is signed in", () => {
    expect(isAllowed(undefined, user)).toBe(false);
    expect(isAllowed(" , ", { id: "x", email: "" })).toBe(false);
    expect(isAllowed("me@example.com", null)).toBe(false);
  });
});

describe("the monthly cap", () => {
  it("reads the setting, and falls back to $30 on nonsense", () => {
    expect(monthlyCapUsd("12.5")).toBe(12.5);
    expect(monthlyCapUsd("0")).toBe(0);
    for (const bad of [undefined, "", "lots", "-5"]) expect(monthlyCapUsd(bad)).toBe(30);
  });
  it("counts from the first of the month, UTC", () => {
    expect(monthStart(new Date("2026-12-31T23:30:00Z"))).toBe("2026-12-01T00:00:00.000Z");
  });
  const account = (result: { data: unknown; error: unknown }) => {
    const q = { select: () => q, eq: () => q, gte: () => q, limit: () => Promise.resolve(result) };
    return { supabase: { from: () => q }, userId: "u", openaiAllowed: true } as unknown as CoachAccount;
  };
  it("adds the rows up, and says null, not zero, when they can't be read", async () => {
    expect(await monthSpentUsd(account({ data: [{ cost_usd: "0.5" }, { cost_usd: 1 }], error: null }))).toBe(1.5);
    expect(await monthSpentUsd(account({ data: null, error: { code: "42P01" } }))).toBeNull();
  });
  it("a failed write never breaks the reply it belongs to", async () => {
    const broken = { supabase: { from: () => ({ insert: () => Promise.reject(new Error("offline")) }) }, userId: "u", openaiAllowed: true } as unknown as CoachAccount;
    await expect(recordUsage(broken, "claude", 0.01)).resolves.toBeUndefined();
  });
});

describe("prices", () => {
  it("Claude: by model, with cache reads and writes", () => {
    const u = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 };
    expect(claudeCostUsd("claude-sonnet-5-5", u)).toBeCloseTo(2 + 10 + 0.1 + 2.5);
    expect(claudeCostUsd("claude-opus-5-5", u)).toBeCloseTo(4 + 20 + 0.2 + 5);
    expect(claudeCostUsd("some-fallback", u)).toBe(claudeCostUsd("claude-opus-5-5", u));
    expect(claudeCostUsd("claude-sonnet-5-5", null)).toBe(0);
  });
  it("live by the minute, read-aloud by the token", () => {
    expect(liveCostUsd(600)).toBeCloseTo(0.5);
    expect(liveCostUsd(-5)).toBe(0);
    expect(voiceCostUsd({ textIn: 0, audioOut: 1e6, textOut: 0 })).toBeCloseTo(20);
    expect(readAloudCost({ output_token_details: { audio_tokens: 100 } })).toBeCloseTo(0.002);
    expect(readAloudCost(undefined)).toBe(0);
  });
});

it("the live session hands its questions to us and keeps nothing", () => {
  const c = liveSessionConfig("be brief", "");
  expect(c.delegation).toEqual({ type: "client" });
  expect(c.store).toBe(false);
  expect(c.input).toEqual([]);
});

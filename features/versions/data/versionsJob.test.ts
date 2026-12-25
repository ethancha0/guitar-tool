import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { partKey, type Bar, type BassPart, type Level } from "./bars";
import { ruleEasy } from "./easyRules";
import type { VersionsRequest } from "./protocol";
import { checkVersion } from "./rules";
import { planSections } from "./sections";

vi.mock("@/lib/supabase/client", () => ({ isSupabaseConfigured: () => false }));

const { assemble, estimateUsd, makeSimpleEasy, makeVersions, stopVersionsJob } = await import("./versionsJob");
const { loadDrafts, loadVersions, setVersionsBackend } = await import("./versionStore");

const FOUR = { slots: 16, beat: 4, perQuarter: 4 } as const;
const root = (fret: number): Bar => [0, 4, 8, 12].map((slot) => [slot, 1, fret, 4]);

/** 48 bars with a different fret in each, so no passage is like another. */
function longPart(count = 48): BassPart {
  const bars = Array.from({ length: count }, (_, i): Bar => [[0, 1, i % 5, 8], [8, 2, Math.floor(i / 5) % 5, 8]]);
  return { tuning: [28, 33, 38, 43], bars, grids: bars.map(() => ({ ...FOUR })), bpm: bars.map(() => 120), sections: bars.map(() => null) };
}

const info = { id: "song", title: "Test", artist: null };
const LEVELS: Level[] = ["easy", "solo"];

let asked: VersionsRequest[];
/** Requests stay open until they are stopped. */
let hang: boolean;
let answers: ((body: VersionsRequest) => Response | Error)[];
const good = (body: VersionsRequest) =>
  Response.json({
    levels: Object.fromEntries(body.levels.map((level) => [level, body.part.bars.map(() => root(level === "easy" ? 3 : 5))])),
    replaced: body.from === 1 ? { solo: [1] } : {},
    usd: 0.25,
  });

beforeEach(() => {
  const rows = new Map<string, unknown>();
  setVersionsBackend({
    get: async (key) => rows.get(key),
    put: async (key, value) => void rows.set(key, structuredClone(value)),
    remove: async (key) => void rows.delete(key),
  });
  asked = [];
  answers = [];
  hang = false;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as VersionsRequest;
    asked.push(body);
    if (hang) await new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    const answer = (answers.shift() ?? good)(body);
    if (answer instanceof Error) throw answer;
    return answer;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("makeVersions", () => {
  it("asks for every passage and puts them together", async () => {
    const part = longPart();
    await makeVersions(info, { track: 1, part }, LEVELS);
    expect(asked.map((b) => b.from).sort((a, b) => a - b)).toEqual([1, 17, 33]);
    expect(asked[0]).toMatchObject({ title: "Test", total: 48, levels: LEVELS });
    const made = (await loadVersions("song"))!;
    expect(made).toMatchObject({ v: 1, track: 1, part: partKey(part), usd: 0.75, replaced: { solo: [2] } });
    expect(made.levels.easy).toHaveLength(48);
    expect(made.levels.solo![40]).toEqual(root(5));
    expect(await loadDrafts("song")).toEqual({});
  });

  it("keeps finished passages, and asks only for the rest the next time", async () => {
    answers = [good, () => Response.json({ reason: "refusal", usd: 0.1 }), good];
    const bass = { track: 1, part: longPart() };
    await makeVersions(info, bass, LEVELS);
    expect(await loadVersions("song")).toBeNull();
    expect(Object.keys(await loadDrafts("song"))).toHaveLength(2);

    asked = [];
    await makeVersions(info, bass, LEVELS);
    expect(asked).toHaveLength(1);
    expect((await loadVersions("song"))!.usd).toBe(0.75);
  });

  it("asks for a passage in two halves when the whole takes too long", async () => {
    const part = longPart(16);
    answers = [
      () => Response.json({ reason: "timeout", usd: 0 }),
      good,
      (body) => Response.json({ levels: { easy: body.part.bars.map(() => root(1)), solo: body.part.bars.map(() => root(6)) }, replaced: { solo: [2] }, usd: 0.5 }),
    ];
    await makeVersions(info, { track: 1, part }, LEVELS);
    expect(asked.map((b) => [b.from, b.part.bars.length])).toEqual([[1, 16], [1, 8], [9, 8]]);
    const made = (await loadVersions("song"))!;
    expect(made.levels.solo!.map((bar) => bar[0][2])).toEqual([...Array(8).fill(5), ...Array(8).fill(6)]);
    // Bar 2 of the first half and bar 3 of the second, counted in the song.
    expect(made).toMatchObject({ usd: 0.75, replaced: { solo: [2, 11] } });
  });

  it("stops asking when the next passage would fail the same way", async () => {
    answers = Array.from({ length: 9 }, () => () => Response.json({ reason: "no_key" }, { status: 503 }));
    await makeVersions(info, { track: 1, part: longPart(160) }, LEVELS);
    // The ones that were on their way already, and no more.
    expect(asked).toHaveLength(4);
  });

  it("waits and tries again when there were too many requests", async () => {
    vi.useFakeTimers();
    answers = [() => Response.json({ reason: "rate_limited", usd: 0 })];
    const job = makeVersions(info, { track: 1, part: longPart(16) }, LEVELS);
    await vi.advanceTimersByTimeAsync(44_000);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    await job;
    expect(asked).toHaveLength(2);
    expect(await loadVersions("song")).not.toBeNull();
  });

  it("does not start twice", async () => {
    const bass = { track: 1, part: longPart(16) };
    await Promise.all([makeVersions(info, bass, LEVELS), makeVersions(info, bass, LEVELS)]);
    expect(asked).toHaveLength(1);
  });

  it("can be stopped, and started again", async () => {
    const bass = { track: 1, part: longPart(160) };
    hang = true;
    const job = makeVersions(info, bass, LEVELS);
    await vi.waitFor(() => expect(asked).toHaveLength(4));
    stopVersionsJob("song");
    await job;
    expect(asked).toHaveLength(4);
    expect(await loadVersions("song")).toBeNull();
    hang = false;
    await makeVersions(info, bass, LEVELS);
    expect(await loadVersions("song")).not.toBeNull();
  });

  it("makes one version again and leaves the others as they are", async () => {
    const bass = { track: 1, part: longPart(16) };
    await makeVersions(info, bass, LEVELS);
    const first = (await loadVersions("song"))!;
    answers = [(body) => Response.json({ levels: { solo: body.part.bars.map(() => root(7)) }, replaced: {}, usd: 0.1 })];
    await makeVersions(info, bass, ["solo"]);
    const second = (await loadVersions("song"))!;
    expect(second.levels.easy).toEqual(first.levels.easy);
    expect(second.levels.solo![0]).toEqual(root(7));
    expect(second.usd).toBeCloseTo(first.usd! + 0.1);
    // The bar that was replaced the first time is a new one now.
    expect(second.replaced).toEqual({});
  });
});

describe("assemble", () => {
  it("uses a passage again where the song repeats it", () => {
    const part = longPart(16);
    const twice: BassPart = {
      tuning: part.tuning,
      bars: [...part.bars, ...part.bars],
      grids: [...part.grids, ...part.grids],
      bpm: [...part.bpm, ...part.bpm],
      sections: [...part.sections, ...part.sections],
    };
    const sections = planSections(twice);
    expect(sections.map((s) => s.same)).toEqual([null, 0]);
    const reply = { levels: { easy: part.bars.map(() => root(2)) }, replaced: { easy: [3] }, usd: 1 };
    const made = assemble(twice, sections, [reply, reply], ["easy"]);
    expect(made.levels.easy).toHaveLength(32);
    expect(made.replaced.easy).toEqual([4, 20]);
  });

  it("repairs a join no hand could play", () => {
    const part = longPart(32);
    const low: Bar = [[0, 1, 1, 14], [15, 1, 1, 1]];
    const high: Bar = [[0, 1, 19, 16]];
    const replies = [low, high].map((bar) => ({ levels: { solo: Array.from({ length: 16 }, () => bar) }, replaced: {}, usd: 0 }));
    const made = assemble(part, planSections(part), replies, ["solo"]);
    expect(checkVersion("solo", made.levels.solo!, part)).toEqual([]);
    expect(made.replaced.solo).toEqual([17]);
  });
});

describe("the rest", () => {
  it("makes the free Easy without asking anyone", async () => {
    const part = longPart();
    await makeSimpleEasy(info, { track: 1, part });
    expect(await loadVersions("song")).toMatchObject({ usd: null, levels: { easy: ruleEasy(part) } });
    expect(asked).toEqual([]);
  });

  it("estimates more for a longer song and for more versions", () => {
    const [low, high] = estimateUsd(longPart(16), ["solo"]);
    expect(low).toBeGreaterThan(0.02);
    expect(high).toBeGreaterThan(low);
    expect(estimateUsd(longPart(160), ["easy", "medium", "hard", "solo"])[0]).toBeGreaterThan(low * 10);
  });
});

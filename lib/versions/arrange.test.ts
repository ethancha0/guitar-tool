import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import type { Bar } from "@/features/versions/data/bars";
import { isVersionsReply, isVersionsRequest, type VersionsRequest } from "@/features/versions/data/protocol";
import { arrangeVersions, type ArrangeClient } from "./arrange";

const eighths: Bar = Array.from({ length: 8 }, (_, i) => [i * 2, 1, 3, 2]);
const EASY: Bar = [[0, 1, 3, 8], [8, 1, 3, 8]];
const SOLO: Bar = [[0, 3, 5, 4], [6, 3, 7, 2], [8, 4, 5, 8]];

const req: VersionsRequest = {
  title: null,
  artist: null,
  part: {
    tuning: [28, 33, 38, 43],
    bars: [eighths, eighths],
    grids: [0, 1].map(() => ({ slots: 16, beat: 4, perQuarter: 4 })),
    bpm: [120, 120],
    sections: [null, null],
  },
  from: 9,
  total: 40,
  levels: ["easy", "solo"],
  rated: "medium",
};

const numbered = (bars: (Bar | null)[], from = 9) =>
  bars.flatMap((notes, i) => (notes ? [{ bar: from + i, notes }] : []));

type Reply = { value?: unknown; text?: string; stop?: string } | Error;

/** A client that gives these replies in turn. */
function replying(...replies: Reply[]) {
  const stream = vi.fn((_body: unknown, _options?: unknown) => {
    const reply = replies.shift();
    return {
      finalMessage: async () => {
        if (!reply) throw new Error("asked too often");
        if (reply instanceof Error) throw reply;
        return {
          model: "claude-opus-5-6",
          stop_reason: reply.stop ?? "end_turn",
          usage: { input_tokens: 1000, output_tokens: 10_000 },
          content: [
            { type: "thinking", thinking: "", signature: "s" },
            { type: "text", text: reply.text ?? JSON.stringify(reply.value), citations: null },
          ],
        } as unknown as Anthropic.Beta.Messages.BetaMessage;
      },
    };
  });
  return { client: { beta: { messages: { stream } } } as unknown as ArrangeClient, stream };
}

const good = { easy: numbered([EASY, EASY]), solo: numbered([SOLO, SOLO]) };

describe("isVersionsRequest", () => {
  it("accepts a passage and turns away anything out of bounds", () => {
    expect(isVersionsRequest(req)).toBe(true);
    expect(isVersionsRequest(JSON.parse(JSON.stringify(req)))).toBe(true);
    const broken: unknown[] = [
      null,
      {},
      { ...req, levels: ["expert"] },
      { ...req, levels: [] },
      { ...req, from: 40 },
      { ...req, title: "x".repeat(201) },
      { ...req, part: { ...req.part, tuning: [28, 33] } },
      { ...req, part: { ...req.part, bpm: [120] } },
      { ...req, part: { ...req.part, bpm: [120, null] } },
      { ...req, part: { ...req.part, bars: [eighths, [[0, 1, 3]]] } },
      { ...req, part: { ...req.part, bars: [eighths, [[0, 1, "3", 2]]] } },
      { ...req, part: { ...req.part, grids: [{ slots: 16, beat: 4, perQuarter: 5 }, req.part.grids[1]] } },
    ];
    broken.forEach((x) => expect(isVersionsRequest(x)).toBe(false));
  });
});

describe("arrangeVersions", () => {
  it("returns good versions as they came, with what they cost", async () => {
    const { client, stream } = replying({ value: good });
    const result = await arrangeVersions(client, req);
    expect(result).toEqual({
      ok: true,
      reply: { levels: { easy: [EASY, EASY], solo: [SOLO, SOLO] }, replaced: {}, usd: (1000 * 4 + 10_000 * 20) / 1e6 },
    });
    expect(result.ok && isVersionsReply(result.reply, req.levels, 2)).toBe(true);
    expect(stream).toHaveBeenCalledTimes(1);
    const body = stream.mock.calls[0][0] as Record<string, unknown>;
    expect(body).toMatchObject({ output_config: { effort: "medium" }, fallbacks: "default" });
  });

  it("asks once more for exactly the bars that are wrong or missing", async () => {
    const bad: Bar = [[1, 1, 3, 2]];
    const { client, stream } = replying(
      { value: { easy: numbered([bad, EASY]), solo: numbered([SOLO, null]) } },
      // Bar 10 of easy was fine, so this second one is not used.
      { value: { easy: numbered([EASY, [[0, 1, 0, 16]]]), solo: numbered([null, SOLO]) } },
    );
    const result = await arrangeVersions(client, req);
    expect(result).toMatchObject({ ok: true, reply: { levels: { easy: [EASY, EASY], solo: [SOLO, SOLO] }, replaced: {} } });
    const { messages } = stream.mock.calls[1][0] as { messages: { role: string; content: unknown }[] };
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    // The first answer goes back unchanged, thinking included.
    expect(messages[1].content).toMatchObject([{ type: "thinking", signature: "s" }, { type: "text" }]);
    expect(messages[2].content).toContain("easy\n- bar 9: a note starts on slot 1, which this version does not use");
    expect(messages[2].content).toContain("solo\n- bar 10: it is missing");
  });

  it("puts a safe bar where the second answer is wrong too", async () => {
    const bad: Bar = [[0, 1, 12, 4]];
    const { client } = replying(
      { value: { easy: numbered([bad, EASY]), solo: numbered([SOLO, null]) } },
      { value: { easy: numbered([bad, null]), solo: [] } },
    );
    const result = await arrangeVersions(client, req);
    if (!result.ok) throw new Error(result.reason);
    expect(result.reply.replaced).toEqual({ easy: [0], solo: [1] });
    // By rule for easy; for solo the original.
    expect(result.reply.levels.easy![0]).toEqual([[0, 1, 3, 4], [4, 1, 3, 4], [8, 1, 3, 4], [12, 1, 3, 4]]);
    expect(result.reply.levels.solo![1]).toEqual(eighths);
  });

  it("keeps the first answer when asking again fails", async () => {
    const { client } = replying({ value: { easy: numbered([EASY, null]), solo: numbered([SOLO, SOLO]) } }, new Error("lost"));
    const result = await arrangeVersions(client, req);
    expect(result).toMatchObject({ ok: true, reply: { replaced: { easy: [1] } } });
  });

  it("does not ask again when there is no time left for it", async () => {
    let time = 0;
    const { client, stream } = replying({ value: { easy: [], solo: numbered([SOLO, SOLO]) } });
    const result = await arrangeVersions(client, req, { now: () => (time += 125_000) });
    expect(result).toMatchObject({ ok: true, reply: { replaced: { easy: [0, 1] } } });
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("tries again after an answer that is not the JSON asked for", async () => {
    const { client, stream } = replying({ text: '{"easy": [', stop: "schema_enforcement_failed" }, { value: good });
    expect(await arrangeVersions(client, req)).toMatchObject({ ok: true });
    expect(stream).toHaveBeenCalledTimes(2);
  });

  it("gives a reason, and what was spent, when there is nothing to use", async () => {
    expect(await arrangeVersions(null, req)).toEqual({ ok: false, reason: "no_key", usd: 0 });
    expect(await arrangeVersions(replying({ value: {}, stop: "refusal" }).client, req)).toMatchObject({ ok: false, reason: "refusal", usd: 0.204 });
    expect(await arrangeVersions(replying({ value: {}, stop: "max_tokens" }).client, req)).toMatchObject({ reason: "max_tokens" });
    expect(await arrangeVersions(replying({ value: { easy: [], solo: "no" } }).client, req)).toMatchObject({ reason: "invalid" });
    const slow = new Anthropic.APIUserAbortError();
    expect(await arrangeVersions(replying(slow).client, req)).toMatchObject({ ok: false, reason: "timeout", usd: 0 });
  });
});

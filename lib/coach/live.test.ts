import { describe, expect, it } from "vitest";
import type { LiveEvent, LiveRequest } from "@/features/coach/data/protocol";
import { addTurns } from "@/features/coach/data/turns";
import { LIVE_FAST_MODEL, LIVE_VISION_MODEL, liveModel, liveRequestBody, LIVE_TOOLS, spokenIn, streamLive, toolEvent, type LiveClient } from "./live";

const base: LiveRequest = {
  kind: "question",
  personality: "sensei",
  quiet: false,
  mode: "coach",
  history: [
    { role: "user", text: "teach me hammer-ons" },
    { role: "assistant", text: "Fret, then hammer. [set: Hammer @ 60 bpm ×4]" },
  ],
  words: "why does my pinky curl?",
  take: null,
  takeLines: ["Hammer @60: 8/8 hit"],
  weakSpots: [],
  exercise: null,
  tab: null,
  frames: [],
  handQuestion: false,
};
const frame = "data:image/jpeg;base64,/9j/AA==";

describe("model choice", () => {
  it("Sonnet for talk, Opus when there are frames to judge", () => {
    expect(liveModel(base)).toBe(LIVE_FAST_MODEL);
    expect(liveModel({ ...base, frames: [frame], handQuestion: true })).toBe(LIVE_VISION_MODEL);
    expect(liveModel({ ...base, kind: "take", take: { posture: { habits: [{}] } }, frames: [frame] })).toBe(LIVE_VISION_MODEL);
    expect(liveModel({ ...base, kind: "take", take: { posture: { habits: [] } }, frames: [frame] })).toBe(LIVE_FAST_MODEL);
  });
});

describe("request body", () => {
  it("keeps the cached prefix stable and puts frames before the turn's data", () => {
    const a = liveRequestBody({ ...base, frames: [frame], handQuestion: true });
    const b = liveRequestBody({ ...base, words: "something else", takeLines: ["x", "y"] });
    expect(a.system).toEqual(b.system);
    expect(JSON.stringify(a.tools)).toBe(JSON.stringify(b.tools));
    expect(a.messages.slice(0, 4)).toEqual(b.messages.slice(0, 4));
    expect(a.tool_choice).toEqual({ type: "auto" });
    const last = a.messages[a.messages.length - 1].content as Array<{ type: string }>;
    expect(last.map((c) => c.type)).toEqual(["text", "image", "text"]);
    expect(a.output_config).toEqual({ effort: "medium" });
    expect(b.output_config).toEqual({ effort: "low" });
    expect(a.tools!.every((t) => (t as { strict?: boolean }).strict === true)).toBe(true);
  });
});

describe("prompt caching", () => {
  /** Everything up to each cache mark, as text: the API can reuse one only if it's identical. */
  function prefixes(req: LiveRequest): string[] {
    const b = liveRequestBody(req);
    const blocks = [
      ...b.tools!.map((t) => ({ who: "tool", c: t as object })),
      ...(b.system as unknown as object[]).map((c) => ({ who: "system", c })),
      ...b.messages.flatMap((m) => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content ?? [])).map((c) => ({ who: m.role, c: c as object }))),
    ];
    const out: string[] = [];
    let sofar = "";
    for (const { who, c } of blocks) {
      const { cache_control, ...rest } = c as { cache_control?: unknown };
      sofar += JSON.stringify([who, rest]);
      if (cache_control) out.push(sofar);
    }
    return out;
  }
  /** What the next request holds up to every block, marked or not. */
  const whole = (req: LiveRequest) => prefixes({ ...req }).at(-1)!;

  it("each request starts with what the one before it cached", () => {
    let history: LiveRequest["history"] = [];
    let last: string | null = null;
    let misses = 0;
    for (let i = 0; i < 40; i++) {
      const now = whole({ ...base, history, words: `question ${i}`, takeLines: [`take ${i}`] });
      if (last !== null && !now.startsWith(last)) misses++;
      last = now;
      history = addTurns(history, { role: "user", text: `q${i}` }, { role: "assistant", text: `a${i}` });
    }
    // Only when old turns are dropped, every sixth turn or so once it's full.
    expect(misses).toBeLessThanOrEqual(5);
    expect(misses).toBeGreaterThan(0);
  });

  it("the song's plan is cached, how the last take went isn't", () => {
    const song = { ...base, mode: "tab" as const, plan: { goal: "Whole song" } };
    expect(prefixes(song).join()).toContain("Whole song");
    expect(prefixes({ ...song, goalProgress: "2 of 3" })).toEqual(prefixes(song));
    expect(JSON.stringify(liveRequestBody({ ...song, goalProgress: "2 of 3" }).messages.at(-1))).toContain("2 of 3");
  });

  it("never marks this turn's data", () => {
    const m = liveRequestBody(base).messages;
    expect(JSON.stringify(m[m.length - 1])).not.toContain("cache_control");
    expect(prefixes(base)).toHaveLength(2);
    expect(prefixes({ ...base, history: [] })).toHaveLength(2);
  });
});

describe("tool calls", () => {
  it("turns a valid exercise into an event and drops a bad one", () => {
    const ev = toolEvent("set_exercise", { label: "Hammer", bpm: 60, reps: 4, beatsPerBar: 4, notes: [{ string: 3, fret: 2, beat: 0, beats: 1, technique: "pluck" }] });
    expect(ev).toMatchObject({ type: "exercise", exercise: { bpm: 60, reps: 4 } });
    expect(toolEvent("set_exercise", { bpm: 60, notes: [] })).toBeNull();
    expect(toolEvent("set_section", { fromBar: 9, toBar: 12, speedPercent: 70 })).toEqual({ type: "section", section: { fromBar: 9, toBar: 12, speedPercent: 70 } });
    expect(toolEvent("show_hand_guide", { string: 2, fret: 5 })).toEqual({ type: "guide", guide: { string: 2, fret: 5 } });
    expect(toolEvent("rm_rf", {})).toBeNull();
    expect(toolEvent("set_goal", { parts: ["Chorus 1", 3], speedPercent: 75, by: "2027-02-01" })).toEqual({ type: "goal", parts: ["Chorus 1"], speedPercent: 75, by: "2027-02-01" });
    expect(toolEvent("set_goal", { parts: [], speedPercent: 75, by: "next Friday" })).toBeNull();
    expect(toolEvent("set_goal", { parts: [], speedPercent: 60, by: "2027-02-01" })).toBeNull();
  });
});

function fakeClient(events: unknown[], final: { stop_reason: string; content: unknown[] }): LiveClient {
  return {
    beta: {
      messages: {
        stream: () =>
          Object.assign(
            (async function* () {
              for (const e of events) yield e as never;
            })(),
            { finalMessage: async () => final as never },
          ),
      },
    },
  };
}

describe("what the coach says with a tool", () => {
  it("every tool must carry words, and they come first", () => {
    for (const t of LIVE_TOOLS) {
      const schema = t.input_schema as unknown as { required: string[]; properties: object };
      expect(schema.required[0]).toBe("say");
      expect(Object.keys(schema.properties)[0]).toBe("say");
    }
  });
  it("waits for the whole sentence", () => {
    expect(spokenIn('{"say": "Clean. Fas')).toBeNull();
    expect(spokenIn('{"say": "Clean. Faster."')).toBe("Clean. Faster.");
    expect(spokenIn('{"say": "", "bpm": 6')).toBeNull();
    expect(spokenIn('{"label": "x", "say": "no"')).toBeNull();
  });
  it("replay without a usable note picks the worst one", () => {
    expect(toolEvent("replay_take", { noteId: -1 })).toEqual({ type: "replay", noteId: null });
    expect(toolEvent("play_example", {})).toEqual({ type: "example" });
  });
});

describe("streamLive", () => {
  it("streams text, then the tool event, then done", async () => {
    const client = fakeClient(
      [
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Clean. " } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Again at 80." } },
      ],
      {
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "Clean. Again at 80." },
          { type: "tool_use", name: "set_exercise", input: { label: "x", bpm: 80, reps: 4, beatsPerBar: 4, notes: [{ string: 1, fret: 0, beat: 0, beats: 1, technique: "pluck" }] } },
        ],
      },
    );
    const out: LiveEvent[] = [];
    for await (const e of streamLive(client, base)) out.push(e);
    expect(out.map((e) => e.type)).toEqual(["text", "text", "exercise", "done"]);
  });

  it("says the speech is complete before the exercise, and saves the cost last", async () => {
    const order: string[] = [];
    const client = fakeClient(
      [
        { type: "content_block_stop", index: 0 },
        { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Clean. Faster." } },
        { type: "content_block_stop", index: 1 },
        { type: "content_block_stop", index: 2 },
      ],
      { stop_reason: "tool_use", content: [{ type: "tool_use", name: "show_hand_guide", input: { string: 2, fret: 5 } }] },
    );
    for await (const e of streamLive(client, base, undefined, async () => void order.push("cost"))) order.push(e.type);
    expect(order).toEqual(["text", "text_end", "guide", "done", "cost"]);
  });

  it("words that come with a tool are spoken before the tool is finished, and only once", async () => {
    const json = (i: number, partial_json: string) => ({ type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json } });
    const client = fakeClient(
      [
        { type: "content_block_start", index: 1 },
        json(1, '{"say": "Your G is \\"sharp\\'),
        json(1, '". Fret 3."'),
        json(1, ', "noteId": 1}'),
        { type: "content_block_stop", index: 1 },
        { type: "content_block_start", index: 2 },
        json(2, '{"say": "Same again.", "string": 2, "fret": 5}'),
      ],
      { stop_reason: "tool_use", content: [{ type: "tool_use", name: "replay_take", input: { say: "x", noteId: 1 } }, { type: "tool_use", name: "show_hand_guide", input: { say: "y", string: 2, fret: 5 } }] },
    );
    const out: LiveEvent[] = [];
    for await (const e of streamLive(client, base)) out.push(e);
    expect(out.slice(0, 2)).toEqual([{ type: "text", delta: 'Your G is "sharp". Fret 3.' }, { type: "text_end" }]);
    expect(out.map((e) => e.type)).toEqual(["text", "text_end", "replay", "guide", "done"]);
    expect(out[2]).toEqual({ type: "replay", noteId: 1 });
  });

  it("no key or a refusal gives an error, never a throw", async () => {
    const out: LiveEvent[] = [];
    for await (const e of streamLive(null, base)) out.push(e);
    expect(out).toEqual([{ type: "error", message: "The coach can't answer right now." }]);
    const refused: LiveEvent[] = [];
    for await (const e of streamLive(fakeClient([], { stop_reason: "refusal", content: [] }), base)) refused.push(e);
    expect(refused[0].type).toBe("error");
  });
});

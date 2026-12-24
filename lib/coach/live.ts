/**
 * The voice coach's calls to Claude. Server only: the key stays in
 * `ANTHROPIC_API_KEY`, never in the browser.
 *
 * Models: Sonnet for everything conversational (takes, questions, teaching);
 * Opus when camera frames have to be judged (hand questions, or a take that
 * flagged a posture habit), and for the end-of-session review.
 *
 * Replies stream: the route forwards text as it comes so the browser can speak
 * the first sentence about a second in. Exercises, sections and hand guides
 * arrive as strict tool calls and are sent once their block is complete.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { EXERCISE_SCHEMA, parseExercise } from "@/features/coach/data/exercise";
import type { LiveEvent, LiveRequest } from "@/features/coach/data/protocol";
import { JPEG_PREFIX } from "@/features/coach/data/protocol";
import { HAND_CHECKS } from "@/features/coach/data/posture";
import { isDay } from "@/features/coach/data/songPlan";
import { liveSystem } from "./livePrompts";
import { claudeCostUsd, type ClaudeUsage } from "./pricing";

if (typeof window !== "undefined") {
  throw new Error("lib/coach/live.ts is server-only");
}

// Measured with scripts/coach-replies: 36 of 36 replies within the rules and words ready
// in 1.1 s, against 10 of 16 and 2.2 s for Sonnet 5.5, at the same price.
export const LIVE_FAST_MODEL = "claude-sonnet-5-6";
export const LIVE_VISION_MODEL = "claude-opus-5-5";
export const REVIEW_MODEL = "claude-opus-5-5";
export const LIVE_TIMEOUT_MS = 30_000;

const UNAVAILABLE = "The coach can't answer right now.";

export interface LiveClient {
  beta: {
    messages: {
      stream(
        body: BetaMessageStreamParams,
        options?: { timeout?: number; signal?: AbortSignal },
      ): AsyncIterable<Anthropic.Beta.Messages.BetaRawMessageStreamEvent> & {
        finalMessage(): Promise<{ stop_reason: string | null; content: Array<{ type: string; name?: string; input?: unknown }>; model?: string; usage?: ClaudeUsage }>;
      };
    };
  };
}

/** Opus when there are frames to judge; Sonnet otherwise. */
export function liveModel(req: LiveRequest): string {
  if (!req.frames.length) return LIVE_FAST_MODEL;
  if (req.handQuestion) return LIVE_VISION_MODEL;
  const habits = (req.take as { posture?: { habits?: unknown[] } } | null)?.posture?.habits;
  return Array.isArray(habits) && habits.length > 0 ? LIVE_VISION_MODEL : LIVE_FAST_MODEL;
}

/**
 * What the coach says while doing it. Newer models send words written before a tool
 * call as hidden progress notes, so without this it sets exercises in silence. First
 * in every schema: it arrives whole while the rest is still being written.
 */
const SAY = { type: "string", description: "What you say out loud with this: one short sentence, two at most, under 25 words. The player hears it before anything happens." } as const;
const withSay = <T extends { required: readonly string[]; properties: object }>(schema: T) => ({
  ...schema,
  required: ["say", ...schema.required],
  properties: { say: SAY, ...schema.properties },
});

/** Every tool there is. */
const ALL_TOOLS = [
  {
    name: "set_exercise",
    description:
      "Set the next exercise. The app plays a click with a two-bar count-in once you finish speaking, and scores the player's take against these notes. In tab mode use set_section, unless they asked for a technique or an exercise, or one move in the bars needs practising alone.",
    input_schema: withSay(EXERCISE_SCHEMA) as unknown as Anthropic.Beta.Messages.BetaTool.InputSchema,
    strict: true,
  },
  {
    name: "set_section",
    description: "Tab mode only: choose the bars to practise and the speed, as a percent of the song's tempo.",
    input_schema: withSay({
      type: "object" as const,
      additionalProperties: false,
      required: ["fromBar", "toBar", "speedPercent"],
      properties: {
        fromBar: { type: "integer", description: "First bar, 1-based." },
        toBar: { type: "integer", description: "Last bar, inclusive. At most 4 bars after fromBar." },
        speedPercent: { type: "integer", description: "40-100." },
      },
    }),
    strict: true,
  },
  {
    name: "play_song",
    description:
      "Tab mode only: play the song's real recording, with the whole band and vocals, while they play along. Call it whenever they ask for the music, the real song, the intro, or time to join in.",
    input_schema: withSay({
      type: "object" as const,
      additionalProperties: false,
      required: ["from"],
      properties: {
        from: { type: "string", enum: ["top", "here"], description: "top = from the song's first bar; they listen and join when the bass comes in, and the app picks the bars. here = under the bars already set." },
      },
    }),
    strict: true,
  },
  {
    name: "show_hand_guide",
    description: "Draw target dots for the four fingertips on the camera view: one finger per fret, starting at this fret, on this string.",
    input_schema: withSay({
      type: "object" as const,
      additionalProperties: false,
      required: ["string", "fret"],
      properties: {
        string: { type: "integer", description: "1 = low E, 2 = A, 3 = D, 4 = G." },
        fret: { type: "integer", description: "Where the first finger goes, 1-20." },
      },
    }),
    strict: true,
  },
  {
    name: "play_example",
    description: "Play the current exercise for them on a bass sound, then count them in. New exercises are played for them automatically; call this only when they ask to hear it, or keep getting the rhythm wrong.",
    input_schema: withSay({ type: "object" as const, additionalProperties: false, required: [], properties: {} }),
    strict: true,
  },
  {
    name: "replay_take",
    description: "Play their own last take back at one note, then the same notes played right, so they hear the difference. Use it for a wrong note or timing they would not notice themselves.",
    input_schema: withSay({
      type: "object" as const,
      additionalProperties: false,
      required: ["noteId"],
      properties: { noteId: { type: "integer", description: "The note's id from take.notes; -1 picks the worst one." } },
    }),
    strict: true,
  },
  {
    name: "set_goal",
    description: "Tab mode only: save the goal when they say what they want to be able to play and by when. It replaces any goal they had.",
    input_schema: withSay({
      type: "object" as const,
      additionalProperties: false,
      required: ["parts", "speedPercent", "by"],
      properties: {
        parts: { type: "array", items: { type: "string" }, description: "Names from plan.parts, exactly. Empty = the whole song." },
        speedPercent: { type: "integer", enum: [50, 75, 100], description: "100 unless they ask for slower." },
        by: { type: "string", description: "The date as YYYY-MM-DD, after plan.today." },
      },
    }),
    strict: true,
  },
] satisfies Anthropic.Beta.Messages.BetaTool[];

/** The same tools on every call, in the same order, so the cache holds. */
export const LIVE_TOOLS = ALL_TOOLS.filter((t) => HAND_CHECKS || t.name !== "show_hand_guide");

/** Session-stable context first (cached), then earlier turns, then this turn. */
export function liveRequestBody(req: LiveRequest): BetaMessageStreamParams {
  const model = liveModel(req);
  const tab = req.tab ? { ...req.tab, section: undefined } : null;
  const stable = JSON.stringify({ mode: req.mode, level: req.level ?? null, last: req.last ?? null, weakSpots: req.weakSpots, tab, ...(req.plan ? { plan: req.plan } : null) });
  const turn = {
    kind: req.kind,
    quiet: req.quiet,
    words: req.words,
    handQuestion: req.handQuestion || undefined,
    exercise: req.exercise,
    section: req.tab?.section ?? null,
    take: req.take,
    goalProgress: req.goalProgress ?? undefined,
    earlierTakes: req.takeLines,
  };
  const content: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
  req.frames.forEach((f, i) => {
    content.push({ type: "text", text: `Camera frame ${i + 1} (${req.frameLabels?.[i] ?? (req.handQuestion ? "just now" : `keyframe: ${keyframeReason(req, i)}`)}):` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.slice(JPEG_PREFIX.length) } });
  });
  content.push({ type: "text", text: `This turn (JSON):\n${JSON.stringify(turn)}` });

  const past = [{ role: "assistant" as const, text: "Ready." }, ...req.history];

  return {
    model,
    max_tokens: 4000,
    // Two cache marks: the tools and system prompt, and everything up to the last
    // finished turn. This turn's data is never cached, since it's never sent twice.
    system: [{ type: "text", text: liveSystem(req.personality), cache_control: { type: "ephemeral" } }],
    tools: LIVE_TOOLS,
    tool_choice: { type: "auto" },
    messages: [
      { role: "user", content: `Session context (JSON):\n${stable}` },
      ...past.map((t, i) => ({
        role: t.role,
        content: i === past.length - 1 ? [{ type: "text" as const, text: t.text, cache_control: { type: "ephemeral" as const } }] : t.text,
      })),
      { role: "user", content },
    ],
    output_config: { effort: model === LIVE_VISION_MODEL && req.handQuestion ? "medium" : "low" },
    // If a model declines, the API retries on a fallback in the same stream.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
}

function keyframeReason(req: LiveRequest, i: number): string {
  const kf = (req.take as { keyframes?: Array<{ reason?: unknown }> } | null)?.keyframes?.[i]?.reason;
  return typeof kf === "string" ? kf.slice(0, 80) : "notable moment";
}

/** Turns a finished tool block into an event for the browser, or null when it doesn't hold up. */
export function toolEvent(name: string | undefined, input: unknown): LiveEvent | null {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const int = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : null);
  if (name === "set_exercise") {
    const exercise = parseExercise(input);
    return exercise ? { type: "exercise", exercise } : null;
  }
  if (name === "set_section") {
    const fromBar = int(o.fromBar);
    const toBar = int(o.toBar);
    const speed = int(o.speedPercent);
    if (fromBar === null || toBar === null || speed === null || fromBar < 1) return null;
    return { type: "section", section: { fromBar, toBar: Math.max(fromBar, toBar), speedPercent: Math.max(40, Math.min(120, speed)) } };
  }
  if (name === "play_song") return o.from === "top" || o.from === "here" ? { type: "music", top: o.from === "top" } : null;
  if (name === "show_hand_guide") {
    const string = int(o.string);
    const fret = int(o.fret);
    if (string === null || fret === null) return null;
    return { type: "guide", guide: { string: Math.max(1, Math.min(5, string)), fret: Math.max(1, Math.min(20, fret)) } };
  }
  if (name === "set_goal") {
    const speed = int(o.speedPercent);
    if (!isDay(o.by) || (speed !== 50 && speed !== 75 && speed !== 100) || !Array.isArray(o.parts)) return null;
    return { type: "goal", parts: o.parts.filter((p): p is string => typeof p === "string").slice(0, 40), speedPercent: speed, by: o.by };
  }
  if (name === "play_example") return { type: "example" };
  if (name === "replay_take") {
    const id = int(o.noteId);
    return { type: "replay", noteId: id === null || id < 0 ? null : id };
  }
  return null;
}

/** The `say` of a tool call that is still being written, once that string is complete. */
export function spokenIn(partial: string): string | null {
  const m = /^\s*\{\s*"say"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(partial);
  if (!m) return null;
  try {
    return (JSON.parse(m[1]) as string).trim() || null;
  } catch {
    return null;
  }
}

/** Streams one reply as events. Never throws. */
export async function* streamLive(client: LiveClient | null, req: LiveRequest, signal?: AbortSignal, onCost?: (usd: number) => Promise<void>): AsyncGenerator<LiveEvent> {
  if (!client) {
    yield { type: "error", message: UNAVAILABLE };
    return;
  }
  const body = liveRequestBody(req);
  try {
    const stream = client.beta.messages.stream(body, { timeout: LIVE_TIMEOUT_MS, signal });
    let spoke = false;
    /** Something was said, as text or with a tool: later tools' words would only repeat it. */
    let said = false;
    let input = "";
    for await (const ev of stream) {
      if (ev.type === "content_block_start") input = "";
      if (ev.type === "content_block_delta" && ev.delta.type === "input_json_delta" && !said) {
        input += ev.delta.partial_json;
        const words = spokenIn(input);
        if (words) {
          said = true;
          yield { type: "text", delta: words };
          yield { type: "text_end" };
        }
      }
      // Tool calls are still being written after this: speech shouldn't wait for them.
      if (ev.type === "content_block_stop" && spoke) {
        spoke = false;
        yield { type: "text_end" };
      }
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta" && ev.delta.text) {
        spoke = true;
        said ||= ev.delta.text.trim() !== "";
        yield { type: "text", delta: ev.delta.text };
      }
    }
    const final = await stream.finalMessage();
    const costUsd = claudeCostUsd(final.model ?? body.model, final.usage);
    if (final.stop_reason === "refusal") {
      await onCost?.(costUsd);
      console.warn("[coach] live reply refused");
      yield { type: "error", message: UNAVAILABLE };
      return;
    }
    for (const block of final.content) {
      if (block.type !== "tool_use") continue;
      const ev = toolEvent(block.name, block.input);
      if (ev) yield ev;
    }
    yield { type: "done", model: body.model, costUsd };
    // After the reply, so nobody waits for it, but before the stream closes: a
    // serverless host may stop the work with it.
    await onCost?.(costUsd);
  } catch (err) {
    if (!signal?.aborted) console.warn(`[coach] live call failed: ${err instanceof Error ? err.name : "unknown"}`);
    yield { type: "error", message: UNAVAILABLE };
  }
}

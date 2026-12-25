/**
 * Asks Claude for the versions of one passage and makes sure they can be
 * played: every bar is checked in code, the bars that break a rule are asked
 * for once more, and what is still wrong is replaced by a safe bar.
 *
 * Server only: the key lives in `ANTHROPIC_API_KEY`.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStreamParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { failureOf, type CallFailure } from "@/lib/coach/claude";
import { claudeCostUsd } from "@/lib/coach/pricing";
import type { Bar, Level } from "@/features/versions/data/bars";
import { ruleEasy, settleVersion } from "@/features/versions/data/easyRules";
import { isBar, type VersionsReply, type VersionsRequest } from "@/features/versions/data/protocol";
import { checkVersion, tidyVersion, type Problem } from "@/features/versions/data/rules";
import { repairPrompt, versionsPrompt, versionsSchema } from "./prompt";

if (typeof window !== "undefined") throw new Error("lib/versions/arrange.ts is server-only");

export const VERSIONS_MODEL = "claude-opus-5-6";

/** The route may run for 300 seconds; stop early enough to still answer. */
const TOTAL_MS = 280_000;
/** Asking for a whole passage again needs about this long, for a few bars less. */
const RETRY_MS = 110_000;
const REPAIR_MS = 40_000;

type Message = Anthropic.Beta.Messages.BetaMessage;

/** The slice of the SDK this uses, so tests can pass a fake. */
export interface ArrangeClient {
  beta: {
    messages: {
      stream(body: BetaMessageStreamParams, options?: { signal?: AbortSignal }): { finalMessage(): Promise<Message> };
    };
  };
}

export type ArrangeResult = { ok: true; reply: VersionsReply } | { ok: false; reason: CallFailure; usd: number };

type Asked = { ok: true; message: Message; value: Record<string, unknown> } | { ok: false; reason: CallFailure };

type Draft = (Bar | null)[];

/** One version of the answer as bars, null where one is missing or malformed. */
function readBars(value: unknown, from: number, count: number): Draft {
  const bars: Draft = Array.from({ length: count }, () => null);
  if (!Array.isArray(value)) return bars;
  for (const item of value as { bar?: unknown; notes?: unknown }[]) {
    const i = typeof item?.bar === "number" ? item.bar - from : -1;
    if (i in bars && bars[i] === null && isBar(item.notes)) bars[i] = item.notes;
  }
  return bars;
}

export async function arrangeVersions(
  client: ArrangeClient | null,
  req: VersionsRequest,
  { signal, now = Date.now }: { signal?: AbortSignal; now?: () => number } = {},
): Promise<ArrangeResult> {
  let usd = 0;
  if (!client) return { ok: false, reason: "no_key", usd };
  const deadline = now() + TOTAL_MS;
  const { part, from, levels } = req;
  const { system, user } = versionsPrompt(req);
  const messages: BetaMessageStreamParams["messages"] = [{ role: "user", content: user }];

  const ask = async (): Promise<Asked> => {
    const left = AbortSignal.timeout(Math.max(1, deadline - now()));
    let message: Message;
    try {
      message = await client.beta.messages
        .stream(
          {
            model: VERSIONS_MODEL,
            // Thinking counts too, and the answer alone can be 9,000 tokens.
            max_tokens: 64_000,
            system,
            messages,
            output_config: {
              effort: "medium",
              format: { type: "json_schema", schema: versionsSchema(levels) },
            },
            // If the model declines, the API retries on a fallback model.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          },
          { signal: signal ? AbortSignal.any([signal, left]) : left },
        )
        .finalMessage();
    } catch (err) {
      return { ok: false, reason: failureOf(err) };
    }
    usd += claudeCostUsd(message.model, message.usage);
    // Read why it stopped first: only a finished answer keeps to the schema.
    if (message.stop_reason === "refusal") return { ok: false, reason: "refusal" };
    if (message.stop_reason === "max_tokens") return { ok: false, reason: "max_tokens" };
    if (message.stop_reason !== "end_turn") return { ok: false, reason: "invalid" };
    const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).at(-1);
    try {
      const value: unknown = JSON.parse(text ?? "");
      if (typeof value === "object" && value !== null) {
        return { ok: true, message, value: value as Record<string, unknown> };
      }
    } catch {
      // Falls through: not JSON.
    }
    return { ok: false, reason: "invalid" };
  };

  let asked = await ask();
  // An answer that never fitted the schema can come out right the second time.
  if (!asked.ok && asked.reason === "invalid" && deadline - now() > RETRY_MS) asked = await ask();
  if (!asked.ok) return { ...asked, usd };

  const drafts = new Map<Level, Draft>();
  const problems = new Map<Level, Problem[]>();
  /** Takes the bars of an answer; the second time, only those that were asked for again. */
  const take = (value: Record<string, unknown>) => {
    for (const level of levels) {
      const again = problems.get(level) && new Set(problems.get(level)!.map((p) => p.bar));
      const before = drafts.get(level);
      const fresh = readBars(value[level], from, part.bars.length);
      const draft = before ? before.map((bar, i) => (again?.has(i) && fresh[i] ? fresh[i] : bar)) : fresh;
      const tidy = tidyVersion(draft.map((bar) => bar ?? []), part);
      drafts.set(level, draft.map((bar, i) => bar && tidy[i]));
    }
    for (const level of levels) {
      const draft = drafts.get(level)!;
      const missing = draft.flatMap((bar, i) => (bar ? [] : [{ bar: i, text: "it is missing" }]));
      const wrong = checkVersion(level, draft.map((bar) => bar ?? []), part);
      problems.set(level, [...missing, ...wrong].sort((a, b) => a.bar - b.bar));
    }
  };

  take(asked.value);
  if (levels.every((level) => drafts.get(level)!.every((bar) => !bar))) {
    return { ok: false, reason: "invalid", usd };
  }

  const wrong = Object.fromEntries([...problems].filter(([, list]) => list.length));
  if (Object.keys(wrong).length && deadline - now() > REPAIR_MS) {
    messages.push(
      // As it came, thinking included: the API checks that it wasn't changed.
      { role: "assistant", content: asked.message.content as Anthropic.Beta.Messages.BetaContentBlockParam[] },
      { role: "user", content: repairPrompt(wrong, from) },
    );
    const again = await ask();
    if (again.ok) take(again.value);
  }

  const easy = ruleEasy(part);
  const reply: VersionsReply = { levels: {}, replaced: {}, usd: 0 };
  for (const level of levels) {
    const { bars, replaced } = settleVersion(level, drafts.get(level)!, part, easy);
    reply.levels[level] = bars;
    if (replaced.length) reply.replaced[level] = replaced;
  }
  reply.usd = usd;
  return { ok: true, reply };
}

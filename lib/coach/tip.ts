import {
  TIP_TEXT_SCHEMA,
  isTipText,
  pickTipText,
  type AttemptReport,
  type TipDraft,
  type TipText,
} from "@/features/player/data/playAlong/report";
import { TIP_MODEL, structuredCall, type CallResult, type CoachClient } from "./claude";
import { TIP_SYSTEM } from "./prompts";

export const TIP_TIMEOUT_MS = 10_000;

/** Ask Claude to rewrite the local draft's text for this attempt. */
export async function improveTipText(
  client: CoachClient | null,
  report: AttemptReport,
  draft: TipDraft,
  signal?: AbortSignal,
): Promise<CallResult<TipText>> {
  const ids = new Set(report.patterns.map((p) => p.id));
  const result = await structuredCall(client, {
    model: TIP_MODEL,
    system: TIP_SYSTEM,
    user: JSON.stringify({ report, draft }),
    schema: TIP_TEXT_SCHEMA as unknown as Record<string, unknown>,
    effort: "low",
    maxTokens: 3000,
    timeoutMs: TIP_TIMEOUT_MS,
    guard: (x): x is TipText => isTipText(x, ids),
    signal,
  });
  return result.ok ? { ok: true, value: pickTipText(result.value) } : result;
}

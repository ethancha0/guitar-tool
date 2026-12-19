import { NextResponse } from "next/server";
import { coachClient, logFallback, structuredCall } from "@/lib/coach/claude";
import { coachAccount, recordUsage } from "@/lib/coach/access";
import { REVIEW_MODEL } from "@/lib/coach/live";
import { reviewSystem } from "@/lib/coach/livePrompts";
import { claudeCostUsd } from "@/lib/coach/pricing";
import { requireUser } from "@/lib/supabase/requireUser";
import { isReviewReply, isReviewRequest, REVIEW_SCHEMA } from "@/features/coach/data/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 128 * 1024;

/**
 * End of a voice-coach session: Opus reads every take's line and the old
 * weak-spot notes, and returns a spoken recap and the updated notes. Any
 * failure returns `{ reply: null }`; the browser then gives its own recap and
 * keeps the old notes.
 */
export async function POST(request: Request) {
  const denied = await requireUser("Sign in to use the coach.");
  if (denied) return denied;

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Session too large." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!isReviewRequest(body)) {
    return NextResponse.json({ error: "Invalid session." }, { status: 400 });
  }

  const account = coachAccount().catch(() => null);
  const result = await structuredCall(coachClient(), {
    model: REVIEW_MODEL,
    system: reviewSystem(body.personality),
    user: `Session (JSON):\n${JSON.stringify({ ...body, personality: undefined })}`,
    schema: REVIEW_SCHEMA as unknown as Record<string, unknown>,
    effort: "medium",
    maxTokens: 8000,
    timeoutMs: 45_000,
    guard: isReviewReply,
    signal: request.signal,
    onUsage: async (model, usage) => recordUsage(await account, "claude", claudeCostUsd(model, usage)),
  });
  if (!result.ok) {
    logFallback("review", result.reason);
    return NextResponse.json({ reply: null });
  }
  return NextResponse.json({ reply: result.value });
}

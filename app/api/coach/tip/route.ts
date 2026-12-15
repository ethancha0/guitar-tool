import { NextResponse } from "next/server";
import { coachClient, logFallback } from "@/lib/coach/claude";
import { improveTipText } from "@/lib/coach/tip";
import { requireUser } from "@/lib/supabase/requireUser";
import { isAttemptReport, isTipDraft } from "@/features/player/data/playAlong/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A report is a few KB; anything far bigger is not from this app. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Rewrites a quick tip's text with Claude. The browser sends its local tip as
 * the draft and keeps that tip's focus and buttons: only text comes back, so a
 * reply can never change what a button does. Any failure returns
 * `{ text: null, source: "local" }` and the local tip stays.
 */
export async function POST(request: Request) {
  const denied = await requireUser("Sign in to use the coach.");
  if (denied) return denied;

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Report too large." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const { report, draft } = (body ?? {}) as { report?: unknown; draft?: unknown };
  if (!isAttemptReport(report)) {
    return NextResponse.json({ error: "Invalid report." }, { status: 400 });
  }
  const ids = new Set(report.patterns.map((p) => p.id));
  if (!isTipDraft(draft, ids)) {
    return NextResponse.json({ error: "Invalid draft." }, { status: 400 });
  }

  const result = await improveTipText(coachClient(), report, draft, request.signal);
  if (!result.ok) {
    logFallback("tip", result.reason);
    return NextResponse.json({ text: null, source: "local" });
  }
  return NextResponse.json({ text: result.value, source: "claude" });
}

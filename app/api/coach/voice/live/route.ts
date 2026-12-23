import { NextResponse } from "next/server";
import { coachAccount, monthlyCapUsd, monthSpentUsd, recordUsage } from "@/lib/coach/access";
import { createLiveSession, liveSessionConfig } from "@/lib/coach/openaiVoice";
import { voiceInstructions } from "@/lib/coach/livePrompts";
import { liveCostUsd } from "@/lib/coach/pricing";
import { PERSONALITIES, type Personality } from "@/features/coach/data/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SDP = 64 * 1024;
const MAX_CONTEXT = 4000;
/** Opening a session bills this much at once. */
const START_SECONDS = 15;

/**
 * Opens a live voice session for one browser: its WebRTC offer in, the answer
 * out. Only for accounts in COACH_LIVE_USERS, and only under the monthly cap.
 */
export async function POST(request: Request) {
  const account = await coachAccount();
  if (!account?.openaiAllowed) return NextResponse.json({ error: "Live mode isn't on for this account." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { sdp?: unknown; personality?: unknown; context?: unknown } | null;
  if (typeof body?.sdp !== "string" || !body.sdp.startsWith("v=0") || body.sdp.length > MAX_SDP) {
    return NextResponse.json({ error: "Invalid offer." }, { status: 400 });
  }
  if (!PERSONALITIES.includes(body.personality as Personality)) return NextResponse.json({ error: "Invalid personality." }, { status: 400 });
  const context = typeof body.context === "string" ? body.context.slice(0, MAX_CONTEXT) : "";

  const cap = monthlyCapUsd();
  const spent = await monthSpentUsd(account);
  if (spent === null) {
    return NextResponse.json({ error: "Live mode needs the coach_usage table. Run supabase/schema.sql first." }, { status: 503 });
  }
  if (spent >= cap) return NextResponse.json({ error: `This month's $${cap} limit is used up.` }, { status: 402 });

  const made = await createLiveSession(body.sdp, liveSessionConfig(voiceInstructions(body.personality as Personality), context));
  if (!made.ok) return NextResponse.json({ error: "The live voice couldn't start." }, { status: 502 });
  await recordUsage(account, "live", liveCostUsd(START_SECONDS), { seconds: START_SECONDS, ref: made.id });
  return NextResponse.json({ id: made.id, sdp: made.sdp, leftUsd: Math.max(0, cap - spent), startSeconds: START_SECONDS });
}

/** The browser reports minutes as they pass, so a closed tab loses at most one report. */
export async function PATCH(request: Request) {
  const account = await coachAccount();
  if (!account?.openaiAllowed) return NextResponse.json({ error: "Not available." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { id?: unknown; seconds?: unknown } | null;
  // Whole seconds: the column is an integer.
  const seconds = Math.round(Number(body?.seconds));
  if (typeof body?.id !== "string" || body.id.length > 200 || !(seconds > 0) || seconds > 3600) {
    return NextResponse.json({ error: "Invalid report." }, { status: 400 });
  }
  await recordUsage(account, "live", liveCostUsd(seconds), { seconds, ref: body.id });
  const spent = await monthSpentUsd(account);
  return NextResponse.json({ leftUsd: spent === null ? 0 : Math.max(0, monthlyCapUsd() - spent) });
}

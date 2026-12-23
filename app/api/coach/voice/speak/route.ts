import { NextResponse } from "next/server";
import { coachAccount, monthlyCapUsd, monthSpentUsd, recordUsage } from "@/lib/coach/access";
import { readAloud } from "@/lib/coach/openaiVoice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TEXT = 600;

/** One sentence of a quiet-mode reply, read aloud. Any failure: the browser's own voice takes over. */
export async function POST(request: Request) {
  const account = await coachAccount();
  if (!account?.openaiAllowed) return NextResponse.json({ error: "Not available." }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > MAX_TEXT) return NextResponse.json({ error: "Invalid text." }, { status: 400 });
  const spent = await monthSpentUsd(account);
  if (spent === null || spent >= monthlyCapUsd()) return NextResponse.json({ error: "Monthly limit reached." }, { status: 402 });
  const audio = readAloud(text, (usd) => recordUsage(account, "voice", usd), request.signal);
  return new Response(audio, { headers: { "Content-Type": "audio/pcm", "Cache-Control": "no-store" } });
}

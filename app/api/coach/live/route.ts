import { NextResponse } from "next/server";
import { coachClient } from "@/lib/coach/claude";
import { streamLive, type LiveClient } from "@/lib/coach/live";
import { coachAccount, recordUsage } from "@/lib/coach/access";
import { requireUser } from "@/lib/supabase/requireUser";
import { isLiveRequest, MAX_LIVE_BODY } from "@/features/coach/data/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The voice coach: one reply to a take or a question, streamed as server-sent
 * events (`data: {"type":"text","delta":…}`, then any `exercise`, `section` or
 * `guide`, then `done` or `error`). See docs/ai-coach.md.
 */
export async function POST(request: Request) {
  const denied = await requireUser("Sign in to use the coach.");
  if (denied) return denied;

  const raw = await request.text();
  if (raw.length > MAX_LIVE_BODY) {
    return NextResponse.json({ error: "Request too large." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!isLiveRequest(body)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const account = coachAccount().catch(() => null);
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();
  const events = streamLive(coachClient() as LiveClient | null, body, abort.signal, async (usd) => recordUsage(await account, "claude", usd));
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await events.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

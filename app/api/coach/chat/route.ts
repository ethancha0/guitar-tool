import { NextResponse } from "next/server";
import { streamChat, type ChatClient } from "@/lib/coach/chat";
import { coachClient } from "@/lib/coach/claude";
import { requireUser } from "@/lib/supabase/requireUser";
import { CHAT_SIGN_IN, isChatRequest } from "@/features/player/data/playAlong/chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The report (≤ 64 KB) plus up to 41 turns. */
const MAX_BODY_BYTES = 256 * 1024;

/**
 * "Ask the coach": streams one reply as server-sent events, each
 * `data: {"type":"text","delta":…}`, then `done` or `error`. Text only; no
 * tools, so a reply can't change anything in the player.
 */
export async function POST(request: Request) {
  const denied = await requireUser(CHAT_SIGN_IN);
  if (denied) return denied;

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Chat too long." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!isChatRequest(body)) {
    return NextResponse.json({ error: "Invalid chat." }, { status: 400 });
  }

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();
  const events = streamChat(coachClient() as ChatClient | null, body, abort.signal);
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

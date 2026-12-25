import { NextResponse } from "next/server";
import { coachAccount, monthSpentUsd, monthlyCapUsd, recordUsage } from "@/lib/coach/access";
import { coachClient } from "@/lib/coach/claude";
import { requireUser } from "@/lib/supabase/requireUser";
import { arrangeVersions, type ArrangeClient } from "@/lib/versions/arrange";
import { isVersionsRequest, type VersionsFailure } from "@/features/versions/data/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A passage takes Claude one to three minutes. */
export const maxDuration = 300;

const MAX_BODY_BYTES = 128 * 1024;
const KEEP_ALIVE_MS = 10_000;

const failed = (reason: VersionsFailure, status: number) => NextResponse.json({ reason }, { status });

/**
 * Easy, medium, hard and solo versions of one passage of a bass tab. The
 * browser asks for a song passage by passage, so it can show how far it is and
 * keep what is done when one fails.
 *
 * Answers with a `VersionsReply`, or `{ reason, usd }` where Claude had none.
 * Both come with status 200, because the answer starts before it is known.
 */
export async function POST(request: Request) {
  if (await requireUser()) return failed("signed_out", 401);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Passage too large." }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!isVersionsRequest(body)) return NextResponse.json({ error: "Invalid passage." }, { status: 400 });
  const passage = body;

  const client = coachClient() as ArrangeClient | null;
  if (!client) return failed("no_key", 503);

  const account = await coachAccount().catch(() => null);
  const spent = account ? await monthSpentUsd(account) : null;
  if (spent !== null && spent >= monthlyCapUsd()) return failed("limit", 402);

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());
  const encoder = new TextEncoder();
  let alive: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // Safari gives up on a connection that is silent for a minute. JSON may
      // start with spaces, so these change nothing in the answer.
      alive = setInterval(() => controller.enqueue(encoder.encode(" ")), KEEP_ALIVE_MS);
      const answer = await arrange(client, passage, abort.signal, account);
      clearInterval(alive);
      if (abort.signal.aborted) return;
      controller.enqueue(encoder.encode(JSON.stringify(answer)));
      controller.close();
    },
    cancel() {
      clearInterval(alive);
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

async function arrange(
  client: ArrangeClient,
  passage: Parameters<typeof arrangeVersions>[1],
  signal: AbortSignal,
  account: Awaited<ReturnType<typeof coachAccount>>,
) {
  try {
    const result = await arrangeVersions(client, passage, { signal });
    await recordUsage(account, "claude", result.ok ? result.reply.usd : result.usd);
    if (result.ok) return result.reply;
    console.warn(`[versions] no versions: ${result.reason}`);
    return { reason: publicReason(result.reason), usd: result.usd };
  } catch (err) {
    console.error("[versions] failed", err);
    return { reason: "failed" satisfies VersionsFailure, usd: 0 };
  }
}

/** What the browser is told: only the reasons it can say something useful about. */
function publicReason(reason: string): VersionsFailure {
  return reason === "timeout" || reason === "refusal" || reason === "rate_limited" ? reason : "failed";
}

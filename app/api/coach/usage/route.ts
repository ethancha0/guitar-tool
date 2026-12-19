import { NextResponse } from "next/server";
import { coachAccount, monthlyCapUsd, monthSpentUsd } from "@/lib/coach/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What the coach page needs to know: may this account go live, and what the month has cost. */
export async function GET() {
  const account = await coachAccount();
  const spent = account ? await monthSpentUsd(account) : null;
  return NextResponse.json({ liveAllowed: account?.openaiAllowed ?? false, monthUsd: spent, capUsd: monthlyCapUsd() });
}

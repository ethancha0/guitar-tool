/**
 * Who may use the coach's paid OpenAI voices, and how much is left this month.
 * Server only. The live voice bills by the minute, so it is closed unless
 * `COACH_LIVE_USERS` names the signed-in account, and it refuses to start when
 * this month's spending can't be read: an unknown total is not a zero one.
 */

import { createClient } from "@/lib/supabase/server";

if (typeof window !== "undefined") throw new Error("lib/coach/access.ts is server-only");

export type UsageKind = "live" | "voice" | "claude";

/** Emails or user ids, separated by commas. */
export function isAllowed(list: string | undefined, user: { id: string; email?: string | null } | null): boolean {
  if (!user) return false;
  const names = (list ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return names.includes(user.id.toLowerCase()) || (!!user.email && names.includes(user.email.toLowerCase()));
}

export function monthlyCapUsd(raw = process.env.COACH_MONTHLY_CAP_USD): number {
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= 0 ? n : 30;
}

export function monthStart(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

type Client = Awaited<ReturnType<typeof createClient>>;
export interface CoachAccount {
  supabase: Client;
  userId: string;
  /** The live voice and the natural quiet-mode voice. */
  openaiAllowed: boolean;
}

/** The signed-in account, or null. */
export async function coachAccount(): Promise<CoachAccount | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  return {
    supabase,
    userId: data.user.id,
    openaiAllowed: !!process.env.OPENAI_API_KEY && isAllowed(process.env.COACH_LIVE_USERS, data.user),
  };
}

/** Spent since the 1st, or null when it can't be read (the table may not exist yet). */
export async function monthSpentUsd(a: CoachAccount): Promise<number | null> {
  const { data, error } = await a.supabase
    .from("coach_usage")
    .select("cost_usd")
    .eq("user_id", a.userId)
    .gte("created_at", monthStart())
    .limit(10_000);
  if (error) return null;
  return (data ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
}

/** Adds to the meter. A failure is logged, never thrown: it must not break a reply. */
export async function recordUsage(a: CoachAccount | null, kind: UsageKind, costUsd: number, extra: { seconds?: number; ref?: string } = {}): Promise<void> {
  if (!a || !(costUsd > 0)) return;
  const { error } = await a.supabase
    .from("coach_usage")
    .insert({ user_id: a.userId, kind, cost_usd: costUsd, seconds: extra.seconds ?? null, ref: extra.ref ?? null })
    .then((r) => r, (err: unknown) => ({ error: err }));
  if (error) console.warn("[coach] usage not recorded (has supabase/schema.sql been run?)");
}

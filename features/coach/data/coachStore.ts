"use client";

/**
 * Where the coach keeps things between visits.
 *
 *  - Setup (fret calibration, clean reference notes, personality): this device
 *    only, since it describes this camera and this bass.
 *  - Weak spots, sessions and takes: this device, and the `coach_*` tables in
 *    Supabase when signed in. A failed account read or write only warns once:
 *    the tables may not exist yet (run the coach part of supabase/schema.sql).
 *
 * Only numbers and words are stored. Raw audio and video never are.
 */

import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { Exercise } from "./exercise";
import type { FretCalibration } from "./posture";
import { isWeakSpot, LEVELS, PERSONALITIES, type LastLesson, type Level, type Personality, type WeakSpot } from "./protocol";
import type { SoundReference } from "./soundDescriptors";
import { MAX_WEAK_SPOTS } from "./weakSpots";

const SETUP_KEY = "learn-bass.coach-setup";
const SPOTS_KEY = "learn-bass.coach-weak-spots";
const LAST_KEY = "learn-bass.coach-last-lesson";

export interface CoachSetup {
  fret: FretCalibration | null;
  reference: SoundReference;
  personality: Personality;
  /** One word after each take instead of an answer. */
  verdictOnly: boolean;
  /** The player hears the coach on headphones, so the mic can't. */
  headphones: boolean;
  /** The microphone for live mode; empty picks one that isn't the bass. */
  voiceMicId: string;
  /** A soft thud on a wrong or missed note, while playing. */
  slipSound: boolean;
  /** No automatic count-in: the coach waits until they play, or say go. */
  onCue: boolean;
  /** The song's recording plays under the take. */
  music: boolean;
  cameraOn: boolean;
  level: Level | null;
  /** Setup was finished once; later sessions skip it. */
  done: boolean;
}

export const DEFAULT_SETUP: CoachSetup = { fret: null, reference: {}, personality: "friend", verdictOnly: false, headphones: false, voiceMicId: "", slipSound: false, onCue: false, music: false, cameraOn: true, level: null, done: false };

const isPoint = (p: unknown): p is { x: number; y: number } =>
  !!p && typeof p === "object" && typeof (p as { x: unknown }).x === "number" && typeof (p as { y: unknown }).y === "number";

export function loadSetup(): CoachSetup {
  if (typeof window === "undefined") return DEFAULT_SETUP;
  try {
    const raw = JSON.parse(window.localStorage.getItem(SETUP_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return DEFAULT_SETUP;
    const fret =
      raw.fret && isPoint(raw.fret.nut) && isPoint(raw.fret.twelfth) && typeof raw.fret.width === "number" ? (raw.fret as FretCalibration) : null;
    const reference: SoundReference = {};
    if (raw.reference && typeof raw.reference === "object") {
      for (const [k, v] of Object.entries(raw.reference)) {
        const r = v as Record<string, unknown>;
        if (typeof r?.attackDb === "number" && typeof r.hfRatio === "number" && typeof r.sustainSec === "number") {
          reference[Number(k)] = { attackDb: r.attackDb, hfRatio: r.hfRatio, sustainSec: r.sustainSec, collapseDb: typeof r.collapseDb === "number" ? r.collapseDb : undefined, count: Number(r.count) || 1 };
        }
      }
    }
    return {
      fret,
      reference,
      personality: PERSONALITIES.includes(raw.personality) ? raw.personality : DEFAULT_SETUP.personality,
      // `quiet` was its name before live mode took the word.
      verdictOnly: (raw.verdictOnly ?? raw.quiet) === true,
      headphones: raw.headphones === true,
      voiceMicId: typeof raw.voiceMicId === "string" ? raw.voiceMicId : "",
      slipSound: raw.slipSound === true,
      onCue: raw.onCue === true,
      music: raw.music === true,
      cameraOn: raw.cameraOn !== false,
      level: LEVELS.includes(raw.level) ? raw.level : null,
      done: raw.done === true,
    };
  } catch {
    return DEFAULT_SETUP;
  }
}

export function saveSetup(s: CoachSetup): void {
  try {
    window.localStorage.setItem(SETUP_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: setup is just asked again next time */
  }
}

/** How the last lesson on this device ended, for picking up from there. */
export function loadLastLesson(now: number): LastLesson | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(LAST_KEY) ?? "null");
    if (typeof raw?.at !== "number" || typeof raw.recap !== "string") return null;
    return {
      daysAgo: Math.max(0, Math.round((now - raw.at) / 86_400_000)),
      recap: raw.recap.slice(0, 400),
      exercise: typeof raw.exercise === "string" ? raw.exercise.slice(0, 120) : null,
    };
  } catch {
    return null;
  }
}

export function saveLastLesson(last: { at: number; recap: string; exercise: string | null }): void {
  try {
    window.localStorage.setItem(LAST_KEY, JSON.stringify(last));
  } catch {
    /* storage blocked: the next lesson starts without it */
  }
}

/** Takes before an unfinished lesson says more than the review of the one before it. */
const TAKES_TO_REPLACE = 3;

/**
 * Kept after every take, for a lesson that ends with a closed tab. Opening the coach for a
 * take or two must not wipe the reviewed recap of the last real lesson.
 */
export function saveLessonSoFar(last: { at: number; recap: string; exercise: string | null }, takes: number): void {
  try {
    const old = JSON.parse(window.localStorage.getItem(LAST_KEY) ?? "null");
    if (takes < TAKES_TO_REPLACE && typeof old?.recap === "string" && old.reviewed !== false) return;
    window.localStorage.setItem(LAST_KEY, JSON.stringify({ ...last, reviewed: false }));
  } catch {
    saveLastLesson(last);
  }
}

let warned = false;
function warnOnce(what: string, err: unknown) {
  if (warned) return;
  warned = true;
  console.warn(`[coach] ${what} (has the coach part of supabase/schema.sql been run?)`, err);
}

async function signedIn() {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ? { supabase, userId: data.user.id } : null;
}

function readLocalSpots(): WeakSpot[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SPOTS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isWeakSpot) : [];
  } catch {
    return [];
  }
}

/** Every weak spot: the account's when signed in, else this device's. */
export async function loadWeakSpots(): Promise<WeakSpot[]> {
  const local = readLocalSpots();
  try {
    const acct = await signedIn();
    if (!acct) return local;
    const { data, error } = await acct.supabase
      .from("coach_weak_spots")
      .select("skill, issue, tab_id, times_seen, last_seen_at, resolved")
      .order("last_seen_at", { ascending: false })
      .limit(MAX_WEAK_SPOTS);
    if (error) throw error;
    const remote = (data ?? [])
      .map((r) => ({
        skill: r.skill,
        issue: r.issue,
        tabId: r.tab_id,
        timesSeen: r.times_seen,
        lastSeenAt: new Date(r.last_seen_at).getTime(),
        resolved: r.resolved,
      }))
      .filter(isWeakSpot);
    return remote.length ? remote : local;
  } catch (err) {
    warnOnce("could not read weak spots", err);
    return local;
  }
}

export async function saveWeakSpots(spots: WeakSpot[]): Promise<void> {
  try {
    window.localStorage.setItem(SPOTS_KEY, JSON.stringify(spots.slice(0, MAX_WEAK_SPOTS)));
  } catch {
    /* ignore */
  }
  try {
    const acct = await signedIn();
    if (!acct) return;
    // The review returns the whole list, so the account copy is replaced.
    const del = await acct.supabase.from("coach_weak_spots").delete().eq("user_id", acct.userId);
    if (del.error) throw del.error;
    if (!spots.length) return;
    const ins = await acct.supabase.from("coach_weak_spots").insert(
      spots.map((w) => ({
        user_id: acct.userId,
        tab_id: w.tabId,
        skill: w.skill,
        issue: w.issue,
        times_seen: w.timesSeen,
        last_seen_at: new Date(w.lastSeenAt).toISOString(),
        resolved: w.resolved,
      })),
    );
    if (ins.error) throw ins.error;
  } catch (err) {
    warnOnce("could not save weak spots", err);
  }
}

export interface StoredTake {
  exercise: Exercise | null;
  barStart: number | null;
  barEnd: number | null;
  bpm: number | null;
  meanAbsMs: number | null;
  biasMs: number | null;
  missCount: number;
  extraCount: number;
  techniqueFlags: unknown;
  postureFlags: unknown;
  feedbackText: string;
}

export interface StoredSession {
  mode: "coach" | "tab";
  tabId: string | null;
  startedAt: number;
  endedAt: number;
  personality: Personality;
  recap: string;
  liveMinutes: number;
  costUsd: number;
  takes: StoredTake[];
}

/** Saves a finished session and its takes to the account. Signed out, nothing is sent. */
export async function saveSession(s: StoredSession): Promise<void> {
  try {
    const acct = await signedIn();
    if (!acct) return;
    const row = {
      user_id: acct.userId,
      mode: s.mode,
      tab_id: s.tabId,
      started_at: new Date(s.startedAt).toISOString(),
      ended_at: new Date(s.endedAt).toISOString(),
      personality: s.personality,
      recap: s.recap,
    };
    const insert = (r: object) => acct.supabase.from("coach_sessions").insert(r).select("id").single();
    let { data, error } = await insert({ ...row, live_minutes: s.liveMinutes, cost_usd: s.costUsd });
    // The two cost columns came later. Without them the session still saves.
    if (error?.code === "PGRST204" || error?.code === "42703") ({ data, error } = await insert(row));
    if (error || !data) throw error;
    const sessionId = (data as { id: string }).id;
    if (!s.takes.length) return;
    const ins = await acct.supabase.from("coach_takes").insert(
      s.takes.slice(0, 500).map((t) => ({
        session_id: sessionId,
        user_id: acct.userId,
        exercise: t.exercise,
        bar_start: t.barStart,
        bar_end: t.barEnd,
        bpm: t.bpm,
        mean_abs_ms: t.meanAbsMs,
        early_late_bias_ms: t.biasMs,
        miss_count: t.missCount,
        extra_count: t.extraCount,
        technique_flags: t.techniqueFlags,
        posture_flags: t.postureFlags,
        feedback_text: t.feedbackText.slice(0, 2000),
      })),
    );
    if (ins.error) throw ins.error;
  } catch (err) {
    warnOnce("could not save the session", err);
  }
}

"use client";

/**
 * Saved practice sessions: one graded take of a song or a drill, kept so
 * progress can be charted across days. Signed in, each session goes to the
 * `practice_sessions` table; it is also kept on this device, so sessions made
 * signed out or offline still show up.
 *
 * Only numbers are saved. The take's audio stays on the device (see
 * docs/coach.md: no audio leaves it), so `audioPath` is always null for now.
 */

import { useEffect, useState } from "react";
import type { DrillId } from "@/features/drills/data/drills";
import { DRILL_IDS } from "@/features/drills/data/drills";
import type { Grade, TakeAnalysis } from "@/features/player/data/playAlong/takeAnalysis";
import type { Level } from "@/features/versions/data/bars";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";

export interface CheckScore {
  green: number;
  yellow: number;
  red: number;
}

export interface SessionScores {
  /** Share of notes green on every check, 0..100. */
  greenPct: number;
  /** Share of notes played on time (green timing), 0..100. */
  timingPct: number;
  /** Songs: playback speed, percent of the recording. */
  speedPercent: number | null;
  timing: CheckScore & { meanOffsetMs: number; spreadMs: number };
  volume: CheckScore & { spreadDb: number | null };
  length: CheckScore & { rangOver: number; cutShort: number };
  soundReliable: boolean;
  notes: number;
  fingerGapDb: number | null;
  /** Songs: the bars the take covered. */
  bars: { from: number; to: number } | null;
  /** Songs: the title, so progress reads without the library. */
  title: string | null;
  /** Songs: the version of the tab that was played. Not there for the tab itself. */
  version?: Level;
}

/** One note, as the plan lists it: compact, for the coach and later charts. */
export interface SessionNote {
  /** When it was due, ms from the start of the take. */
  expectedMs: number;
  offsetMs: number | null;
  levelDb: number | null;
  lengthRatio: number | null;
  grade: Grade;
}

export interface PracticeSession {
  id: string;
  songId: string | null;
  drill: DrillId | null;
  bpm: number;
  scores: SessionScores;
  notes: SessionNote[];
  audioPath: string | null;
  /** Epoch ms. */
  createdAt: number;
}

export const MAX_SESSION_NOTES = 2000;
const LOCAL_KEY = "learn-bass.practice-sessions";
const LOCAL_MAX = 400;
export const PRACTICE_SESSIONS_EVENT = "learn-bass:practice-sessions-changed";

/** One decimal, and never -0, which JSON would not keep. */
const round1 = (x: number) => Math.round(x * 10) / 10 + 0;

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  // Tests and very old browsers.
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

/** A session from a graded take. Pure apart from the id and time. */
export function sessionFromAnalysis(a: TakeAnalysis, opts: {
  songId?: string | null;
  drill?: DrillId | null;
  bpm: number;
  speedPercent?: number | null;
  fingerGapDb?: number | null;
  bars?: { from: number; to: number } | null;
  title?: string | null;
  version?: Level | null;
  now?: number;
}): PracticeSession {
  const t = a.checks.timing;
  const timed = t.green + t.yellow + t.red;
  const first = a.notes[0]?.dueSec ?? 0;
  return {
    id: newId(),
    songId: opts.drill ? null : (opts.songId ?? null),
    drill: opts.drill ?? null,
    bpm: Math.max(1, Math.round(opts.bpm)),
    scores: {
      greenPct: a.greenPct,
      timingPct: timed ? Math.round((100 * t.green) / timed) : 0,
      speedPercent: opts.speedPercent ?? null,
      timing: { ...t, meanOffsetMs: a.timing.meanOffsetMs, spreadMs: a.timing.spreadMs },
      volume: { ...a.checks.volume, spreadDb: a.volume.spreadDb },
      length: { ...a.checks.length, rangOver: a.length.rangOver, cutShort: a.length.cutShort },
      soundReliable: a.soundReliable,
      notes: a.notes.length,
      fingerGapDb: opts.fingerGapDb ?? null,
      bars: opts.bars ?? null,
      title: opts.title ?? null,
      ...(opts.version && { version: opts.version }),
    },
    notes: a.notes.slice(0, MAX_SESSION_NOTES).map((n) => ({
      expectedMs: Math.round((n.dueSec - first) * 1000),
      offsetMs: n.offsetMs === null ? null : Math.round(n.offsetMs),
      levelDb: n.grades.volume === null || n.levelDb === null ? null : round1(n.levelDb),
      lengthRatio: n.grades.length === null || n.lengthRatio === null ? null : Math.round(n.lengthRatio * 100) / 100,
      grade: n.grade,
    })),
    audioPath: null,
    createdAt: opts.now ?? Date.now(),
  };
}

// --- checks on stored data ----------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Whatever is stored, back as a session, or null when it is not one. */
export function sanitizeSession(x: unknown): PracticeSession | null {
  if (!isObj(x) || typeof x.id !== "string" || !num(x.bpm) || !num(x.createdAt) || !isObj(x.scores)) return null;
  const drill = DRILL_IDS.includes(x.drill as DrillId) ? (x.drill as DrillId) : null;
  const songId = typeof x.songId === "string" ? x.songId : null;
  if ((drill === null) === (songId === null)) return null;
  const s = x.scores;
  if (!num(s.greenPct) || !isObj(s.timing) || !isObj(s.volume) || !isObj(s.length)) return null;
  return {
    id: x.id,
    songId,
    drill,
    bpm: x.bpm,
    scores: s as unknown as SessionScores,
    notes: Array.isArray(x.notes) ? (x.notes as SessionNote[]).slice(0, MAX_SESSION_NOTES) : [],
    audioPath: typeof x.audioPath === "string" ? x.audioPath : null,
    createdAt: x.createdAt,
  };
}

interface Row {
  id: string;
  song_id: string | null;
  drill: string | null;
  bpm: number;
  scores: SessionScores;
  notes: SessionNote[];
  audio_path: string | null;
  created_at: string;
}

export function fromRow(r: Row): PracticeSession | null {
  return sanitizeSession({
    id: r.id,
    songId: r.song_id,
    drill: r.drill,
    bpm: r.bpm,
    scores: r.scores,
    notes: r.notes,
    audioPath: r.audio_path,
    createdAt: new Date(r.created_at).getTime(),
  });
}

/** Account and device sessions together, oldest first, each once. */
export function mergeSessions(...lists: PracticeSession[][]): PracticeSession[] {
  const byId = new Map<string, PracticeSession>();
  for (const list of lists) for (const s of list) if (!byId.has(s.id)) byId.set(s.id, s);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
}

export interface SessionFilter {
  songId?: string;
  drill?: DrillId;
}

export function matches(s: PracticeSession, f: SessionFilter): boolean {
  if (f.songId !== undefined && s.songId !== f.songId) return false;
  if (f.drill !== undefined && s.drill !== f.drill) return false;
  return true;
}

// --- storage --------------------------------------------------------------------

function readLocal(): PracticeSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(LOCAL_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.map(sanitizeSession).filter((s): s is PracticeSession => s !== null) : [];
  } catch {
    return [];
  }
}

function writeLocal(list: PracticeSession[]): void {
  if (typeof window === "undefined") return;
  // Oldest go first; per-note detail is dropped before whole sessions are.
  let kept = list.slice(-LOCAL_MAX);
  for (let tries = 0; tries < 3; tries++) {
    try {
      window.localStorage.setItem(LOCAL_KEY, JSON.stringify(kept));
      return;
    } catch {
      kept = kept.map((s, i) => (i < kept.length - 20 ? { ...s, notes: [] } : s)).slice(-Math.floor(kept.length / 2));
    }
  }
}

function changed(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PRACTICE_SESSIONS_EVENT));
}

async function signedInClient() {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session ? { supabase, userId: session.user.id } : null;
  } catch {
    return null;
  }
}

/** Keep a session on this device, and in the account when signed in. */
export async function savePracticeSession(s: PracticeSession): Promise<void> {
  writeLocal([...readLocal(), s]);
  changed();
  const remote = await signedInClient();
  if (!remote) return;
  const { error } = await remote.supabase.from("practice_sessions").insert({
    id: s.id,
    user_id: remote.userId,
    song_id: s.songId,
    drill: s.drill,
    bpm: s.bpm,
    scores: s.scores,
    notes: s.notes,
    audio_path: s.audioPath,
    created_at: new Date(s.createdAt).toISOString(),
  });
  if (error) warnOnce("save to", error);
}

/**
 * The device copy always counts, so an account error is only a warning, said
 * once per message: the table may not exist yet on this Supabase project.
 */
const warned = new Set<string>();
function warnOnce(what: string, error: { message?: string; code?: string }): void {
  const key = `${what}:${error.code ?? error.message ?? ""}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[practiceSessions] could not ${what} the account: ${error.message ?? error.code ?? "unknown error"}`);
}

export async function listPracticeSessions(filter: SessionFilter = {}): Promise<PracticeSession[]> {
  const local = readLocal().filter((s) => matches(s, filter));
  const remote = await signedInClient();
  if (!remote) return mergeSessions(local);
  let q = remote.supabase
    .from("practice_sessions")
    .select("id, song_id, drill, bpm, scores, notes, audio_path, created_at")
    .order("created_at", { ascending: false })
    .limit(500);
  if (filter.songId !== undefined) q = q.eq("song_id", filter.songId);
  if (filter.drill !== undefined) q = q.eq("drill", filter.drill);
  const { data, error } = await q;
  if (error) {
    warnOnce("read", error);
    return mergeSessions(local);
  }
  const rows = ((data ?? []) as Row[]).map(fromRow).filter((s): s is PracticeSession => s !== null);
  return mergeSessions(rows, local);
}

/** Forget a song's sessions everywhere, when the song is deleted. */
export async function deleteSongSessions(songId: string): Promise<void> {
  writeLocal(readLocal().filter((s) => s.songId !== songId));
  changed();
  const remote = await signedInClient();
  if (!remote) return;
  const { error } = await remote.supabase.from("practice_sessions").delete().eq("song_id", songId);
  if (error) warnOnce("delete from", error);
}

/** Sessions matching `filter`, oldest first, kept current as new ones are saved. */
export function usePracticeSessions(filter: SessionFilter): { sessions: PracticeSession[]; loading: boolean } {
  const [state, setState] = useState<{ sessions: PracticeSession[]; loading: boolean }>({ sessions: [], loading: true });
  const key = `${filter.songId ?? ""}|${filter.drill ?? ""}`;
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      listPracticeSessions(filter).then((sessions) => {
        if (!cancelled) setState({ sessions, loading: false });
      });
    void load();
    window.addEventListener(PRACTICE_SESSIONS_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(PRACTICE_SESSIONS_EVENT, load);
    };
    // `key` stands for the filter's contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

"use client";

/**
 * Keeps practice time as it happens, with no start button, and reads it back for
 * the heatmap. The counting rules are in `practiceTime.ts`; see
 * docs/practice-history.md.
 *
 * Kept on this device first, so it works signed out. Signed in, each day also
 * goes to `practice_days`, one row per device, so days from a phone and a laptop
 * add up instead of overwriting each other.
 */

import { useEffect, useRef, useState } from "react";
import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import { signedInClient } from "./practiceSessions";
import {
  addSpan,
  dayOf,
  emptyLog,
  NoteTimer,
  playbackSpan,
  sanitizeDay,
  sanitizeLog,
  splitByDay,
  sumDays,
  type Days,
  type PracticeKey,
  type PracticeLog,
  type Span,
} from "./practiceTime";

const KEY = "learn-bass.practice-days";
const DEVICE_KEY = "learn-bass.device-id";
export const PRACTICE_DAYS_EVENT = "learn-bass:practice-days-changed";
/** How often time is written down, so a reload or crash loses seconds, not minutes. */
const FLUSH_MS = 5000;
/** How often the account hears about it. */
const PUSH_MS = 60 * 1000;

export function readPracticeLog(): PracticeLog {
  if (typeof window === "undefined") return emptyLog();
  try {
    return sanitizeLog(JSON.parse(window.localStorage.getItem(KEY) ?? "null"));
  } catch {
    return emptyLog();
  }
}

function deviceId(): string {
  let id = window.localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

const unsent = new Set<string>();
let lastPush = 0;

function record(spans: readonly Span[]): void {
  if (!spans.length) return;
  // Read again each time: another tab may have written since.
  let log = readPracticeLog();
  for (const s of spans) {
    log = addSpan(log, s, Date.now());
    for (const { day } of splitByDay(s.from, s.to)) unsent.add(day);
  }
  try {
    window.localStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    /* storage full or blocked: this stretch isn't kept */
  }
  window.dispatchEvent(new Event(PRACTICE_DAYS_EVENT));
}

let warned = false;
function warnOnce(what: string, message: string | undefined): void {
  if (warned) return;
  warned = true;
  // The table may not exist yet: run supabase/schema.sql. The device copy counts.
  console.warn(`[practiceLog] could not ${what} the account: ${message ?? "unknown error"}`);
}

async function push(force: boolean): Promise<void> {
  if (!unsent.size || (!force && Date.now() - lastPush < PUSH_MS)) return;
  lastPush = Date.now();
  const days = [...unsent];
  unsent.clear();
  const remote = await signedInClient();
  if (!remote) return;
  const log = readPracticeLog();
  try {
    const { error } = await remote.supabase.from("practice_days").upsert(
      days.map((day) => ({
        user_id: remote.userId,
        device_id: deviceId(),
        day,
        seconds: Object.fromEntries(Object.entries(log.days[day] ?? {}).map(([k, s]) => [k, Math.round(s)])),
        updated_at: new Date().toISOString(),
      })),
    );
    if (error) throw error;
  } catch (err) {
    days.forEach((d) => unsent.add(d));
    warnOnce("save to", (err as { message?: string } | null)?.message);
  }
}

/** Days saved by the account's other devices. */
async function otherDevices(): Promise<Days> {
  const remote = await signedInClient();
  if (!remote) return {};
  const { data, error } = await remote.supabase
    .from("practice_days")
    .select("day, seconds")
    .neq("device_id", deviceId())
    .gte("day", dayOf(Date.now() - 400 * 86400_000))
    // Newest first: the server caps how many rows it sends.
    .order("day", { ascending: false })
    .limit(5000);
  if (error) {
    warnOnce("read", error.message);
    return {};
  }
  return sumDays(...(data ?? []).map((r) => ({ [String(r.day)]: sanitizeDay(r.seconds) })));
}

/**
 * Counts practice while mounted. With the bass input live, time counts between
 * notes heard. Without it the app can't hear the player, so the song playing is
 * what counts.
 */
export function usePracticeTime(o: {
  key: PracticeKey;
  input: BassInput;
  inputLive: boolean;
  /** The song is running. Only used while no input is open. */
  playing?: boolean;
}): void {
  const { key, input, inputLive, playing = false } = o;
  const [timer] = useState(() => new NoteTimer());
  const lastTouch = useRef(0);

  // Notes heard.
  useEffect(() => {
    if (!inputLive) return;
    const off = input.onOnset(() => timer.note(key, Date.now()));
    const flush = () => {
      record(timer.take());
      void push(false);
    };
    const id = window.setInterval(flush, FLUSH_MS);
    window.addEventListener("pagehide", flush);
    return () => {
      off();
      window.clearInterval(id);
      window.removeEventListener("pagehide", flush);
      flush();
      void push(true);
    };
  }, [key, input, inputLive, timer]);

  // The song running, with no way to hear the bass.
  const byPlayback = playing && !inputLive;
  useEffect(() => {
    if (!byPlayback) return;
    let last = Date.now();
    lastTouch.current = last;
    const touch = () => {
      lastTouch.current = Date.now();
    };
    const flush = () => {
      const now = Date.now();
      const span = playbackSpan(key, last, now, lastTouch.current);
      last = now;
      if (span) record([span]);
      void push(false);
    };
    const id = window.setInterval(flush, FLUSH_MS);
    window.addEventListener("pagehide", flush);
    window.addEventListener("pointerdown", touch);
    window.addEventListener("pointermove", touch);
    window.addEventListener("keydown", touch);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("pointermove", touch);
      window.removeEventListener("keydown", touch);
      flush();
      void push(true);
    };
  }, [byPlayback, key]);
}

/** Practice counted on every device, kept current while this page is open. */
export function usePracticeDays(): { days: Days; loading: boolean } {
  const [local, setLocal] = useState<Days>({});
  const [others, setOthers] = useState<Days | null>(null);
  useEffect(() => {
    let cancelled = false;
    const read = () => setLocal(readPracticeLog().days);
    read();
    otherDevices()
      .catch((err) => {
        warnOnce("read", (err as { message?: string } | null)?.message);
        return {};
      })
      .then((d) => !cancelled && setOthers(d));
    window.addEventListener(PRACTICE_DAYS_EVENT, read);
    // Another tab practising.
    window.addEventListener("storage", read);
    return () => {
      cancelled = true;
      window.removeEventListener(PRACTICE_DAYS_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return { days: others ? sumDays(local, others) : local, loading: others === null };
}

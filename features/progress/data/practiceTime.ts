/**
 * Minutes practised per day. Pure: times go in, day totals come out. Storage and
 * React live in `practiceLog.ts`. See docs/practice-history.md.
 *
 * A stretch of practice is a span of wall-clock time with a label for what was
 * played. Spans come from notes the app heard, or from the song running when it
 * has no way to hear them.
 */

/** What was played: "song:<id>", "drill:<id>" or "coach". */
export type PracticeKey = string;
/** Seconds by what was played. */
export type DaySeconds = Record<PracticeKey, number>;
/** By local date, "2026-12-24". */
export type Days = Record<string, DaySeconds>;

export interface Span {
  key: PracticeKey;
  /** Epoch ms. */
  from: number;
  to: number;
}

export interface PracticeLog {
  days: Days;
  /**
   * Everything before this moment is counted. Two tabs open at once both report
   * the same minutes; the second one only adds what is past it.
   */
  until: number;
}

export const emptyLog = (): PracticeLog => ({ days: {}, until: 0 });

/** A day counts once this much was played. */
export const COUNTS_SEC = 5 * 60;
/** Shades, by the least seconds that earn each. The first is `COUNTS_SEC`. */
export const LEVEL_SEC = [COUNTS_SEC, 15 * 60, 30 * 60, 60 * 60] as const;

/** 0 = not enough to count, then 1 to 4, darker for longer. */
export function levelOf(seconds: number): number {
  let level = 0;
  for (const min of LEVEL_SEC) if (seconds >= min) level += 1;
  return level;
}

// --- dates -------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, "0");

/** The player's own date, not UTC's: 11 pm practice belongs to that evening. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local noon of a day, clear of any clock change. */
export function dayDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(day: string, n: number): string {
  const d = dayDate(day);
  d.setDate(d.getDate() + n);
  return dayOf(d.getTime());
}

/** Seconds of a span on each local day it touches. */
export function splitByDay(from: number, to: number): Array<{ day: string; seconds: number }> {
  const out: Array<{ day: string; seconds: number }> = [];
  for (let at = from; at < to; ) {
    const d = new Date(at);
    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const end = Math.min(to, midnight);
    out.push({ day: dayOf(at), seconds: (end - at) / 1000 });
    at = end;
  }
  return out;
}

// --- adding ------------------------------------------------------------------

/** `until` further ahead than this means the computer's clock was set back. */
const CLOCK_SLACK_MS = 5000;

/**
 * The log with a span added, leaving out any part already counted. `now` is the
 * clock as it is written: a hidden tab can report a minute late, and that must
 * not read as the clock having gone back.
 */
export function addSpan(log: PracticeLog, span: Span, now = span.to): PracticeLog {
  const until = log.until > now + CLOCK_SLACK_MS ? 0 : log.until;
  const from = Math.max(span.from, until);
  if (!(span.to > from)) return log;
  const days = { ...log.days };
  for (const { day, seconds } of splitByDay(from, span.to)) {
    const old = days[day] ?? {};
    days[day] = { ...old, [span.key]: (old[span.key] ?? 0) + seconds };
  }
  return { days, until: span.to };
}

/** A pause between notes up to this long is still practice: a rest, a page turn. */
export const NOTE_GAP_MS = 2 * 60 * 1000;

/**
 * Turns notes heard into spans. Time counts between one note and the next, so
 * silence at the end never does, and one stray note alone is nothing.
 */
export class NoteTimer {
  private last: { key: PracticeKey; at: number } | null = null;
  private open: Span[] = [];

  note(key: PracticeKey, at: number): void {
    const last = this.last;
    this.last = { key, at };
    if (!last || last.key !== key || at < last.at || at - last.at > NOTE_GAP_MS) return;
    const cur = this.open[this.open.length - 1];
    if (cur && cur.key === key && cur.to === last.at) cur.to = at;
    else if (at > last.at) this.open.push({ key, from: last.at, to: at });
  }

  /** What has built up since the last call, oldest first. */
  take(): Span[] {
    const spans = this.open;
    this.open = [];
    return spans;
  }
}

/** A timer this late means the computer slept. Hidden tabs still tick each minute. */
export const MAX_TICK_MS = 90 * 1000;
/** With no input open and the computer untouched this long, a loop was left on. */
export const UNTOUCHED_MS = 15 * 60 * 1000;

/**
 * The stretch since the last tick, for a song playing with no input open, or
 * null when it shouldn't count.
 */
export function playbackSpan(key: PracticeKey, lastTick: number, now: number, lastTouch: number): Span | null {
  if (now <= lastTick || now - lastTick > MAX_TICK_MS) return null;
  if (now - lastTouch > UNTOUCHED_MS) return null;
  return { key, from: lastTick, to: now };
}

// --- from saved takes ----------------------------------------------------------

/**
 * Day totals from takes that were saved, for days before practice time was kept.
 * A take saved both as a recording and as a graded session overlaps itself, so
 * each moment counts once.
 */
export function daysFromSpans(spans: readonly Span[]): Days {
  let log = emptyLog();
  let end = 0;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const from = Math.max(s.from, end);
    if (s.to <= from) continue;
    log = addSpan({ ...log, until: 0 }, { ...s, from });
    end = s.to;
  }
  return log.days;
}

/** Day totals added up: this device's and the account's other devices'. */
export function sumDays(...all: Days[]): Days {
  const out: Days = {};
  for (const days of all) {
    for (const [day, by] of Object.entries(days)) {
      const to = (out[day] ??= {});
      for (const [key, sec] of Object.entries(by)) to[key] = (to[key] ?? 0) + sec;
    }
  }
  return out;
}

/**
 * Two accounts of the same days: for each thing played, the longer. The takes of
 * a day are part of its counted time, so adding them would count them twice.
 */
export function longerOf(a: Days, b: Days): Days {
  const out: Days = sumDays(a);
  for (const [day, by] of Object.entries(b)) {
    const to = (out[day] ??= {});
    for (const [key, sec] of Object.entries(by)) to[key] = Math.max(to[key] ?? 0, sec);
  }
  return out;
}

// --- reading -------------------------------------------------------------------

export const totalSec = (by: DaySeconds | undefined): number =>
  Object.values(by ?? {}).reduce((s, x) => s + x, 0);

export interface Cell {
  day: string;
  seconds: number;
  level: number;
}

/** Whole weeks, Sunday first, ending with the one `today` is in. Days to come are null. */
export function weeksOf(days: Days, today: string, count: number): Array<Array<Cell | null>> {
  const start = addDays(today, -dayDate(today).getDay() - 7 * (count - 1));
  return Array.from({ length: count }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = addDays(start, w * 7 + d);
      if (day > today) return null;
      const seconds = totalSec(days[day]);
      return { day, seconds, level: levelOf(seconds) };
    }),
  );
}

export interface Summary {
  thisWeekSec: number;
  lastWeekSec: number;
  /** Days that count, of the last 30. */
  daysIn30: number;
}

export function summarize(days: Days, today: string): Summary {
  const sunday = addDays(today, -dayDate(today).getDay());
  const sum = (from: string, n: number) =>
    Array.from({ length: n }, (_, i) => totalSec(days[addDays(from, i)])).reduce((s, x) => s + x, 0);
  return {
    thisWeekSec: sum(sunday, 7),
    lastWeekSec: sum(addDays(sunday, -7), 7),
    daysIn30: Array.from({ length: 30 }, (_, i) => totalSec(days[addDays(today, -i)])).filter((s) => s >= COUNTS_SEC).length,
  };
}

/** "45 sec", "12 min", "1 h 5 min" */
export function formatPractice(seconds: number): string {
  if (seconds > 0 && seconds < 60) return `${Math.max(1, Math.floor(seconds))} sec`;
  const min = Math.floor(seconds / 60);
  const h = Math.floor(min / 60);
  if (!h) return `${min} min`;
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

// --- checks on stored data -------------------------------------------------------

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function sanitizeDay(x: unknown): DaySeconds {
  const out: DaySeconds = {};
  if (!isObj(x)) return out;
  for (const [key, sec] of Object.entries(x)) {
    if (typeof sec === "number" && Number.isFinite(sec) && sec > 0) out[key] = Math.min(sec, 86400);
  }
  return out;
}

export function sanitizeLog(x: unknown): PracticeLog {
  if (!isObj(x) || !isObj(x.days)) return emptyLog();
  const days: Days = {};
  for (const [day, by] of Object.entries(x.days)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) days[day] = sanitizeDay(by);
  }
  return { days, until: typeof x.until === "number" && Number.isFinite(x.until) ? x.until : 0 };
}

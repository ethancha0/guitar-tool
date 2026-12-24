/**
 * The rules that keep the conversation going when it's messy: when playing
 * really interrupts the coach, what happens to a turn that was cut off, how much
 * history is kept, and how long each turn took. Pure.
 */

import { MAX_TURNS, type Turn } from "./protocol";

/** This many notes this close together is playing; fewer is a hand landing on the strings. */
export const GATE_NOTES = 3;
export const GATE_WINDOW_SEC = 1.5;

/** The window never grows past this: three knocks spread over longer aren't playing. */
const GATE_WINDOW_MAX_SEC = 3;

/**
 * How close three notes must be to count as playing. Three notes a beat apart span two
 * beats, which at a beginner's tempo is longer than the plain window: quarter notes
 * under 80 bpm never got through it. So the window follows the exercise on screen.
 */
export function gateWindowSec(bpm: number | null): number {
  if (!bpm) return GATE_WINDOW_SEC;
  return Math.min(GATE_WINDOW_MAX_SEC, Math.max(GATE_WINDOW_SEC, (2 * 60) / bpm + 0.3));
}

/** While the coach talks or is about to count in, only real playing gets through. */
export class PlayGate {
  private times: number[] = [];

  /** Returns when the playing began, once it is clearly playing; else null. */
  note(time: number, windowSec = GATE_WINDOW_SEC): number | null {
    this.times = [...this.times.filter((t) => time - t <= windowSec), time];
    if (this.times.length < GATE_NOTES) return null;
    const first = this.times[0];
    this.times = [];
    return first;
  }

  reset(): void {
    this.times = [];
  }
}

/**
 * A count-in that talking cancelled. They asked something; once it's answered the
 * count-in is still owed, or the exercise sits there until they think of saying "again".
 */
export class OwedCountIn {
  private owed = false;

  /** Talking stopped a count-in that was coming, or one that was running. */
  cancelled(): void {
    this.owed = true;
  }

  /** They said stop or asked for something else, or a count-in began. */
  clear(): void {
    this.owed = false;
  }

  /** After an answer: true, once, when the count-in should come now. */
  due(o: { exercise: boolean; armed: boolean }): boolean {
    const due = this.owed && o.exercise && !o.armed;
    this.owed = false;
    return due;
  }
}

/** Fewer notes than this, on their own, is a string knocked while reaching for something. */
export const TAKE_NOTES = 3;

/** Not a take at all: no click, nothing it lines up with, and only a note or two. */
export function isBump(o: { notes: number; clicked: boolean; matched: boolean }): boolean {
  return !o.clicked && !o.matched && o.notes < TAKE_NOTES;
}

/** When the player was talking, on the same clock as the notes. Open-ended while they still are. */
export interface Talk {
  from: number;
  to: number;
}

/**
 * They began talking, or finished. A stretch stays open until they finish: closed early,
 * the rest of a sentence that reaches the bass input counts as playing. `lagSec`: words
 * show up about this long after they're said.
 */
export function trackTalk(talk: readonly Talk[], talking: boolean, now: number, lagSec: number): Talk[] {
  if (talking) return [...talk.slice(-20), { from: now - lagSec, to: Infinity }];
  return talk.map((t) => (t.to === Infinity ? { ...t, to: now } : t));
}

/** Splits off the notes heard while they talked: that was their voice in the bass input, not playing. */
export function withoutTalk<T extends { ctx: number }>(notes: readonly T[], talk: readonly Talk[]): { played: T[]; voice: number } {
  const played = notes.filter((n) => !talk.some((s) => n.ctx >= s.from && n.ctx <= s.to));
  return { played, voice: notes.length - played.length };
}

/**
 * History grows to `MAX_TURNS`, then drops to half in one go. Dropping one turn
 * at a time would change the start of every request, and nothing would be cached.
 */
export function addTurns(history: readonly Turn[], ...turns: Turn[]): Turn[] {
  const all = [...history, ...turns];
  if (all.length <= MAX_TURNS) return all;
  const kept = all.slice(-MAX_TURNS / 2);
  // It must open with the player: the request puts an assistant line before it.
  return kept[0].role === "assistant" ? kept.slice(1) : kept;
}

/** A question or take the coach is still answering. */
export interface OpenTurn {
  kind: "take" | "question";
  words: string | null;
  userLine: string;
  /** What has been shown and spoken so far. */
  heard: string;
}

export const INTERRUPTED = "(interrupted)";

/**
 * The player spoke again before the answer was finished. Nothing heard yet means
 * they paused mid-sentence, so the pieces are one question. Otherwise the turn
 * is kept, marked as cut off, so the coach knows what was said.
 */
export function cutOff(open: OpenTurn, words: string | null): { words: string | null; turns: Turn[] } {
  if (open.kind === "question" && open.words && words && !open.heard.trim()) {
    return { words: `${open.words} ${words}`.slice(-1500), turns: [] };
  }
  return {
    words,
    turns: [
      { role: "user", text: open.userLine.slice(0, 1500) || "(take)" },
      { role: "assistant", text: `${open.heard.trim()} ${INTERRUPTED}`.trim().slice(0, 1500) },
    ],
  };
}

/** How long one turn took, in ms from when the player stopped. Null: it didn't happen. */
export interface TurnTiming {
  id: number;
  kind: "take" | "question";
  firstText: number | null;
  firstSound: number | null;
  countIn: number | null;
}

/** Times one turn at a time. A mark counts once, and only while a turn is open. */
export class TurnTimer {
  private from = 0;
  private open: TurnTiming | null = null;
  private id = 0;

  start(kind: TurnTiming["kind"], at: number): void {
    this.from = at;
    this.open = { id: ++this.id, kind, firstText: null, firstSound: null, countIn: null };
  }

  /** Whatever happens next isn't an answer to that turn. */
  stop(): void {
    this.open = null;
  }

  mark(what: "firstText" | "firstSound" | "countIn", now: number): TurnTiming | null {
    const t = this.open;
    if (!t || t[what] !== null) return null;
    t[what] = Math.round(Math.max(0, now - this.from));
    const copy = { ...t };
    if (what === "countIn") this.open = null;
    return copy;
  }
}

/** The middle value, so one slow turn doesn't hide what's normal. */
export function median(values: Array<number | null>): number | null {
  const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
}

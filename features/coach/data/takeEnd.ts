/**
 * When a take is over. With the click: once every written note is settled and the last one has
 * had its time. Without it: after a silence that fits the exercise. Pure; the session hook and
 * the lab's made-up students both use it.
 */

import { beatMs, openMidi, repBeats, type Exercise } from "./exercise";
import type { NoteMatch } from "./match";
import { CLICK_TAIL_SEC } from "./pacing";
import { TAKE_SILENCE_SEC } from "./takeBuffer";
import { TAKE_NOTES } from "./turns";

/** A last note is given this much of its length at least, even if the string has gone quiet, ms. */
const HOLD_MS = 1500;
/** The last note hasn't come: they get this many beats to find it, ms at most. */
const LAST_NOTE_BEATS = 1.5;
const LAST_NOTE_MAX_MS = 2000;

/** `marks` in the order written. `sounding`: a string is still ringing. */
export function takeIsOver(o: { marks: readonly NoteMatch[]; nowMs: number; bpm: number; sounding: boolean }): boolean {
  const last = o.marks[o.marks.length - 1];
  if (!last || !o.marks.every((n) => n.final)) return false;
  const tail = CLICK_TAIL_SEC * 1000;
  const { timeMs, lengthMs } = last.expected;
  if (!last.played) return o.nowMs > timeMs + Math.max(Math.min(lengthMs, HOLD_MS) + tail, Math.min(LAST_NOTE_BEATS * beatMs(o.bpm), LAST_NOTE_MAX_MS));
  // Played late, it's held late too.
  const from = Math.max(timeMs, last.played.timeMs);
  // A long note is theirs to hold as long as it's written; let go early, there's nothing to wait for.
  return o.nowMs > from + (o.sounding ? lengthMs : Math.min(lengthMs, HOLD_MS)) + tail;
}

/** Slower than written is normal without a click. */
const OWN_TEMPO = 1.3;
const LONGEST_WAIT_SEC = 6;

/**
 * Without the click a take ends when they stop playing. How long a silence means that: longer
 * than the exercise's longest wait for the next note, or whole notes are each a take of one note.
 * Not for a knocked string or a bit of noodling, and not when the count-in is `waiting` for it.
 */
export function silenceSec(ex: Exercise | null, played: ReadonlyArray<{ midi: number | null }>, waiting = false): number {
  if (waiting || !ex || !ex.notes.length || played.length >= ex.notes.length * ex.reps) return TAKE_SILENCE_SEC;
  // Low notes are often heard an octave out.
  const first = played[0]?.midi ?? null;
  const written = openMidi(ex.notes[0].string) + ex.notes[0].fret;
  if (played.length < TAKE_NOTES && (first === null || (first - written) % 12 !== 0)) return TAKE_SILENCE_SEC;
  const beats = [...new Set(ex.notes.map((n) => n.beat))].sort((a, b) => a - b);
  if (ex.reps > 1) beats.push(repBeats(ex) + beats[0]);
  const gap = Math.max(0, ...beats.slice(1).map((b, i) => b - beats[i]));
  return Math.min(LONGEST_WAIT_SEC, Math.max(TAKE_SILENCE_SEC, (gap * beatMs(ex.bpm) * OWN_TEMPO) / 1000));
}

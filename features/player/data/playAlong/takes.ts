/**
 * A take the player can review: the sound of one stretch of playing, with the
 * notes it was scored against and how each went. Pure.
 */

import { isHit, type NoteResult } from "./playAlongSession";
import { takeCovers, takeRateAt, takeTimeAt, type TakeAudio } from "./takeRecorder";
import type { ScoredNote } from "./usePlayAlong";

export interface TakeNote {
  note: ScoredNote;
  result: NoteResult;
}

export interface Take extends TakeAudio {
  id: number;
  /** Judged notes the take covers, in playing order. */
  notes: TakeNote[];
  accuracyPct: number;
  bars: { from: number; to: number };
}

/** Takes kept in memory, about 6 MB a minute each. */
export const MAX_TAKES = 3;

/** Heard before a note, and at least this much from it on. */
const LEAD_SEC = 0.3;
const MIN_AFTER_SEC = 0.5;
const MAX_AFTER_SEC = 2.5;
/** Past the written length, so a note left ringing can be heard doing it. */
const RING_SEC = 0.2;

/** Null when nothing in the stretch was judged. */
export function makeTake(
  id: number,
  audio: TakeAudio,
  notes: readonly ScoredNote[],
  results: readonly NoteResult[],
): Take | null {
  const byId = new Map(results.map((r) => [r.id, r]));
  const judged = notes
    .map((note) => ({ note, result: byId.get(note.id) }))
    .filter((n): n is TakeNote => n.result !== undefined && takeCovers(audio, n.note.audioTime))
    .sort((a, b) => a.note.audioTime - b.note.audioTime);
  if (!judged.length) return null;
  const bars = judged.map((n) => n.note.bar).filter((b): b is number => b !== undefined);
  return {
    ...audio,
    id,
    notes: judged,
    accuracyPct: Math.round(
      (100 * judged.filter((n) => isHit(n.result.verdict)).length) / judged.length,
    ),
    bars: bars.length ? { from: Math.min(...bars), to: Math.max(...bars) } : { from: 1, to: 1 },
  };
}

export interface Clip {
  /** Where the clip starts in the take, seconds, and how long it is. */
  from: number;
  duration: number;
  /** The recording's position at `from`. */
  mediaFrom: number;
  rate: number;
  /** The written note: when it is due within the clip, and its length. */
  noteAt: number;
  noteLength: number;
}

/**
 * The moment to play for one note: when it was struck, or for a missed note,
 * when it was due.
 */
export function noteClip(take: Take, { note, result }: TakeNote): Clip | null {
  const rate = takeRateAt(take, note.audioTime);
  const due = takeTimeAt(take, note.audioTime);
  if (due === null) return null;
  const length = (note.meta.durationBeats * 60) / note.meta.bpm / rate;
  const struck = due + (result.offsetMs ?? 0) / 1000;
  const end = Math.min(
    take.samples.length / take.sampleRate,
    Math.max(struck, due) + Math.min(MAX_AFTER_SEC, Math.max(MIN_AFTER_SEC, length + RING_SEC)),
  );
  const from = Math.max(0, Math.min(struck, due) - LEAD_SEC);
  if (end - from < 0.05) return null;
  return {
    from,
    duration: end - from,
    mediaFrom: note.audioTime - (due - from) * rate,
    rate,
    noteAt: due - from,
    noteLength: length,
  };
}

/** The whole take, from a second before its first note. */
export function wholeClip(take: Take): Omit<Clip, "noteAt" | "noteLength"> | null {
  const at = takeTimeAt(take, take.notes[0].note.audioTime);
  if (at === null) return null;
  const from = Math.max(0, at - 1);
  const rate = takeRateAt(take, take.notes[0].note.audioTime);
  return {
    from,
    duration: take.samples.length / take.sampleRate - from,
    mediaFrom: take.notes[0].note.audioTime - (at - from) * rate,
    rate,
  };
}

/** Notes worth hearing back: all but the clean ones, or everything if all were clean. */
export function notesToCheck(take: Take): TakeNote[] {
  const off = take.notes.filter((n) => n.result.verdict !== "perfect" && n.result.verdict !== "good");
  return off.length ? off : take.notes;
}

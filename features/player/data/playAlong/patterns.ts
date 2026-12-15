/**
 * Finds concrete trouble spots in one play-along attempt: groups of notes that
 * went noticeably worse than the rest (offbeats, notes after a position shift,
 * one string, ...). Each pattern carries the numbers behind it, so the coach
 * can say exactly where and what to practise. Pure.
 */

import { pitchClassName } from "./describe";
import { isHit, type NoteResult } from "./playAlongSession";

export type PatternKind =
  | "offbeat_timing"
  | "position_shift"
  | "string_crossing"
  | "weak_string"
  | "fast_notes";

export interface Pattern {
  /** "p1", "p2", ... in impact order. */
  id: string;
  kind: PatternKind;
  /** "Notes after a shift of 4+ frets". */
  label: string;
  /** Notes in the group. */
  n: number;
  accuracyPct: number;
  restAccuracyPct: number;
  /** Mean signed offset of the group's hits, ms (positive = late); null without enough hits. */
  meanOffsetMs: number | null;
  restMeanOffsetMs: number | null;
  /** Bars where the group went wrong, ascending, at most 8. */
  bars: number[];
  /** One concrete instance, e.g. "fret 3 → 7 on A in bar 12". */
  example: string | null;
}

/** What a pattern needs to know about a written note. */
export interface PatternNote {
  id: number;
  bar?: number;
  /** Where the note sounds in the recording, seconds. */
  audioTime: number;
  /** Tab string, 1 = lowest-pitched. */
  string?: number;
  fret?: number;
  /** Onset within the bar, quarter notes. */
  beatInBar?: number;
  timeSig?: [number, number];
}

export interface PatternContext {
  /** Playback rate the attempt was played at (1 = 100%). */
  rate: number;
  /** Open-string MIDI numbers of the track, any order. */
  tuning?: readonly number[];
}

export const MIN_GROUP = 3;
export const ACCURACY_GAP_PCT = 20;
export const OFFSET_GAP_MS = 25;
export const MAX_PATTERNS = 5;
/** A shift of this many frets or more counts as a position shift. */
export const SHIFT_FRETS = 4;
/** Notes closer than this in real time are "fast". */
export const FAST_GAP_SEC = 0.15;
/** Only the previous note within this much real time counts as "leading into" a note. */
const LINK_SEC = 1;
/** Notes this close together are one chord, not a sequence. */
const CHORD_EPS_SEC = 0.012;
const MAX_BARS = 8;

interface Judged {
  note: PatternNote;
  result: NoteResult;
  /** The note played just before (a different onset), if close enough. */
  prev: PatternNote | null;
  /** Real-time gap to the previous onset, seconds; null for the first note. */
  gapSec: number | null;
}

/** The beat unit in quarter notes: a dotted quarter in 6/8, 9/8 and 12/8. */
export function beatUnitQuarters(timeSig: [number, number]): number {
  const [num, den] = timeSig;
  if (den === 8 && num % 3 === 0 && num >= 6) return 1.5;
  return 4 / den;
}

/** Off the beat grid of its bar. */
export function isOffbeat(beatInBar: number, timeSig: [number, number]): boolean {
  const pos = beatInBar / beatUnitQuarters(timeSig);
  return Math.abs(pos - Math.round(pos)) > 1e-3;
}

/** "E", "A", "D", "G" for strings 1..4 of a standard bass. */
export function stringName(string: number, tuning?: readonly number[]): string {
  const sorted = [...(tuning ?? [])].sort((a, b) => a - b);
  const midi = sorted[string - 1];
  return midi === undefined ? `string ${string}` : pitchClassName(midi);
}

export function findPatterns(
  notes: readonly PatternNote[],
  results: readonly NoteResult[],
  ctx: PatternContext,
): Pattern[] {
  const judged = joinJudged(notes, results, ctx.rate);
  if (judged.length < MIN_GROUP * 2) return [];

  const candidates: Array<Omit<Pattern, "id">> = [];
  const add = (
    kind: PatternKind,
    label: string,
    inGroup: (j: Judged) => boolean,
    example: (j: Judged) => string,
  ) => {
    const p = compare(kind, label, judged, inGroup, example);
    if (p) candidates.push(p);
  };

  add(
    "offbeat_timing",
    "Offbeat notes",
    (j) =>
      j.note.beatInBar !== undefined &&
      j.note.timeSig !== undefined &&
      isOffbeat(j.note.beatInBar, j.note.timeSig),
    (j) => `bar ${j.note.bar}, beat ${formatBeat(j.note)}`,
  );

  add(
    "position_shift",
    `Notes after a shift of ${SHIFT_FRETS}+ frets`,
    (j) =>
      !!j.prev &&
      isFretted(j.prev) &&
      isFretted(j.note) &&
      Math.abs((j.note.fret as number) - (j.prev.fret as number)) >= SHIFT_FRETS,
    (j) =>
      `fret ${j.prev?.fret} → ${j.note.fret}${
        j.note.string !== undefined ? ` on ${stringName(j.note.string, ctx.tuning)}` : ""
      } in bar ${j.note.bar}`,
  );

  add(
    "string_crossing",
    "Notes after a change of string",
    (j) =>
      !!j.prev &&
      j.prev.string !== undefined &&
      j.note.string !== undefined &&
      j.prev.string !== j.note.string,
    (j) =>
      `${stringName(j.prev?.string ?? 0, ctx.tuning)} → ${stringName(
        j.note.string ?? 0,
        ctx.tuning,
      )} in bar ${j.note.bar}`,
  );

  // Only the worst string, so one weak string is one pattern.
  const strings = [...new Set(judged.map((j) => j.note.string).filter(isNumber))];
  let worst: Omit<Pattern, "id"> | null = null;
  for (const s of strings) {
    const name = stringName(s, ctx.tuning);
    const p = compare(
      "weak_string",
      `Notes on the ${name} string`,
      judged,
      (j) => j.note.string === s,
      (j) => `fret ${j.note.fret} on ${name} in bar ${j.note.bar}`,
    );
    if (p && (!worst || impact(p) > impact(worst))) worst = p;
  }
  if (worst) candidates.push(worst);

  add(
    "fast_notes",
    `Fast notes (under ${Math.round(FAST_GAP_SEC * 1000)} ms apart)`,
    (j) => j.gapSec !== null && j.gapSec < FAST_GAP_SEC,
    (j) => `bar ${j.note.bar}, beat ${formatBeat(j.note)}`,
  );

  return candidates
    .sort((a, b) => impact(b) - impact(a))
    .slice(0, MAX_PATTERNS)
    .map((p, i) => ({ id: `p${i + 1}`, ...p }));
}

function joinJudged(
  notes: readonly PatternNote[],
  results: readonly NoteResult[],
  rate: number,
): Judged[] {
  const resultById = new Map(results.filter((r) => r.final).map((r) => [r.id, r]));
  const ordered = [...notes].sort((a, b) => a.audioTime - b.audioTime);
  const speed = rate > 0 ? rate : 1;

  const out: Judged[] = [];
  let prevOnset: PatternNote | null = null;
  let groupStart: PatternNote | null = null;
  for (const note of ordered) {
    // Chord members share one onset; the note before is the previous onset.
    if (!groupStart || note.audioTime - groupStart.audioTime > CHORD_EPS_SEC) {
      prevOnset = groupStart;
      groupStart = note;
    }
    const result = resultById.get(note.id);
    if (!result) continue;
    const gapSec = prevOnset ? (note.audioTime - prevOnset.audioTime) / speed : null;
    out.push({
      note,
      result,
      prev: prevOnset && gapSec !== null && gapSec <= LINK_SEC ? prevOnset : null,
      gapSec,
    });
  }
  return out;
}

function compare(
  kind: PatternKind,
  label: string,
  judged: Judged[],
  inGroup: (j: Judged) => boolean,
  example: (j: Judged) => string,
): Omit<Pattern, "id"> | null {
  const group = judged.filter(inGroup);
  const rest = judged.filter((j) => !inGroup(j));
  if (group.length < MIN_GROUP || rest.length < MIN_GROUP) return null;

  const acc = accuracyPct(group);
  const restAcc = accuracyPct(rest);
  const off = meanOffset(group);
  const restOff = meanOffset(rest);
  const accuracyGap = restAcc - acc >= ACCURACY_GAP_PCT;
  const offsetGap =
    off !== null && restOff !== null && Math.abs(off - restOff) >= OFFSET_GAP_MS;
  if (!accuracyGap && !offsetGap) return null;

  const bad = group.filter((j) => !isClean(j.result));
  const bars = [...new Set((bad.length ? bad : group).map((j) => j.note.bar).filter(isNumber))]
    .sort((a, b) => a - b)
    .slice(0, MAX_BARS);
  // The clearest instance: a miss or wrong note first, then the furthest off.
  const worst = [...(bad.length ? bad : group)].sort(
    (a, b) => severity(b.result) - severity(a.result),
  )[0];

  return {
    kind,
    label,
    n: group.length,
    accuracyPct: acc,
    restAccuracyPct: restAcc,
    meanOffsetMs: off === null ? null : Math.round(off),
    restMeanOffsetMs: restOff === null ? null : Math.round(restOff),
    bars,
    example: worst ? example(worst) : null,
  };
}

/** Accuracy points lost, plus a timing term (25 ms counts like 10 points). */
function impact(p: Omit<Pattern, "id">): number {
  const accGap = Math.max(0, p.restAccuracyPct - p.accuracyPct);
  const offGap =
    p.meanOffsetMs !== null && p.restMeanOffsetMs !== null
      ? Math.abs(p.meanOffsetMs - p.restMeanOffsetMs) / 2.5
      : 0;
  return p.n * (accGap + offGap);
}

function accuracyPct(js: Judged[]): number {
  return Math.round((js.filter((j) => isHit(j.result.verdict)).length / js.length) * 100);
}

function meanOffset(js: Judged[]): number | null {
  const offs = js
    .filter((j) => isHit(j.result.verdict) && j.result.offsetMs !== null)
    .map((j) => j.result.offsetMs as number);
  if (offs.length < MIN_GROUP) return null;
  return offs.reduce((a, b) => a + b, 0) / offs.length;
}

function isClean(r: NoteResult): boolean {
  return r.verdict === "perfect" || r.verdict === "good";
}

function severity(r: NoteResult): number {
  if (r.verdict === "miss" || r.verdict === "wrong") return 10_000;
  return Math.abs(r.offsetMs ?? 0);
}

function isFretted(n: PatternNote): boolean {
  return n.fret !== undefined && n.fret > 0;
}

function isNumber(x: number | undefined): x is number {
  return x !== undefined;
}

/** Beat number in the bar's own beat unit, 1-based: "2.5". */
function formatBeat(n: PatternNote): string {
  if (n.beatInBar === undefined) return "?";
  const unit = n.timeSig ? beatUnitQuarters(n.timeSig) : 1;
  const beat = n.beatInBar / unit + 1;
  return String(Math.round(beat * 100) / 100);
}

/**
 * Matching what was played to what was expected. Pure, and the core of the
 * coach: Claude never decides whether a note was right, it only explains the
 * numbers made here.
 *
 * Rules:
 *  - The played notes are lined up with the written ones in order, the cheapest way that
 *    explains the whole take (`lineUp`). A note is right when its pitch class is: low
 *    strings are often heard an octave off.
 *  - Being on time is cheap, and so is staying as late as the note before. Falling behind
 *    or getting ahead costs once, where it happens. So holding one note too long makes the
 *    rest "late", not wrong, missed and extra: the fingers made no mistake.
 *  - Within ±150 ms of its place a right note is a "hit", further out "late" or "early".
 *  - A wrong pitch where a note was due (or would be, for someone running late) is "wrong".
 *    Nothing there is "missed". Played notes left over are extras.
 *  - A played note with no pitch (heard but not named) matches on timing alone,
 *    but a named one is preferred, and it is counted as `unnamed`, never as a hit: it
 *    was in time, and nobody knows whether it was right. Strumming across the strings
 *    gives nothing but these. Too many of them is not "clean".
 *  - Ghost notes in the tab take the plucks played on them. Leaving one out is
 *    never a mistake, and playing one is never an extra.
 *
 * Timing bands: tight under 25 ms, loose 25-60 ms, off for the rest. On the tab a
 * right note is green when tight and yellow otherwise; pink is only for a wrong
 * pitch or a miss.
 */

import type { ExpectedGhost, ExpectedNote, Technique } from "./exercise";

export const MATCH_WINDOW_MS = 150;
export const TIGHT_MS = 25;
export const LOOSE_MS = 60;
/** While they play, a note that hasn't come is waited for this long at most, ms. */
const WAIT_MAX_MS = 1200;
/** How far from its place a note is looked for: this many of the notes around it, within limits, ms. */
const REACH_NOTES = 4;
const REACH_MIN_MS = 600;
const REACH_MAX_MS = 2500;
/** How many written notes back it's remembered how late they were. This runs on every frame. */
const LOOK_BACK = 8;
/** An unnamed pluck has to be this much closer than a named one to be taken for the note. */
const UNNAMED_COST_MS = 75;

/**
 * What each thing costs when lining a take up; only how they compare matters. One wrong note
 * is likelier than a missed one plus an extra, and one slip in time likelier than several mistakes.
 */
const COST = {
  missed: 1,
  extra: 1,
  /** Finger noise often has no pitch. */
  noise: 0.3,
  wrong: 1.4,
  /** At the very edge of the window; less when closer. */
  late150: 0.25,
  /** Falling behind or getting ahead: this, and more for each note's length it was off by. */
  slip: 0.5,
  slipPerNote: 1.2,
  /** For every note still off the beat, so being on time wins when both fit. */
  behind: 0.1,
};

export type Band = "tight" | "loose" | "off";
/** "late" and "early": the right note, in order, but further than the window from its place. */
export type NoteVerdict = "hit" | "late" | "early" | "wrong" | "missed";

export interface PlayedNote {
  id: number;
  /** On the same clock as the expected notes, latency already removed, ms. */
  timeMs: number;
  /** Nearest MIDI note, or null when the pitch couldn't be named. */
  midi: number | null;
  cents?: number;
  /** "pluck" = a new attack; "change" = a new pitch with no attack (legato). */
  kind: "pluck" | "change";
}

export interface NoteMatch {
  expected: ExpectedNote;
  played: PlayedNote | null;
  verdict: NoteVerdict;
  /** Played minus expected, ms; negative = early. Null when missed. */
  offsetMs: number | null;
  band: Band;
  /** The window for this note has passed, so the verdict can't change. */
  final: boolean;
}

export interface MatchSummary {
  expected: number;
  /** Right notes. One whose pitch wasn't heard isn't in here: see `unnamed`. */
  hits: number;
  wrong: number;
  missed: number;
  /** Right notes played well after or before their place. Not hits, and not mistakes of the fingers. */
  late: number;
  early: number;
  extras: number;
  /** In time but with no pitch heard, slaps and pops aside (those are hard to name). */
  unnamed: number;
  tight: number;
  loose: number;
  off: number;
  /** Mean of |offset| over hits, ms. */
  meanAbsMs: number | null;
  /** Mean signed offset over hits, ms: positive = behind the beat. */
  biasMs: number | null;
  /** Spread (standard deviation) of offsets over hits, ms. */
  spreadMs: number | null;
  /** Share of expected notes in the tight band, 0..100. */
  tightPct: number;
  /** Every bar is clean (`isClean`), next to no extras, and nearly all the notes named. */
  clean: boolean;
}

export interface MatchResult {
  notes: NoteMatch[];
  extras: PlayedNote[];
  /** Plucks that landed on the tab's ghost notes. */
  ghosts: PlayedNote[];
  summary: MatchSummary;
}

const pitchClass = (m: number) => ((m % 12) + 12) % 12;

export function bandOf(offsetMs: number | null, verdict: NoteVerdict): Band {
  if (verdict !== "hit" || offsetMs === null) return "off";
  const a = Math.abs(offsetMs);
  return a < TIGHT_MS ? "tight" : a <= LOOSE_MS ? "loose" : "off";
}

/** The longest wait next to this note: a slip is measured against it. */
function gapAt(expected: readonly ExpectedNote[], e: number): number {
  const before = e > 0 ? expected[e].timeMs - expected[e - 1].timeMs : 0;
  const after = e + 1 < expected.length ? expected[e + 1].timeMs - expected[e].timeMs : 0;
  return Math.max(MATCH_WINDOW_MS, before, after);
}

interface Pair {
  e: number;
  p: number;
  dt: number;
  /** The pitch is right, or couldn't be heard. */
  right: boolean;
}

/**
 * The cheapest way to read the whole take so far, in order. A note they went past counts as
 * left out at once. One after the last they played only once it's due, and for someone
 * running late it's due that much later. `nearGhost`: a ghost note is closer to this pluck.
 * Both lists are in time order.
 */
function lineUp(expected: readonly ExpectedNote[], played: readonly PlayedNote[], nowMs: number, nearGhost: (p: number, awayMs: number) => boolean): Pair[] {
  /** Written notes from `e` on that should have come by now. */
  const overdue = (e: number, lateMs: number) => {
    let n = 0;
    while (e + n < expected.length && expected[e + n].timeMs + MATCH_WINDOW_MS + lateMs <= nowMs) n++;
    return n * COST.missed;
  };
  const skipP = [0];
  played.forEach((n, p) => skipP.push(skipP[p] + (n.midi === null ? COST.noise : COST.extra)));

  const pairs: Array<Pair & { cost: number; from: number }> = [];
  /** Where each written note's pairs begin in `pairs`. */
  const start: number[] = [];
  /** By played note: the cheapest pair further back than `LOOK_BACK` that ends before it. */
  const old: Array<{ cost: number; from: number }> = Array.from({ length: played.length + 1 }, () => ({ cost: 0, from: -1 }));
  let best = { cost: overdue(0, 0) + skipP[played.length], at: -1 };
  for (let e = 0; e < expected.length; e++) {
    const gap = gapAt(expected, e);
    const reach = Math.max(REACH_MIN_MS, Math.min(REACH_MAX_MS, REACH_NOTES * gap));
    start.push(pairs.length);
    const back = e > LOOK_BACK ? start[e - LOOK_BACK] : 0;
    if (e > LOOK_BACK) {
      for (let q = start[e - LOOK_BACK - 1]; q < back; q++) {
        const cost = pairs[q].cost - (pairs[q].e + 1) * COST.missed - skipP[pairs[q].p + 1];
        for (let p = pairs[q].p + 1; p <= played.length && cost < old[p].cost; p++) old[p] = { cost, from: q };
      }
    }
    for (let p = 0; p < played.length; p++) {
      const dt = played[p].timeMs - expected[e].timeMs;
      if (dt < -reach) continue;
      if (dt > reach) break;
      const named = played[p].midi !== null;
      const same = named && pitchClass(played[p].midi!) === pitchClass(expected[e].midi);
      if (!same && nearGhost(p, Math.abs(dt))) continue;
      const inTime = Math.abs(dt) <= MATCH_WINDOW_MS;
      // Getting from one offset to this one. Back on the beat is always free.
      const step = (was: number): number => {
        if (inTime) return (COST.late150 * Math.abs(dt)) / MATCH_WINDOW_MS;
        const slip = Math.abs(dt - was);
        if (slip <= MATCH_WINDOW_MS && Math.abs(was) > MATCH_WINDOW_MS / 3) return COST.behind + (COST.late150 * slip) / MATCH_WINDOW_MS;
        // Only a pitch that's right can show that they fell behind.
        return same ? COST.behind + COST.slip + (COST.slipPerNote * slip) / gap : Infinity;
      };
      let cost = old[p].cost + e * COST.missed + skipP[p] + step(0);
      let from = old[p].from;
      for (let q = start[e] - 1; q >= back; q--) {
        const was = pairs[q];
        if (was.p >= p) continue;
        const c = was.cost + (e - was.e - 1) * COST.missed + skipP[p] - skipP[was.p + 1] + step(was.dt);
        if (c < cost) [cost, from] = [c, q];
      }
      if (cost === Infinity) continue;
      cost += same ? 0 : named ? COST.wrong : (COST.late150 * UNNAMED_COST_MS) / MATCH_WINDOW_MS;
      pairs.push({ e, p, dt, right: same || !named, cost, from });
      const whole = cost + overdue(e + 1, Math.max(0, dt)) + skipP[played.length] - skipP[p + 1];
      if (whole < best.cost) best = { cost: whole, at: pairs.length - 1 };
    }
  }
  const out: Pair[] = [];
  for (let k = best.at; k >= 0; k = pairs[k].from) out.push(pairs[k]);
  return out.reverse();
}

/** Notes written together are played in any order: put them in the written one. */
function inWrittenOrder(expected: readonly ExpectedNote[], played: readonly PlayedNote[]): PlayedNote[] {
  const out = [...played].sort((a, b) => a.timeMs - b.timeMs);
  if (!expected.some((n, i) => i > 0 && n.timeMs === expected[i - 1].timeMs)) return out;
  const TOGETHER_MS = 40;
  for (let from = 0; from < out.length; ) {
    let to = from + 1;
    while (to < out.length && out[to].timeMs - out[from].timeMs < TOGETHER_MS) to++;
    out.splice(from, to - from, ...out.slice(from, to).sort((a, b) => (a.midi ?? 0) - (b.midi ?? 0)));
    from = to;
  }
  return out;
}

/**
 * @param nowMs how far the take has got, for live colouring: notes whose window
 *   hasn't closed yet are not final, and aren't called missed. Leave it out once
 *   the take is over.
 */
export function matchTake(
  written: readonly ExpectedNote[],
  heard: readonly PlayedNote[],
  nowMs = Infinity,
  ghosts: readonly ExpectedGhost[] = [],
): MatchResult {
  const expected = [...written].sort((a, b) => a.timeMs - b.timeMs || a.midi - b.midi);
  const played = inWrittenOrder(expected, heard);
  const nearGhost = (p: number, awayMs: number) => ghosts.some((g) => Math.abs(played[p].timeMs - g.timeMs) < awayMs && Math.abs(played[p].timeMs - g.timeMs) <= MATCH_WINDOW_MS);
  const line = lineUp(expected, played, nowMs, nearGhost);

  const byE = new Map<number, Pair>();
  const pTaken = new Set<number>();
  // While they play, one far ahead of its note waits until that note is due: the real one may be coming.
  const waiting = new Set<number>();
  for (const pair of line) {
    pTaken.add(pair.p);
    if (pair.dt < -MATCH_WINDOW_MS && nowMs < expected[pair.e].timeMs + MATCH_WINDOW_MS) waiting.add(pair.p);
    else byE.set(pair.e, pair);
  }
  const lastPlayed = Math.max(-1, ...byE.keys());
  played.forEach((n, p) => {
    if (pTaken.has(p) || n.midi === null) return;
    const toCome = (e: number) => !byE.has(e) && nowMs < expected[e].timeMs + MATCH_WINDOW_MS && expected[e].timeMs - n.timeMs <= Math.min(WAIT_MAX_MS, gapAt(expected, e));
    if (expected.some((x, e) => x.timeMs > n.timeMs && pitchClass(x.midi) === pitchClass(n.midi!) && toCome(e))) waiting.add(p);
  });
  // Someone running late gets that much longer before a note counts as missed.
  const behindMs = Math.max(0, byE.get(lastPlayed)?.dt ?? 0);

  // A ghost note takes the closest pluck that wasn't a written note.
  const onGhost = new Set<number>();
  for (const g of ghosts) {
    const near = played.map((n, p) => ({ p, away: Math.abs(n.timeMs - g.timeMs) })).filter((q) => q.away <= MATCH_WINDOW_MS && !pTaken.has(q.p) && !onGhost.has(q.p));
    if (near.length) onGhost.add(near.reduce((a, b) => (b.away < a.away ? b : a)).p);
  }

  const notes: NoteMatch[] = expected.map((exp, e) => {
    const final = nowMs >= exp.timeMs + MATCH_WINDOW_MS;
    const pair = byE.get(e);
    if (!pair) {
      // It may still come late, unless they have already gone past it.
      const gone = e < lastPlayed || nowMs >= exp.timeMs + behindMs + Math.min(WAIT_MAX_MS, gapAt(expected, e));
      return { expected: exp, played: null, verdict: "missed", offsetMs: null, band: "off", final: final && gone };
    }
    const offsetMs = Math.round(pair.dt);
    const verdict = !pair.right ? "wrong" : Math.abs(pair.dt) <= MATCH_WINDOW_MS ? "hit" : pair.dt > 0 ? "late" : "early";
    return { expected: exp, played: played[pair.p], verdict, offsetMs, band: bandOf(offsetMs, verdict), final };
  });

  const extras = played.filter((n, p) => !pTaken.has(p) && !onGhost.has(p) && !waiting.has(p) && n.timeMs <= nowMs);
  return { notes, extras, ghosts: [...onGhost].map((p) => played[p]), summary: summarize(notes.filter((n) => n.final || n.played), extras.length) };
}

/** The right note, whenever it came. */
export const isRightNote = (n: NoteMatch): boolean => n.verdict === "hit" || n.verdict === "late" || n.verdict === "early";

/** Where the rhythm first slipped: the wait before this note was longer or shorter than written. */
export interface RhythmSlip {
  at: NoteMatch;
  writtenMs: number;
  playedMs: number;
}

/**
 * The wait that was furthest off, up to the first note that came late or early. Everything
 * after that is usually behind by the same amount, so this is the one to fix.
 */
export function rhythmSlip(notes: readonly NoteMatch[]): RhythmSlip | null {
  const ordered = [...notes].sort((a, b) => a.expected.timeMs - b.expected.timeMs);
  const first = ordered.findIndex((n) => n.verdict === "late" || n.verdict === "early");
  let slip: RhythmSlip | null = null;
  const off = (s: RhythmSlip) => Math.abs(s.playedMs - s.writtenMs);
  for (let i = 1; i <= first; i++) {
    const [a, b] = [ordered[i - 1], ordered[i]];
    if (!isRightNote(a) || !isRightNote(b)) continue;
    const writtenMs = b.expected.timeMs - a.expected.timeMs;
    const playedMs = b.played!.timeMs - a.played!.timeMs;
    const s = { at: b, writtenMs, playedMs };
    if (off(s) > (slip ? off(slip) : MATCH_WINDOW_MS)) slip = s;
  }
  return slip;
}

/** Where a note was due, but what note it was couldn't be heard. Slaps and pops often can't be named. */
export function isUnnamed(n: NoteMatch): boolean {
  return isRightNote(n) && n.played?.midi === null && n.expected.technique !== "slap" && n.expected.technique !== "pop";
}

/** One unnamed note in four or more is the detector's doing; more than that and the notes weren't checked. */
export function tooManyUnnamed(unnamed: number, notes: number): boolean {
  return unnamed > Math.max(notes >= 4 ? 1 : 0, notes * 0.1);
}

/**
 * This many strays in a take are let go: one, or one in 25 notes. Careful playing on a
 * real bass leaves about two noises in 52 notes that sound like notes. More are being played.
 */
export const extrasAllowed = (notes: number) => Math.max(1, Math.floor(notes / 25));

/** Even a steady beginner puts a note further out than `LOOSE_MS` now and then. Never this far, ms. */
const SLIP_MS = 80;
/** Leaning on the beat by more than this is late or early playing, not wobble, ms. */
const LEAN_MS = 40;

/**
 * Were these notes played clean? The one rule for it, used for each bar of a take; a take is
 * clean when all its bars are. Every note is the right one, close to the beat on average and
 * not leaning early or late. In a bar of four or more, one note (or one in eight) may slip.
 * It has to be reachable: hands that wobble by 30 ms are ordinary for a beginner.
 */
export function isClean(notes: readonly NoteMatch[]): boolean {
  if (!notes.length || notes.some((n) => n.verdict !== "hit")) return false;
  const offs = notes.map((n) => n.offsetMs ?? 0);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const slips = notes.length < 4 ? 0 : Math.max(1, Math.floor(notes.length / 8));
  return (
    notes.filter((n) => n.band === "off").length <= slips &&
    offs.every((o) => Math.abs(o) <= SLIP_MS) &&
    Math.abs(mean(offs)) <= LEAN_MS &&
    mean(offs.map(Math.abs)) <= LEAN_MS
  );
}

/** The notes of each bar, in order. */
export function byBar(notes: readonly NoteMatch[]): Map<number, NoteMatch[]> {
  const bars = new Map<number, NoteMatch[]>();
  for (const n of notes) bars.set(n.expected.bar, [...(bars.get(n.expected.bar) ?? []), n]);
  return bars;
}

export function summarize(notes: readonly NoteMatch[], extras: number): MatchSummary {
  const hits = notes.filter((n) => n.verdict === "hit");
  const offsets = hits.map((n) => n.offsetMs ?? 0);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const bias = offsets.length ? mean(offsets) : null;
  const tight = notes.filter((n) => n.band === "tight").length;
  const loose = notes.filter((n) => n.band === "loose").length;
  const wrong = notes.filter((n) => n.verdict === "wrong").length;
  const missed = notes.filter((n) => n.verdict === "missed").length;
  const unnamed = notes.filter(isUnnamed).length;
  return {
    expected: notes.length,
    hits: hits.filter((n) => !isUnnamed(n)).length,
    wrong,
    missed,
    late: notes.filter((n) => n.verdict === "late" && !isUnnamed(n)).length,
    early: notes.filter((n) => n.verdict === "early" && !isUnnamed(n)).length,
    extras,
    unnamed,
    tight,
    loose,
    off: notes.length - tight - loose,
    meanAbsMs: offsets.length ? Math.round(mean(offsets.map(Math.abs))) : null,
    biasMs: bias === null ? null : Math.round(bias),
    spreadMs:
      offsets.length > 1 && bias !== null
        ? Math.round(Math.sqrt(mean(offsets.map((o) => (o - bias) ** 2))))
        : null,
    tightPct: notes.length ? Math.round((100 * tight) / notes.length) : 0,
    clean: notes.length > 0 && [...byBar(notes).values()].every(isClean) && extras <= extrasAllowed(notes.length) && !tooManyUnnamed(unnamed, notes.length),
  };
}

/** Free play: no expected notes, so just say what was played. */
export interface TranscribedNote {
  timeMs: number;
  midi: number | null;
  name: string | null;
  kind: PlayedNote["kind"];
  /** Gap since the note before, ms. */
  gapMs: number | null;
}

export function transcribe(played: readonly PlayedNote[]): TranscribedNote[] {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  return played.map((p, i) => ({
    timeMs: Math.round(p.timeMs),
    midi: p.midi,
    name: p.midi === null ? null : `${names[pitchClass(p.midi)]}${Math.floor(p.midi / 12) - 1}`,
    kind: p.kind,
    gapMs: i ? Math.round(p.timeMs - played[i - 1].timeMs) : null,
  }));
}

/** Steadiness of free playing: spread of the gaps between notes, ms. */
export function gapSpreadMs(played: readonly PlayedNote[]): number | null {
  if (played.length < 4) return null;
  const gaps = played.slice(1).map((p, i) => p.timeMs - played[i].timeMs);
  const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  return Math.round(Math.sqrt(gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length));
}

/** Notes the take expected a technique on, for the technique detectors. */
export function legatoExpected(t: Technique): boolean {
  return t === "hammer" || t === "pull" || t === "slide";
}

/**
 * A take played without the click: line it up with the expected notes by
 * pitch, then fit the player's own tempo, so wrong and missed notes and
 * evenness can still be judged. Timing is measured against that fitted tempo,
 * so "ahead of / behind the click" means nothing here; only spread does.
 *
 * Returns null when it doesn't look like an attempt at these notes (less than
 * half of them found in order), which is just playing around.
 */
export interface AlignedTake {
  /** The played notes moved onto the expected notes' clock. */
  played: PlayedNote[];
  /** Expected time = (played time - offsetMs) / scale. */
  scale: number;
  offsetMs: number;
  /** How many expected notes the attempt covered (whole reps). */
  expectedCount: number;
}

export const ALIGN_MIN_SHARE = 0.5;

export function alignFree(expected: readonly ExpectedNote[], played: readonly PlayedNote[], notesPerRep = expected.length): AlignedTake | null {
  if (expected.length < 2 || played.length < 2) return null;
  // Only as many reps as were played, so one rep of a four-rep exercise isn't three reps missed.
  const reps = Math.max(1, Math.min(Math.ceil(expected.length / notesPerRep), Math.round(played.length / notesPerRep)));
  const exp = expected.slice(0, reps * notesPerRep);
  const n = exp.length;
  const m = played.length;
  // Semi-global alignment: playing before or after the notes costs nothing.
  const MATCH = 2;
  const SUB = -1;
  const GAP = -1;
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1 diag, 2 up (missed), 3 left (extra)
  for (let i = 1; i <= n; i++) {
    score[i][0] = i * GAP;
    move[i][0] = 2;
  }
  for (let j = 1; j <= m; j++) move[0][j] = 3;
  const same = (i: number, j: number) => {
    const p = played[j - 1].midi;
    return p === null || pitchClass(p) === pitchClass(exp[i - 1].midi);
  };
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const d = score[i - 1][j - 1] + (same(i, j) ? MATCH : SUB);
      const u = score[i - 1][j] + GAP;
      const l = score[i][j - 1] + (i === n ? 0 : GAP);
      if (d >= u && d >= l) {
        score[i][j] = d;
        move[i][j] = 1;
      } else if (u >= l) {
        score[i][j] = u;
        move[i][j] = 2;
      } else {
        score[i][j] = l;
        move[i][j] = 3;
      }
    }
  }
  let bestJ = 0;
  for (let j = 1; j <= m; j++) if (score[n][j] > score[n][bestJ]) bestJ = j;
  const pairs: Array<{ e: number; p: number }> = [];
  for (let i = n, j = bestJ; i > 0 && j > 0; ) {
    const mv = move[i][j];
    if (mv === 1) {
      if (same(i, j)) pairs.push({ e: i - 1, p: j - 1 });
      i--;
      j--;
    } else if (mv === 2) i--;
    else j--;
  }
  // A pluck with no pitch fits any note, so strumming would always line up. Slaps are hard to name.
  const known = pairs.filter((q) => played[q.p].midi !== null || exp[q.e].technique === "slap" || exp[q.e].technique === "pop");
  if (known.length < Math.max(2, Math.ceil(n * ALIGN_MIN_SHARE))) return null;

  // Least squares: played = scale * expected + offset.
  const xs = pairs.map((q) => exp[q.e].timeMs);
  const ys = pairs.map((q) => played[q.p].timeMs);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxx = 0;
  let sxy = 0;
  xs.forEach((x, k) => {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (ys[k] - my);
  });
  const scale = sxx > 0 ? sxy / sxx : 1;
  // Wildly off tempo means the pairs are chance matches, not an attempt.
  if (!(scale > 0.5 && scale < 2)) return null;
  const offsetMs = my - scale * mx;
  return {
    played: played.map((p) => ({ ...p, timeMs: Math.round((p.timeMs - offsetMs) / scale) })),
    scale,
    offsetMs,
    expectedCount: n,
  };
}

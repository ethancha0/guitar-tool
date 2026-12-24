/**
 * Matching what was played to what was expected. Pure, and the core of the
 * coach: Claude never decides whether a note was right, it only explains the
 * numbers made here.
 *
 * Rules (from the spec):
 *  - Each played note matches the nearest expected note within ±150 ms whose
 *    pitch class is right. Pitch class, not exact pitch, because low strings
 *    are often heard an octave off.
 *  - Pairs are taken closest first, across the whole take, so one slip never
 *    shifts the rest: a stray note can only take a note it is closer to than
 *    the note's real pluck is.
 *  - What's left is lined up in order: the right pitch further out than that, but nearer
 *    than the next note along, is "late" or "early". Holding one note too long puts
 *    everything after it behind, and calling those missed plus extra sends the player
 *    looking for a mistake their fingers didn't make.
 *  - An expected note left over with a wrong-pitch note close by is "wrong";
 *    with nothing near it is "missed". Played notes left over are extras.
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
/** A right note further out than this isn't that note played late any more, ms. */
export const MOVED_MAX_MS = 600;
/** An unnamed pluck has to be this much closer than a named one to be taken for the note. */
const UNNAMED_COST_MS = 75;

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
  /** Every note a hit, none off, next to no extras, at least half tight, and nearly all of them named. */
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

/** How far from its place each note may be and still be that note: up to the note next to it. */
function movedWindow(expected: readonly ExpectedNote[], e: number): number {
  const before = e > 0 ? expected[e].timeMs - expected[e - 1].timeMs : 0;
  const after = e + 1 < expected.length ? expected[e + 1].timeMs - expected[e].timeMs : 0;
  return Math.max(MATCH_WINDOW_MS, Math.min(MOVED_MAX_MS, Math.max(before, after)));
}

/**
 * Right notes at the wrong time: what the first pass left over, lined up in order between
 * the notes that were in time. As many as fit, then the least shift.
 */
function movedPairs(expected: readonly ExpectedNote[], played: readonly PlayedNote[], hits: ReadonlyMap<number, { p: number }>, pTaken: ReadonlySet<number>): Array<{ e: number; p: number; dt: number }> {
  const free = played.map((_, p) => p).filter((p) => !pTaken.has(p) && played[p].midi !== null).sort((a, b) => played[a].timeMs - played[b].timeMs);
  const out: Array<{ e: number; p: number; dt: number }> = [];
  let from = -Infinity;
  for (let e = 0; e < expected.length; ) {
    if (hits.has(e)) {
      from = played[hits.get(e)!.p].timeMs;
      e++;
      continue;
    }
    let end = e;
    while (end < expected.length && !hits.has(end)) end++;
    const to = end < expected.length ? played[hits.get(end)!.p].timeMs : Infinity;
    const ps = free.filter((p) => played[p].timeMs > from && played[p].timeMs < to);
    // best[i][j]: the first i notes and j plucks of this stretch.
    const n = end - e;
    const best = Array.from({ length: n + 1 }, () => Array.from({ length: ps.length + 1 }, () => ({ count: 0, cost: 0, pair: false })));
    const better = (a: { count: number; cost: number }, b: { count: number; cost: number }) => a.count > b.count || (a.count === b.count && a.cost < b.cost);
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= ps.length; j++) {
        const up = best[i - 1][j];
        const left = best[i][j - 1];
        let b = { ...(better(left, up) ? left : up), pair: false };
        const x = expected[e + i - 1];
        const dt = Math.abs(played[ps[j - 1]].timeMs - x.timeMs);
        if (pitchClass(played[ps[j - 1]].midi!) === pitchClass(x.midi) && dt <= movedWindow(expected, e + i - 1)) {
          const with_ = { count: best[i - 1][j - 1].count + 1, cost: best[i - 1][j - 1].cost + dt, pair: true };
          if (better(with_, b)) b = with_;
        }
        best[i][j] = b;
      }
    }
    for (let i = n, j = ps.length; i > 0 && j > 0; ) {
      if (best[i][j].pair) {
        out.push({ e: e + i - 1, p: ps[j - 1], dt: played[ps[j - 1]].timeMs - expected[e + i - 1].timeMs });
        i--;
        j--;
      } else if (better(best[i][j - 1], best[i - 1][j])) j--;
      else i--;
    }
    e = end;
  }
  return out;
}

/**
 * @param nowMs how far the take has got, for live colouring: notes whose window
 *   hasn't closed yet are not final, and aren't called missed. Leave it out once
 *   the take is over.
 */
export function matchTake(
  expected: readonly ExpectedNote[],
  played: readonly PlayedNote[],
  nowMs = Infinity,
  ghosts: readonly ExpectedGhost[] = [],
): MatchResult {
  // `e` counts the notes first, then the ghosts.
  const pairs: Array<{ e: number; p: number; dt: number; cost: number }> = [];
  for (let e = 0; e < expected.length; e++) {
    for (let p = 0; p < played.length; p++) {
      const dt = played[p].timeMs - expected[e].timeMs;
      if (Math.abs(dt) > MATCH_WINDOW_MS) continue;
      const m = played[p].midi;
      if (m !== null && pitchClass(m) !== pitchClass(expected[e].midi)) continue;
      pairs.push({ e, p, dt, cost: Math.abs(dt) + (m === null ? UNNAMED_COST_MS : 0) });
    }
  }
  const ghostPairs = (named: boolean) =>
    ghosts.flatMap((g, k) =>
      played.flatMap((n, p) => {
        const dt = n.timeMs - g.timeMs;
        return (n.midi !== null) === named && Math.abs(dt) <= MATCH_WINDOW_MS ? [{ e: expected.length + k, p, dt, cost: Math.abs(dt) }] : [];
      }),
    );
  pairs.push(...ghostPairs(false));
  // Closest first. A finger landing just before the note is often heard as an
  // unnamed pluck, and must not take the place of the note itself.
  pairs.sort((a, b) => a.cost - b.cost);

  const eTaken = new Map<number, { p: number; dt: number }>();
  const pTaken = new Set<number>();
  for (const pair of pairs) {
    if (eTaken.has(pair.e) || pTaken.has(pair.p)) continue;
    eTaken.set(pair.e, pair);
    pTaken.add(pair.p);
  }

  // Right notes at the wrong time. While they play, one that could still turn out to be
  // ahead of its note waits until that note is due: the real one may be coming.
  const eMoved = new Map<number, { p: number; dt: number }>();
  const waiting = new Set<number>();
  for (const pair of movedPairs(expected, played, new Map([...eTaken].filter(([e]) => e < expected.length)), pTaken)) {
    if (pair.dt < 0 && nowMs < expected[pair.e].timeMs + MATCH_WINDOW_MS) waiting.add(pair.p);
    else eMoved.set(pair.e, pair);
    pTaken.add(pair.p);
  }
  const lastPlayed = Math.max(-1, ...[...eTaken.keys(), ...eMoved.keys()].filter((e) => e < expected.length));

  // Wrong notes: a leftover played note close to a leftover expected one.
  const wrongPairs: Array<{ e: number; p: number; dt: number }> = [];
  for (let e = 0; e < expected.length; e++) {
    if (eTaken.has(e) || eMoved.has(e)) continue;
    for (let p = 0; p < played.length; p++) {
      if (pTaken.has(p) || played[p].midi === null) continue;
      const dt = played[p].timeMs - expected[e].timeMs;
      if (Math.abs(dt) <= MATCH_WINDOW_MS) wrongPairs.push({ e, p, dt });
    }
  }
  // A ghost can come out with a pitch too; whichever it is closer to has it.
  wrongPairs.push(...ghostPairs(true).filter((q) => !eTaken.has(q.e) && !pTaken.has(q.p)));
  wrongPairs.sort((a, b) => Math.abs(a.dt) - Math.abs(b.dt));
  const eWrong = new Map<number, { p: number; dt: number }>();
  for (const pair of wrongPairs) {
    if (eTaken.has(pair.e) || eMoved.has(pair.e) || eWrong.has(pair.e) || pTaken.has(pair.p)) continue;
    eWrong.set(pair.e, pair);
    pTaken.add(pair.p);
  }

  const notes: NoteMatch[] = expected.map((exp, e) => {
    const final = nowMs >= exp.timeMs + MATCH_WINDOW_MS;
    const hit = eTaken.get(e);
    if (hit) {
      const offsetMs = Math.round(hit.dt);
      return { expected: exp, played: played[hit.p], verdict: "hit", offsetMs, band: bandOf(offsetMs, "hit"), final };
    }
    const moved = eMoved.get(e);
    if (moved) {
      return { expected: exp, played: played[moved.p], verdict: moved.dt > 0 ? "late" : "early", offsetMs: Math.round(moved.dt), band: "off", final };
    }
    const wrong = eWrong.get(e);
    if (wrong) {
      return { expected: exp, played: played[wrong.p], verdict: "wrong", offsetMs: Math.round(wrong.dt), band: "off", final };
    }
    // It may still come late, unless they have already gone past it.
    const gone = nowMs >= exp.timeMs + movedWindow(expected, e) || e < lastPlayed;
    return { expected: exp, played: null, verdict: "missed", offsetMs: null, band: "off", final: final && gone };
  });

  const extras = played.filter((_, p) => !waiting.has(p) && !pTaken.has(p) && played[p].timeMs <= nowMs);
  const onGhost = [...eTaken, ...eWrong].filter(([e]) => e >= expected.length).map(([, q]) => played[q.p]);
  return { notes, extras, ghosts: onGhost, summary: summarize(notes.filter((n) => n.final || n.played), extras.length) };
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

/** In time, but what note it was couldn't be heard. Slaps and pops often can't be named. */
export function isUnnamed(n: NoteMatch): boolean {
  return n.verdict === "hit" && n.played?.midi === null && n.expected.technique !== "slap" && n.expected.technique !== "pop";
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
    hits: hits.length - unnamed,
    wrong,
    missed,
    late: notes.filter((n) => n.verdict === "late").length,
    early: notes.filter((n) => n.verdict === "early").length,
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
    // Every note right and none off, next to no strays, and mostly tight: a
    // steady 45 ms rush is all "loose" but not clean.
    clean: notes.length > 0 && notes.every((n) => n.verdict === "hit" && n.band !== "off") && extras <= extrasAllowed(notes.length) && tight * 2 >= notes.length && !tooManyUnnamed(unnamed, notes.length),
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

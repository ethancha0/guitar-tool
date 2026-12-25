/**
 * Where everything in a cut is, in time. The one place that converts between
 *
 * - **cut time**: seconds from the start of the cut, as it plays
 * - **song time**: seconds into the original recording
 * - **tab time**: seconds on the cut's own tab, as alphaTab lays it out
 *
 * Bar lines come from the song's sync data, bar by bar, so a tempo that moves is followed.
 * Pure, and the only code that does this arithmetic: playback, the cursor, seeking,
 * previews and export all ask here.
 *
 * Neighbours that follow on in the song ("verse" then the "chorus" right after it) are one
 * piece of recording. There is nothing to join, and nothing is heard there.
 *
 * At a real join two things can move, and they are kept apart:
 * - the *switch*, from one part to the next (`nudgeMs`). The beat stays put.
 * - the *next part's beat* (`timingMs`), for when the sync is a little out there.
 */

import type { SyncPoint } from "@/features/player/data/syncMap";
import type { CutEntry, SongCut, SongSection } from "./cutTypes";
import type { SongGrid } from "./songGrid";

/** One unbroken stretch of the recording. */
export interface CutPiece {
  /** Cut time this piece takes over, and hands on. */
  start: number;
  end: number;
  /** Song time at `start`. It runs at the same pace, so song = songStart + (cut - start). */
  songStart: number;
  /** Cut time of the piece's first bar line. */
  barLine: number;
  /** Played bars, `[startBar, endBar)`. */
  startBar: number;
  endBar: number;
  /** Seconds of crossfade into this piece, centred on `start`. */
  fadeIn: number;
  /** Which of the cut's entries it covers, `[first, last]`. */
  entries: [number, number];
}

export interface CutJoin {
  /** The entry it leads into. */
  entry: number;
  /** Cut time of the bar line. */
  barLine: number;
  /** Cut time of the switch. */
  at: number;
  /** The song itself goes from the one to the other, so there is nothing to hear. */
  seamless: boolean;
}

export interface CutBar {
  /** Played bar of the song. */
  songBar: number;
  /** Cut time of its first beat, and of the next bar's. */
  start: number;
  end: number;
  entry: number;
}

export interface CutPart {
  entry: CutEntry;
  section: SongSection;
  /** Cut time. */
  start: number;
  end: number;
}

export interface CutTimeline {
  parts: CutPart[];
  pieces: CutPiece[];
  joins: CutJoin[];
  bars: CutBar[];
  /** Cut time of the last bar line. */
  musicEnd: number;
  /** With what comes after the last bar line: a ring-out, or the rest of the recording. */
  duration: number;
  /** Entries left out: their section is gone, or the recording doesn't have it. */
  skipped: CutEntry[];
}

export const EMPTY_TIMELINE: CutTimeline = {
  parts: [],
  pieces: [],
  joins: [],
  bars: [],
  musicEnd: 0,
  duration: 0,
  skipped: [],
};

/** The shortest a piece can be nudged to. */
const MIN_PIECE_SEC = 0.1;
/** How long "let it ring" lasts. */
export const RING_SEC = 2.5;
/** The most of the recording played after its last bar. */
const OUTRO_MAX_SEC = 12;
const EPS = 1e-6;

interface Run {
  startBar: number;
  endBar: number;
  entries: [number, number];
  first: CutEntry;
}

export function buildCutTimeline(
  cut: Pick<SongCut, "entries" | "ending">,
  sections: readonly SongSection[],
  grid: SongGrid,
): CutTimeline {
  const byId = new Map(sections.map((s) => [s.id, s]));
  const skipped: CutEntry[] = [];
  const used: Array<{ entry: CutEntry; section: SongSection; startBar: number; endBar: number }> = [];
  for (const entry of cut.entries) {
    const section = byId.get(entry.sectionId);
    let startBar = section?.startBar ?? 0;
    let endBar = Math.min(section?.endBar ?? 0, grid.bars.length);
    // A recording can start later or stop earlier than the tab does.
    while (startBar < endBar && !grid.bars[startBar].recorded) startBar++;
    while (endBar > startBar && !grid.bars[endBar - 1].recorded) endBar--;
    if (section && endBar > startBar) used.push({ entry, section, startBar, endBar });
    else skipped.push(entry);
  }
  if (!used.length) return { ...EMPTY_TIMELINE, skipped };

  const runs: Run[] = [];
  const seamless: boolean[] = [];
  used.forEach((u, i) => {
    const last = runs[runs.length - 1];
    const follows = !!last && last.endBar === u.startBar && u.entry.join.timingMs === 0;
    seamless.push(follows);
    if (follows) {
      last.endBar = u.endBar;
      last.entries[1] = i;
    } else {
      runs.push({ startBar: u.startBar, endBar: u.endBar, entries: [i, i], first: u.entry });
    }
  });

  // Bar lines first: those don't depend on where the switches are. Counted from the first
  // bar line for now, and moved to the start of the cut at the end.
  const songFrom = (r: Run) => grid.bars[r.startBar].audioStart;
  const songTo = (r: Run) => grid.bars[r.endBar - 1].audioEnd;
  const barLines: number[] = [];
  runs.forEach((r, i) => {
    const prev = runs[i - 1];
    barLines.push(
      prev
        ? barLines[i - 1] + (songTo(prev) - songFrom(prev)) + r.first.join.timingMs / 1000
        : 0,
    );
  });
  const lastRun = runs[runs.length - 1];
  const musicEnd = barLines[runs.length - 1] + (songTo(lastRun) - songFrom(lastRun));

  // Then the switches, kept inside both recordings' ends and in order.
  const starts: number[] = [];
  runs.forEach((r, i) => {
    const prev = runs[i - 1];
    const wanted = barLines[i] - (i ? r.first.join.timingMs / 1000 : 0) + r.first.join.nudgeMs / 1000;
    const next = i + 1 < runs.length ? barLines[i + 1] : musicEnd;
    let lo = barLines[i] - songFrom(r); // the incoming part would start before the recording does
    let hi = (barLines[i] + next) / 2;
    if (prev) {
      lo = Math.max(lo, (barLines[i - 1] + barLines[i]) / 2, starts[i - 1] + MIN_PIECE_SEC);
      // The outgoing part would run past the end of the recording.
      hi = Math.min(hi, barLines[i - 1] + (grid.audioDuration - songFrom(prev)));
    }
    starts.push(Math.min(Math.max(wanted, lo), Math.max(lo, hi)));
  });

  const zero = starts[0];
  const pieces = runs.map((r, i): CutPiece => {
    const start = starts[i] - zero;
    const end = (i + 1 < runs.length ? starts[i + 1] : musicEnd) - zero;
    const barLine = barLines[i] - zero;
    const songStart = songFrom(r) + (start - barLine);
    return {
      start,
      end,
      songStart,
      barLine,
      startBar: r.startBar,
      endBar: r.endBar,
      fadeIn: i ? r.first.join.crossfadeMs / 1000 : 0,
      entries: r.entries,
    };
  });
  // A crossfade can't be longer than what is there to fade.
  pieces.forEach((p, i) => {
    if (!i) return;
    const before = pieces[i - 1];
    const room = Math.min(p.end - p.start, before.end - before.start);
    const recorded = Math.min(p.songStart, grid.audioDuration - songAt(before, p.start));
    p.fadeIn = Math.max(0, Math.min(p.fadeIn, room, 2 * recorded));
  });

  const bars: CutBar[] = [];
  const parts: CutPart[] = [];
  const joins: CutJoin[] = [];
  used.forEach((u, i) => {
    const piece = pieces.find((p) => i >= p.entries[0] && i <= p.entries[1])!;
    const at = (songSec: number) => piece.start + (songSec - piece.songStart);
    for (let b = u.startBar; b < u.endBar; b++) {
      const bar = grid.bars[b];
      bars.push({ songBar: b, start: at(bar.audioStart), end: at(bar.audioEnd), entry: i });
    }
    const barLine = at(grid.bars[u.startBar].audioStart);
    const start = seamless[i] ? barLine : piece.start;
    parts.push({ entry: u.entry, section: u.section, start, end: 0 });
    if (i) joins.push({ entry: i, barLine, at: start, seamless: seamless[i] });
  });
  const end = musicEnd - zero;
  parts.forEach((p, i) => (p.end = parts[i + 1]?.start ?? end));

  let tail = 0;
  if (cut.ending.type === "ring") tail = RING_SEC;
  if (cut.ending.type === "song" && lastRun.endBar === grid.bars.length) {
    tail = Math.max(0, Math.min(OUTRO_MAX_SEC, grid.audioDuration - songTo(lastRun)));
  }
  return { parts, pieces, joins, bars, musicEnd: end, duration: end + tail, skipped };
}

const songAt = (p: CutPiece, cutSec: number) => p.songStart + (cutSec - p.start);

export interface SongPosition {
  /** Index into `pieces`. */
  piece: number;
  /** Seconds into the original recording. */
  songSec: number;
}

/** Cut time to song time. Exactly on a join is the start of the next part. */
export function cutToSong(tl: CutTimeline, cutSec: number): SongPosition | null {
  if (!tl.pieces.length) return null;
  const t = Math.max(0, Math.min(tl.duration, cutSec));
  let i = 0;
  while (i + 1 < tl.pieces.length && tl.pieces[i + 1].start <= t + EPS) i++;
  return { piece: i, songSec: songAt(tl.pieces[i], t) };
}

/**
 * Song time to cut time: every place in the cut that plays it, in order. Empty when it was
 * cut out, more than one when a section is used twice.
 */
export function songToCut(tl: CutTimeline, songSec: number): number[] {
  const out: number[] = [];
  tl.pieces.forEach((p, i) => {
    const t = p.start + (songSec - p.songStart);
    const end = i === tl.pieces.length - 1 ? tl.duration : p.end;
    if (t >= p.start - EPS && t < end - EPS) out.push(Math.max(p.start, t));
  });
  return out;
}

/** Index into `bars` of the bar playing at a cut time. A pickup belongs to the bar before. */
export function cutBarAt(tl: CutTimeline, cutSec: number): number {
  let lo = 0;
  let hi = tl.bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tl.bars[mid].start <= cutSec + EPS) lo = mid;
    else hi = mid - 1;
  }
  return tl.bars.length ? lo : -1;
}

/** Cut time from `barsBefore` bars before a join's bar line to `barsAfter` after it. */
export function joinWindow(
  tl: CutTimeline,
  entry: number,
  barsBefore: number,
  barsAfter: number,
): { from: number; to: number } | null {
  const first = tl.bars.findIndex((b) => b.entry === entry);
  if (first < 0) return null;
  const from = tl.bars[Math.max(0, first - barsBefore)];
  const to = tl.bars[Math.min(tl.bars.length - 1, first + barsAfter - 1)];
  return { from: Math.max(0, from.start), to: to.end };
}

/**
 * The cut's own sync points: where each beat of the cut's tab is in cut time. `barStarts`
 * is where the cut's tab puts each of its bars (one per `tl.bars`), in tab time.
 */
export function cutSyncPoints(
  tl: CutTimeline,
  grid: SongGrid,
  barStarts: readonly number[],
  tabEnd: number,
): SyncPoint[] {
  const points: SyncPoint[] = [];
  let beat = 0;
  tl.bars.forEach((b, i) => {
    const bar = grid.bars[b.songBar];
    const until = barStarts[i + 1] ?? tabEnd;
    const beats = grid.beatSec;
    // Bars go back as well as forward, so find the bar's first beat each time.
    if ((beats[beat] ?? Infinity) > bar.scoreStart || beats[beat] < bar.scoreStart - EPS) {
      beat = lowerBound(beats, bar.scoreStart - EPS);
    }
    const inBar = [bar.scoreStart];
    for (; beat < beats.length && beats[beat] < bar.scoreEnd - EPS; beat++) {
      if (beats[beat] > bar.scoreStart + EPS) inBar.push(beats[beat]);
    }
    for (const t of inBar) {
      const scoreTime = barStarts[i] + (t - bar.scoreStart);
      const audioTime = b.start + (grid.toAudio(t) - grid.toAudio(bar.scoreStart));
      // The next bar can have been moved early, over this one's last beat.
      // The bar line itself always stays: a bar that the recording leaves out is over at once.
      const over = audioTime >= (tl.bars[i + 1]?.start ?? tl.musicEnd) - 0.01;
      if (scoreTime >= until - EPS || (over && t !== bar.scoreStart)) continue;
      points.push({ scoreTime, audioTime });
    }
  });
  if (points.length) points.push({ scoreTime: tabEnd, audioTime: tl.musicEnd });
  return points;
}

function lowerBound(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

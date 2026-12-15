/**
 * Scoring for playing a real bass along with the score. Pure: it knows nothing
 * about audio, alphaTab or React. The caller turns each detected pluck into a
 * recording-time position (latency already removed) and feeds it in.
 *
 * Rules (see the plan):
 *  - Each note owns the time up to halfway to its neighbours (and never more
 *    than the hit window). The closest right pluck in that span is the one that
 *    counts, even if an earlier one was already marked; the rest are extras and
 *    are ignored. So a stray pluck can never push its neighbours along.
 *  - Right pitch = a hit (perfect/good/early/late by offset). Wrong octave is wrong.
 *    A pluck with no pitch (timing-only scoring, or a note the detector could
 *    not make out) matches any note, and a `timingOnly` note (a muted x) matches
 *    any pluck: both are judged on timing alone.
 *  - When pitch is known, a pluck a little past halfway still counts for the
 *    neighbour it names, rather than as a wrong note here.
 *  - An early hit is provisional until the note has come, since a closer pluck
 *    may follow. A wrong pitch is provisional until the window closes.
 *  - Plucks with no note nearby are ignored, not penalised.
 *  - Notes you skipped past by seeking are never counted as misses.
 *  - Two notes struck at once share one verdict; matching either clears both.
 */

import {
  GOOD_WINDOW_SEC,
  DEFAULT_HIT_WINDOW_SEC,
  PERFECT_WINDOW_SEC,
  judgeOffset,
} from "@/features/practice/data/judge";

export type Verdict = "perfect" | "good" | "early" | "late" | "wrong" | "miss";

export interface ScoreNote {
  /** Stable id, unique within the session. */
  id: number;
  scoreTime: number;
  /** Where the note is expected to sound in the recording, seconds. */
  audioTime: number;
  midi: number;
  /** A muted (x) note: it has no pitch to check, so any pluck can match it. */
  timingOnly?: boolean;
  /** 1-based bar number, for per-bar stats. */
  bar?: number;
}

export interface NoteResult {
  id: number;
  verdict: Verdict;
  /** Played minus expected, milliseconds in real time (negative = early). Null if not heard. */
  offsetMs: number | null;
  /** MIDI note actually heard, for wrong notes and hits. */
  playedMidi: number | null;
  /** False while a closer or a right pluck could still replace this one. */
  final: boolean;
}

export interface SessionConfig {
  /** Furthest a pluck can be from a note and still count for it, either side. */
  hitWindowSec: number;
  /** Within this, a hit is perfect. */
  perfectSec: number;
  /** Within this (and outside perfect), good; beyond it, early or late. */
  goodSec: number;
  /**
   * Extra recording-independent time before a note is called missed, to let a
   * slow pitch detection (low strings need ~60-90 ms) and audio latency finish.
   */
  graceSec: number;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  hitWindowSec: DEFAULT_HIT_WINDOW_SEC,
  perfectSec: PERFECT_WINDOW_SEC,
  goodSec: GOOD_WINDOW_SEC,
  graceSec: 0.15,
};

/** How forgiving timing is: the player picks one in the setup. */
export type TimingWindow = "tight" | "normal" | "relaxed" | "loose";
export const TIMING_WINDOWS: readonly TimingWindow[] = ["tight", "normal", "relaxed", "loose"];
export const DEFAULT_TIMING_WINDOW: TimingWindow = "relaxed";
export const TIMING_WINDOW_CONFIG: Record<
  TimingWindow,
  Pick<SessionConfig, "perfectSec" | "goodSec" | "hitWindowSec">
> = {
  tight: { perfectSec: 0.045, goodSec: 0.09, hitWindowSec: 0.15 },
  normal: { perfectSec: PERFECT_WINDOW_SEC, goodSec: GOOD_WINDOW_SEC, hitWindowSec: DEFAULT_HIT_WINDOW_SEC },
  relaxed: { perfectSec: 0.09, goodSec: 0.17, hitWindowSec: 0.26 },
  loose: { perfectSec: 0.13, goodSec: 0.23, hitWindowSec: 0.33 },
};

export const HIT_VERDICTS: ReadonlySet<Verdict> = new Set(["perfect", "good", "early", "late"]);
export const isHit = (v: Verdict): boolean => HIT_VERDICTS.has(v);

export interface BarStat {
  bar: number;
  hits: number;
  total: number;
}

export interface Mistake {
  wantedMidi: number;
  playedMidi: number;
  count: number;
}

export interface Summary {
  /** Notes that were played through (judged and final). */
  judged: number;
  perfect: number;
  good: number;
  early: number;
  late: number;
  wrong: number;
  miss: number;
  hits: number;
  /** 0..1, hits / judged. 0 when nothing was judged. */
  accuracy: number;
  /** Mean signed timing offset of hits, ms. 0 with no hits. */
  meanOffsetMs: number;
  /** Standard deviation of hit offsets, ms. */
  spreadMs: number;
  currentStreak: number;
  bestStreak: number;
  topMistake: Mistake | null;
  bars: BarStat[];
  /** Bars under 70% (with at least 2 notes played). */
  weakBars: number[];
  /** Longest run of consecutive weak bars, to offer as a loop. */
  weakRange: { from: number; to: number } | null;
}

const GROUP_EPS = 0.012;
/**
 * A note this little behind where playback starts still counts: the start is
 * aimed at that note and lands a hair late. Any further back it was never
 * heard, so a loop must not open with a miss for the note before it.
 */
export const START_SLACK_SEC = 0.03;
/**
 * How far toward a note a pluck may start and still be that note, as a share of
 * the gap, when its pitch says so. Past this it is nearer in time to the other
 * note by so much that it is a wrong note there.
 */
const NAMED_REACH = 0.7;

export class PlayAlongSession {
  private readonly notes: ScoreNote[];
  private readonly cfg: SessionConfig;
  private readonly index = new Map<number, number>();
  /** Index of the first note of the chord group each note belongs to. */
  private readonly groupStart: number[] = [];
  private readonly groupMembers = new Map<number, number[]>();
  /** First index of every group, in time order. */
  private readonly groups: number[] = [];
  private results: (NoteResult | null)[];
  /** Notes passed over by seeking: never counted. */
  private skipped: boolean[];
  private rate = 1;
  private scanFrom = 0;

  constructor(notes: ScoreNote[], cfg: Partial<SessionConfig> = {}) {
    this.notes = [...notes].sort((a, b) => a.audioTime - b.audioTime || a.midi - b.midi);
    this.cfg = { ...DEFAULT_SESSION_CONFIG, ...cfg };
    this.results = this.notes.map(() => null);
    this.skipped = this.notes.map(() => false);
    let start = 0;
    this.notes.forEach((n, i) => {
      this.index.set(n.id, i);
      if (i > 0 && Math.abs(n.scoreTime - this.notes[start].scoreTime) > GROUP_EPS) start = i;
      if (i === start) this.groups.push(i);
      this.groupStart.push(start);
      const members = this.groupMembers.get(start) ?? [];
      members.push(i);
      this.groupMembers.set(start, members);
    });
  }

  get noteCount(): number {
    return this.notes.length;
  }

  /** Time allowed after the hit window for slow detection and device latency. */
  setGrace(sec: number): void {
    this.cfg.graceSec = Math.max(0, sec);
  }

  /** Change how forgiving timing is. Applies to plucks from now on. */
  setWindows(w: Pick<SessionConfig, "perfectSec" | "goodSec" | "hitWindowSec">): void {
    this.cfg.perfectSec = w.perfectSec;
    this.cfg.goodSec = w.goodSec;
    this.cfg.hitWindowSec = w.hitWindowSec;
  }

  setRate(rate: number): void {
    this.rate = Math.max(0.1, rate);
  }

  /**
   * Start a new attempt at `mediaTime` (recording seconds): everything cleared,
   * and anything already behind the playhead is not counted.
   */
  begin(mediaTime: number, rate = this.rate): number[] {
    this.results = this.notes.map(() => null);
    this.skipped = this.notes.map(() => false);
    this.rate = Math.max(0.1, rate);
    this.markSkipped(mediaTime);
    return this.notes.map((n) => n.id);
  }

  /**
   * Playhead jumped. Notes ahead of it become fresh again (their old marks are
   * cleared, so a repeated section starts clean); notes behind it that were
   * never judged are skipped, not missed. Returns the ids whose marks cleared.
   */
  seek(mediaTime: number, rate = this.rate): number[] {
    this.rate = Math.max(0.1, rate);
    const cutoff = mediaTime - START_SLACK_SEC;
    const cleared: number[] = [];
    this.notes.forEach((n, i) => {
      if (n.audioTime >= cutoff) {
        if (this.results[i]) cleared.push(n.id);
        this.results[i] = null;
        this.skipped[i] = false;
      } else if (!this.results[i]) {
        this.skipped[i] = true;
      }
    });
    this.scanFrom = this.firstLive();
    return cleared;
  }

  private markSkipped(mediaTime: number): void {
    const cutoff = mediaTime - START_SLACK_SEC;
    this.notes.forEach((n, i) => {
      if (n.audioTime < cutoff) this.skipped[i] = true;
    });
    this.scanFrom = this.firstLive();
  }

  private firstLive(): number {
    let i = 0;
    while (i < this.notes.length && (this.skipped[i] || this.results[i]?.final)) i++;
    return i;
  }

  private offsetSec(mediaTime: number, i: number): number {
    return (mediaTime - this.notes[i].audioTime) / this.rate;
  }

  /**
   * A pluck heard at `mediaTime` (recording seconds) with pitch `midi`, or null
   * when the pitch is unknown or not being checked (any note matches). Returns
   * the results that changed.
   */
  pluck(p: { mediaTime: number; midi: number | null }): NoteResult[] {
    const owner = this.nearestGroup(p.mediaTime);
    if (owner < 0) return [];
    const fits = (g: number) => Math.abs(this.offsetSec(p.mediaTime, this.groups[g])) <= this.cfg.hitWindowSec;

    if (fits(owner) && this.matches(owner, p.midi)) return this.claim(owner, p, true);

    // Not the note it landed on: a rushed or dragged neighbour, by its pitch?
    if (p.midi !== null) {
      const here = this.groupTime(owner);
      const other = p.mediaTime < here ? owner - 1 : owner + 1;
      if (other >= 0 && other < this.groups.length && fits(other)) {
        const there = this.groupTime(other);
        const near = Math.abs(p.mediaTime - there) <= Math.abs(there - here) * NAMED_REACH;
        const named = this.members(other).some(
          (m) => !this.notes[m].timingOnly && this.notes[m].midi === p.midi,
        );
        if (near && named) {
          const changed = this.claim(other, p, true);
          if (changed.length) return changed;
        }
      }
    }
    return fits(owner) ? this.claim(owner, p, false) : [];
  }

  private members(g: number): number[] {
    return this.groupMembers.get(this.groups[g]) ?? [];
  }

  private groupTime(g: number): number {
    return this.notes[this.groups[g]].audioTime;
  }

  private matches(g: number, midi: number | null): boolean {
    return (
      midi === null || this.members(g).some((m) => this.notes[m].timingOnly || this.notes[m].midi === midi)
    );
  }

  /** The group whose span holds `mediaTime`: simply the closest one. */
  private nearestGroup(mediaTime: number): number {
    let lo = 0;
    let hi = this.groups.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.groupTime(mid) < mediaTime) lo = mid + 1;
      else hi = mid;
    }
    if (lo === this.groups.length) return lo - 1;
    if (lo > 0 && mediaTime - this.groupTime(lo - 1) <= this.groupTime(lo) - mediaTime) return lo - 1;
    return lo;
  }

  /** Give a pluck to a group, unless what it already has is better. */
  private claim(
    g: number,
    p: { mediaTime: number; midi: number | null },
    hit: boolean,
  ): NoteResult[] {
    const i = this.groups[g];
    const off = this.offsetSec(p.mediaTime, i);
    const cur = this.members(g)
      .map((m) => this.results[m])
      .find((r) => r !== null);
    if (cur) {
      const curHit = isHit(cur.verdict);
      if (curHit && !hit) return [];
      const closer = Math.abs(off) * 1000 < Math.abs(cur.offsetMs ?? Infinity) - 0.5;
      if (curHit === hit && !closer) return [];
    }
    const unpitched = this.members(g).every((m) => this.notes[m].timingOnly);
    return this.setGroup(i, {
      verdict: hit ? judgeOffset(off, this.cfg) : "wrong",
      offsetMs: Math.round(off * 1000),
      playedMidi: unpitched ? null : p.midi,
      // Plucks arrive in order, so after the note nothing closer can come.
      final: hit && off >= 0,
    });
  }

  private setGroup(i: number, r: Omit<NoteResult, "id">): NoteResult[] {
    const changed: NoteResult[] = [];
    for (const m of this.groupMembers.get(this.groupStart[i]) ?? [i]) {
      if (this.skipped[m] || this.results[m]?.final) continue;
      const res: NoteResult = { id: this.notes[m].id, ...r };
      this.results[m] = res;
      changed.push(res);
    }
    if (changed.length) this.scanFrom = Math.min(this.scanFrom, this.firstLive());
    return changed;
  }

  /**
   * Time moved on to `mediaNow` (recording seconds). Notes whose window plus
   * grace has passed are settled: a provisional result becomes final, an
   * unheard one becomes a miss. An early hit settles sooner, as soon as nothing
   * closer than itself can still be reported.
   */
  advance(mediaNow: number): NoteResult[] {
    const changed: NoteResult[] = [];
    const deadline = (i: number) => {
      const cur = this.results[i];
      const open =
        cur && isHit(cur.verdict) ? Math.abs(cur.offsetMs ?? 0) / 1000 : this.cfg.hitWindowSec;
      return this.notes[i].audioTime + (open + this.cfg.graceSec) * this.rate;
    };
    for (let i = this.scanFrom; i < this.notes.length; i++) {
      if (this.skipped[i] || this.results[i]?.final) continue;
      if (deadline(i) > mediaNow) {
        // Sorted by time, so later notes cannot have expired either.
        if (this.notes[i].audioTime > mediaNow + this.cfg.hitWindowSec * this.rate) break;
        continue;
      }
      const cur = this.results[i];
      const res: NoteResult = cur
        ? { ...cur, final: true }
        : { id: this.notes[i].id, verdict: "miss", offsetMs: null, playedMidi: null, final: true };
      this.results[i] = res;
      changed.push(res);
    }
    this.scanFrom = this.firstLive();
    return changed;
  }

  /**
   * Settle every open note the playhead has already passed (`audioTime` at or
   * before `mediaTime`), however recently. Used when a loop wraps, so the pass
   * is complete without waiting out the last notes' grace period or touching
   * notes beyond the loop end.
   */
  settleBefore(mediaTime: number): NoteResult[] {
    const changed: NoteResult[] = [];
    for (let i = 0; i < this.notes.length; i++) {
      if (this.notes[i].audioTime > mediaTime) break;
      if (this.skipped[i] || this.results[i]?.final) continue;
      const cur = this.results[i];
      const res: NoteResult = cur
        ? { ...cur, final: true }
        : { id: this.notes[i].id, verdict: "miss", offsetMs: null, playedMidi: null, final: true };
      this.results[i] = res;
      changed.push(res);
    }
    this.scanFrom = this.firstLive();
    return changed;
  }

  /**
   * When a loop wraps at `mediaTime`: how long before the wrap, in real seconds,
   * a pluck can be and still be an early go at the loop's first note. That is
   * half the time since the last note; any earlier, it belongs to that note.
   */
  wrapLeadSec(mediaTime: number): number {
    let last = -Infinity;
    for (const g of this.groups) {
      const t = this.notes[g].audioTime;
      if (t >= mediaTime) break;
      last = t;
    }
    return (mediaTime - last) / 2 / this.rate;
  }

  /** Settle everything that is still open, e.g. when the song ends. */
  finish(): NoteResult[] {
    return this.advance(Infinity);
  }

  result(id: number): NoteResult | null {
    const i = this.index.get(id);
    return i === undefined ? null : this.results[i];
  }

  /** Every current (final or provisional) result. */
  allResults(): NoteResult[] {
    return this.results.filter((r): r is NoteResult => r !== null);
  }

  /** Totals over final results, in song order. */
  summary(): Summary {
    const s: Summary = {
      judged: 0,
      perfect: 0,
      good: 0,
      early: 0,
      late: 0,
      wrong: 0,
      miss: 0,
      hits: 0,
      accuracy: 0,
      meanOffsetMs: 0,
      spreadMs: 0,
      currentStreak: 0,
      bestStreak: 0,
      topMistake: null,
      bars: [],
      weakBars: [],
      weakRange: null,
    };
    const offsets: number[] = [];
    const bars = new Map<number, BarStat>();
    const mistakes = new Map<string, Mistake>();
    let streak = 0;

    this.notes.forEach((n, i) => {
      const r = this.results[i];
      if (!r || !r.final || this.skipped[i]) return;
      s.judged++;
      s[r.verdict]++;
      const hit = isHit(r.verdict);
      if (hit) {
        s.hits++;
        streak++;
        s.bestStreak = Math.max(s.bestStreak, streak);
        if (r.offsetMs !== null) offsets.push(r.offsetMs);
      } else {
        streak = 0;
      }
      if (r.verdict === "wrong" && r.playedMidi !== null) {
        const key = `${n.midi}>${r.playedMidi}`;
        const m = mistakes.get(key) ?? { wantedMidi: n.midi, playedMidi: r.playedMidi, count: 0 };
        m.count++;
        mistakes.set(key, m);
      }
      if (n.bar !== undefined) {
        const b = bars.get(n.bar) ?? { bar: n.bar, hits: 0, total: 0 };
        b.total++;
        if (hit) b.hits++;
        bars.set(n.bar, b);
      }
    });

    s.currentStreak = streak;
    s.accuracy = s.judged ? s.hits / s.judged : 0;
    if (offsets.length) {
      s.meanOffsetMs = offsets.reduce((a, b) => a + b, 0) / offsets.length;
      s.spreadMs = Math.sqrt(
        offsets.reduce((a, b) => a + (b - s.meanOffsetMs) ** 2, 0) / offsets.length,
      );
    }
    s.topMistake = [...mistakes.values()].sort((a, b) => b.count - a.count)[0] ?? null;
    s.bars = [...bars.values()].sort((a, b) => a.bar - b.bar);
    s.weakBars = s.bars.filter((b) => b.total >= 2 && b.hits / b.total < 0.7).map((b) => b.bar);
    s.weakRange = longestRun(s.weakBars, s.bars);
    return s;
  }
}

function longestRun(weak: number[], bars: BarStat[]): { from: number; to: number } | null {
  if (!weak.length) return null;
  const runs: number[][] = [];
  let cur: number[] = [];
  for (const b of weak) {
    if (cur.length && b === cur[cur.length - 1] + 1) cur.push(b);
    else {
      if (cur.length) runs.push(cur);
      cur = [b];
    }
  }
  runs.push(cur);
  const acc = (run: number[]) => {
    const st = bars.filter((b) => run.includes(b.bar));
    const t = st.reduce((a, b) => a + b.total, 0);
    return t ? st.reduce((a, b) => a + b.hits, 0) / t : 1;
  };
  runs.sort((a, b) => b.length - a.length || acc(a) - acc(b));
  const best = runs[0];
  return { from: best[0], to: best[best.length - 1] };
}

/** Re-exported so callers do not reach into the practice feature for it. */
export { GOOD_WINDOW_SEC };

/** Key shared by a scored note and its rendered fret number. */
export function noteKey(bar: number, voice: number, beat: number, string: number): string {
  return `${bar}:${voice}:${beat}:${string}`;
}

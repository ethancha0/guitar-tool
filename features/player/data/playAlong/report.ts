/**
 * What the coach sends to Claude about one attempt, and the guards the server
 * runs on it. Pure: built in the browser, checked again on the server, since a
 * request body is untrusted.
 *
 * Claude only rewrites the tip's text. The focus and buttons stay the ones the
 * local rules chose, so nothing here can change what a button does.
 */

import type { Attempt, AttemptContext, CoachFocus, Drill, QuickTip } from "./coach";
import { midiName, pitchClassName } from "./describe";
import { beatNumber, beatUnitQuarters, stringName, type Pattern, type PatternKind } from "./patterns";
import { TIMING_WINDOW_CONFIG, isHit, type TimingWindow } from "./playAlongSession";
import { isEmptyProfile, type PlayerProfile, type PlayStyle, type PlayerLevel } from "./playAlongSettings";
import type { ScoredNote } from "./usePlayAlong";
import { DRILL_IDS, type DrillId } from "@/features/drills/data/drills";
import type { PracticeSession } from "@/features/progress/data/practiceSessions";
import type { SoundTip } from "./soundTip";
import { CHECKS, type Check, type TakeAnalysis } from "./takeAnalysis";

export const REPORT_LIMITS = {
  title: 120,
  goal: 200,
  trackName: 60,
  troubleNotes: 48,
  recentAttempts: 10,
  lowConfidenceBars: 32,
  timeSignatures: 32,
  patterns: 5,
  cell: 40,
  soundNotes: 12,
  history: 10,
} as const;

export type Cell = string | number | boolean | null;
export interface Table {
  columns: string[];
  rows: Cell[][];
}

export interface AttemptReport {
  schemaVersion: 1;
  context: AttemptContext;
  song: {
    title: string;
    artist: string;
    track: { name: string; stringCount: number; tuning: string[] };
    timeSignatures: Array<{ fromBar: number; sig: string }>;
    barCount: number;
  };
  player: { level: PlayerLevel | null; style: PlayStyle[]; goal: string } | null;
  coveredBars: { from: number; to: number };
  speed: { playbackPercent: number; targetPercent: number };
  tempo: { writtenBpm: number; recordingBpm: number; effectiveBpm: number; beatMs: number };
  sync: { method: "dtw" | "offset"; lowConfidenceBars: number[] };
  detection: {
    checkNotes: boolean;
    latencySource: "calibrated" | "estimated";
    window: { perfectMs: number; goodMs: number; hitMs: number };
  };
  countInEnabled: boolean;
  judged: number;
  accuracyPct: number;
  verdicts: { perfect: number; good: number; early: number; late: number; wrong: number; miss: number };
  timing: { meanOffsetMs: number; spreadMs: number };
  bestStreak: number;
  weakRange: { from: number; to: number } | null;
  topMistake: { wanted: string; played: string; count: number } | null;
  stop: { fromBar: number | null; stops: number } | null;
  patterns: Pattern[];
  troubleNotes: Table;
  recentAttempts: Table;
  /**
   * How the take sounded, measured in the app from the player's own bass:
   * Claude cannot hear it. Absent when it was not measured in time.
   */
  sound?: SoundReport;
  /** Earlier days' sessions on this song, oldest first. Absent with none. */
  history?: Table;
}

export interface SoundReport {
  /** False: too few notes or too noisy, so only timing was graded. */
  reliable: boolean;
  /** Notes good on every check, percent. */
  greenPct: number;
  checks: Record<Check, { green: number; yellow: number; red: number }>;
  /** How much note loudness varies, dB (standard deviation). */
  volumeSpreadDb: number | null;
  rangOver: number;
  cutShort: number;
  /** Notes after a jump of several frets went clearly worse. */
  jumpTrouble: boolean;
  /** Notes that overloaded the input. */
  clippedNotes: number;
  weakest: Check | null;
  /** The drill the app suggests; chosen by the app, not by Claude. */
  suggestedDrill: DrillId | null;
  /** The notes that sounded furthest off, in playing order. */
  standoutNotes: Table;
}

/** One earlier attempt on this song during this visit. */
export interface RecentAttempt {
  context: AttemptContext;
  coveredFrom: number | null;
  coveredTo: number | null;
  speedPercent: number;
  accuracyPct: number;
  meanOffsetMs: number;
  judged: number;
}

export function toRecentAttempt(a: Attempt): RecentAttempt {
  return {
    context: a.context,
    coveredFrom: a.coveredBars?.from ?? null,
    coveredTo: a.coveredBars?.to ?? null,
    speedPercent: a.playbackSpeedPercent,
    accuracyPct: Math.round(a.summary.accuracy * 100),
    meanOffsetMs: Math.round(a.summary.meanOffsetMs),
    judged: a.summary.judged,
  };
}

export interface ReportContext {
  song: { title: string; artist: string };
  track: {
    name: string | null;
    /** Open-string MIDI numbers, any order. */
    tuning: readonly number[];
    barCount: number;
    timeSignatures: Array<{ fromBar: number; sig: string }>;
  };
  notes: readonly ScoredNote[];
  patterns: Pattern[];
  profile: PlayerProfile;
  /** The sync map's diagnostics, or null without one. */
  sync: {
    method: string;
    suspectRegions?: Array<{ scoreStart: number; scoreEnd: number }>;
  } | null;
  checkNotes: boolean;
  timingWindow: TimingWindow;
  latencyCalibrated: boolean;
  countInEnabled: boolean;
  /** Earlier attempts on this song, oldest first; this one is not included. */
  recent: readonly RecentAttempt[];
  /** The take's sound analysis and the tip drawn from it, when measured. */
  sound?: { analysis: TakeAnalysis; tip: SoundTip } | null;
  /** Saved sessions on this song from before this visit, oldest first. */
  history?: readonly PracticeSession[];
  /** For history's "days ago"; defaults to now. */
  now?: number;
}

const TROUBLE_COLUMNS = [
  "bar",
  "occurrence",
  "beat",
  "string",
  "fret",
  "pitch",
  "durationBeats",
  "timingOnly",
  "verdict",
  "offsetMs",
  "played",
];
const SOUND_COLUMNS = ["bar", "beat", "string", "fret", "issue", "offsetMs", "levelDb", "heldPct"];
const HISTORY_COLUMNS = ["daysAgo", "speedPercent", "bpm", "greenPct", "timingPct", "volumeGoodPct", "lengthGoodPct"];
const RECENT_COLUMNS = [
  "context",
  "coveredFrom",
  "coveredTo",
  "speedPercent",
  "accuracyPct",
  "meanOffsetMs",
  "judged",
];

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Worst first: misses and wrong notes, then the furthest off the beat. */
function troubleRank(verdict: string, offsetMs: number | null): number {
  if (verdict === "miss") return 1000;
  if (verdict === "wrong") return 900;
  return Math.abs(offsetMs ?? 0);
}

export function buildAttemptReport(attempt: Attempt, ctx: ReportContext): AttemptReport {
  const s = attempt.summary;
  const byId = new Map(ctx.notes.map((n) => [n.id, n]));
  const played = attempt.results
    .filter((r) => r.final)
    .map((r) => ({ r, n: byId.get(r.id) }))
    .filter((x): x is { r: (typeof x)["r"]; n: ScoredNote } => x.n !== undefined)
    .sort((a, b) => a.n.scoreTime - b.n.scoreTime);

  const barCount = Math.max(1, ctx.track.barCount);
  const clampBar = (b: number) => Math.min(barCount, Math.max(1, Math.round(b)));
  const coveredBars = attempt.coveredBars
    ? { from: clampBar(attempt.coveredBars.from), to: clampBar(attempt.coveredBars.to) }
    : { from: 1, to: barCount };

  // Tempo over the covered stretch. The sync map says how fast the band really
  // plays there, which can differ from what the tab says.
  const first = played[0]?.n;
  const last = played[played.length - 1]?.n;
  const writtenBpm = Math.round(first?.meta.bpm ?? 120);
  let recordingBpm = writtenBpm;
  if (first && last) {
    const scoreSpan = last.scoreTime - first.scoreTime;
    const audioSpan = last.audioTime - first.audioTime;
    if (scoreSpan > 0.5 && audioSpan > 0.5) recordingBpm = Math.round((writtenBpm * scoreSpan) / audioSpan);
  }
  const effectiveBpm = Math.max(1, Math.round((recordingBpm * attempt.playbackSpeedPercent) / 100));
  const unit = beatUnitQuarters(first?.meta.timeSig ?? [4, 4]);
  const beatMs = Math.round((60000 / effectiveBpm) * unit);

  const suspect = ctx.sync?.suspectRegions ?? [];
  const lowConfidence = new Set<number>();
  for (const { n } of played) {
    if (n.bar === undefined) continue;
    if (suspect.some((r) => n.scoreTime >= r.scoreStart && n.scoreTime <= r.scoreEnd)) {
      lowConfidence.add(n.bar);
    }
  }

  const trouble = played
    .filter(({ r }) => r.verdict !== "perfect" && r.verdict !== "good")
    .sort((a, b) => troubleRank(b.r.verdict, b.r.offsetMs) - troubleRank(a.r.verdict, a.r.offsetMs))
    .slice(0, REPORT_LIMITS.troubleNotes)
    .sort((a, b) => a.n.scoreTime - b.n.scoreTime)
    .map(({ r, n }): Cell[] => [
      n.bar ?? null,
      n.meta.occurrence,
      beatNumber(n.meta),
      n.string === undefined ? null : stringName(n.string, ctx.track.tuning),
      n.fret ?? null,
      n.timingOnly ? "muted" : midiName(n.midi),
      round2(n.meta.durationBeats),
      isHit(r.verdict) && r.playedMidi === null,
      r.verdict,
      r.offsetMs === null ? null : Math.round(r.offsetMs),
      ctx.checkNotes && r.playedMidi !== null ? midiName(r.playedMidi) : null,
    ]);

  const recent = ctx.recent.slice(-REPORT_LIMITS.recentAttempts).map((a): Cell[] => [
    a.context,
    a.coveredFrom,
    a.coveredTo,
    a.speedPercent,
    a.accuracyPct,
    a.meanOffsetMs,
    a.judged,
  ]);

  const win = TIMING_WINDOW_CONFIG[ctx.timingWindow];
  const tuning = [...ctx.track.tuning].sort((a, b) => a - b).map(pitchClassName);

  return {
    schemaVersion: 1,
    context: attempt.context,
    song: {
      title: clip(ctx.song.title, REPORT_LIMITS.title),
      artist: clip(ctx.song.artist, REPORT_LIMITS.title),
      track: {
        name: clip(ctx.track.name ?? "Bass", REPORT_LIMITS.trackName),
        stringCount: Math.max(1, tuning.length),
        tuning,
      },
      timeSignatures: ctx.track.timeSignatures
        .filter((t) => t.fromBar >= 1 && t.fromBar <= barCount)
        .slice(0, REPORT_LIMITS.timeSignatures),
      barCount,
    },
    player: isEmptyProfile(ctx.profile)
      ? null
      : {
          level: ctx.profile.level,
          style: ctx.profile.style,
          goal: clip(ctx.profile.goal.trim(), REPORT_LIMITS.goal),
        },
    coveredBars,
    speed: {
      playbackPercent: Math.round(attempt.playbackSpeedPercent),
      targetPercent: Math.round(attempt.targetSpeedPercent),
    },
    tempo: { writtenBpm, recordingBpm, effectiveBpm, beatMs },
    sync: {
      method: ctx.sync?.method.startsWith("dtw") ? "dtw" : "offset",
      lowConfidenceBars: [...lowConfidence]
        .sort((a, b) => a - b)
        .slice(0, REPORT_LIMITS.lowConfidenceBars),
    },
    detection: {
      checkNotes: ctx.checkNotes,
      latencySource: ctx.latencyCalibrated ? "calibrated" : "estimated",
      window: {
        perfectMs: Math.round(win.perfectSec * 1000),
        goodMs: Math.round(win.goodSec * 1000),
        hitMs: Math.round(win.hitWindowSec * 1000),
      },
    },
    countInEnabled: ctx.countInEnabled,
    judged: s.judged,
    accuracyPct: Math.round(s.accuracy * 100),
    verdicts: {
      perfect: s.perfect,
      good: s.good,
      early: s.early,
      late: s.late,
      wrong: s.wrong,
      miss: s.miss,
    },
    timing: { meanOffsetMs: Math.round(s.meanOffsetMs), spreadMs: Math.round(s.spreadMs) },
    bestStreak: s.bestStreak,
    weakRange: s.weakRange
      ? { from: clampBar(s.weakRange.from), to: clampBar(s.weakRange.to) }
      : null,
    topMistake:
      ctx.checkNotes && s.topMistake
        ? {
            wanted: midiName(s.topMistake.wantedMidi),
            played: midiName(s.topMistake.playedMidi),
            count: s.topMistake.count,
          }
        : null,
    stop: attempt.stop ? { fromBar: attempt.stop.fromBar, stops: attempt.stop.stops } : null,
    patterns: ctx.patterns.slice(0, REPORT_LIMITS.patterns).map((p) => ({
      ...p,
      bars: p.bars.filter((b) => b >= 1 && b <= barCount),
    })),
    troubleNotes: { columns: TROUBLE_COLUMNS, rows: trouble },
    recentAttempts: { columns: RECENT_COLUMNS, rows: recent },
    ...(ctx.sound ? { sound: soundReport(ctx.sound.analysis, ctx.sound.tip, byId, ctx.track.tuning) } : {}),
    ...(ctx.history?.length ? { history: historyTable(ctx.history, ctx.now ?? Date.now()) } : {}),
  };
}

const goodPct = (c: { green: number; yellow: number; red: number }): number | null => {
  const n = c.green + c.yellow + c.red;
  return n ? Math.round((100 * c.green) / n) : null;
};

function soundReport(
  a: TakeAnalysis,
  tip: SoundTip,
  byId: ReadonlyMap<number, ScoredNote>,
  tuning: readonly number[],
): SoundReport {
  const rank = { green: 0, yellow: 1, red: 2 } as const;
  const standout = a.notes
    .filter((n) => n.grade !== "green" && n.issue !== null && n.issue !== "missed" && byId.has(n.id))
    .sort((x, y) => rank[y.grade] - rank[x.grade] || x.dueSec - y.dueSec)
    .slice(0, REPORT_LIMITS.soundNotes)
    .sort((x, y) => x.dueSec - y.dueSec)
    .map((n): Cell[] => {
      const note = byId.get(n.id)!;
      return [
        note.bar ?? null,
        beatNumber(note.meta),
        note.string === undefined ? null : stringName(note.string, tuning),
        note.fret ?? null,
        n.issue,
        n.offsetMs === null ? null : Math.round(n.offsetMs),
        n.grades.volume === null || n.levelDb === null ? null : Math.round(n.levelDb),
        n.grades.length === null || n.lengthRatio === null ? null : Math.round(n.lengthRatio * 100),
      ];
    });
  const checks = {} as SoundReport["checks"];
  for (const c of CHECKS) checks[c] = { ...a.checks[c] };
  return {
    reliable: a.soundReliable,
    greenPct: a.greenPct,
    checks,
    volumeSpreadDb: a.volume.spreadDb,
    rangOver: a.length.rangOver,
    cutShort: a.length.cutShort,
    jumpTrouble: a.jumpTrouble,
    clippedNotes: a.clippedNotes,
    weakest: a.weakest,
    suggestedDrill: tip.drill,
    standoutNotes: { columns: SOUND_COLUMNS, rows: standout },
  };
}

function historyTable(sessions: readonly PracticeSession[], now: number): Table {
  const rows = sessions.slice(-REPORT_LIMITS.history).map((s): Cell[] => [
    Math.max(0, Math.round((now - s.createdAt) / 86_400_000)),
    s.scores.speedPercent,
    s.bpm,
    s.scores.greenPct,
    s.scores.timingPct,
    goodPct(s.scores.volume),
    goodPct(s.scores.length),
  ]);
  return { columns: HISTORY_COLUMNS, rows };
}

// --- tip text ----------------------------------------------------------------

/** The part of a tip Claude may rewrite. */
export interface TipText {
  headline: string;
  summary: string;
  drills: Drill[];
  encouragement: string;
}

/** The local tip's text and focus, sent along as Claude's draft. */
export interface TipDraft extends TipText {
  primaryFocus: CoachFocus;
}

/**
 * Hard limits. The prompt asks for less (50 / 120 / 200 / 80): a reply a
 * little over its brief is still worth showing, one far over is not. Tips are
 * one or two short sentences, so a long one loses to the local tip.
 */
export const TIP_LIMITS = {
  headline: 80,
  summary: 200,
  drillTitle: 80,
  drillSteps: 320,
  encouragement: 180,
  minDrills: 1,
  maxDrills: 4,
} as const;

export const TIP_TEXT_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    drills: {
      type: "array",
      items: {
        type: "object",
        properties: {
          patternId: { anyOf: [{ type: "string" }, { type: "null" }] },
          title: { type: "string" },
          steps: { type: "string" },
        },
        required: ["patternId", "title", "steps"],
        additionalProperties: false,
      },
    },
    encouragement: { type: "string" },
  },
  required: ["headline", "summary", "drills", "encouragement"],
  additionalProperties: false,
} as const;

export function tipDraft(tip: QuickTip): TipDraft {
  return {
    primaryFocus: tip.primaryFocus,
    headline: tip.headline,
    summary: tip.summary,
    drills: tip.drills,
    encouragement: tip.encouragement,
  };
}

/** Claude's text with the local focus and buttons, which it never changes. */
export function mergeTipText(local: QuickTip, text: TipText): QuickTip {
  return { ...local, ...text, primaryFocus: local.primaryFocus, actions: local.actions };
}

// --- guards ------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isStr = (x: unknown, max: number, min = 0): x is string =>
  typeof x === "string" && x.length <= max && x.trim().length >= min;
const isNum = (x: unknown, lo = -Infinity, hi = Infinity): x is number =>
  typeof x === "number" && Number.isFinite(x) && x >= lo && x <= hi;
const isInt = (x: unknown, lo: number, hi: number): x is number =>
  isNum(x, lo, hi) && Number.isInteger(x);
const isBool = (x: unknown): x is boolean => typeof x === "boolean";
const hasOnly = (o: Obj, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

const CONTEXTS: readonly AttemptContext[] = ["song_end", "stopped", "loop_pass"];
const FOCUSES: readonly CoachFocus[] = ["setup", "tempo", "timing", "consistency", "pitch", "momentum", "touch"];
const ISSUES = ["early", "late", "weak", "loud", "short", "long"];
const KINDS: readonly PatternKind[] = [
  "offbeat_timing",
  "position_shift",
  "string_crossing",
  "weak_string",
  "fast_notes",
];
const LEVELS = ["beginner", "intermediate", "advanced"];
const STYLES = ["fingers", "pick", "slap"];
const VERDICTS = ["perfect", "good", "early", "late", "wrong", "miss"];
const MAX_NOTES = 20000;
const MS = 10000;

function isRange(x: unknown, barCount: number): x is { from: number; to: number } {
  return (
    isObj(x) &&
    hasOnly(x, ["from", "to"]) &&
    isInt(x.from, 1, barCount) &&
    isInt(x.to, 1, barCount) &&
    x.from <= x.to
  );
}

function isPattern(x: unknown, barCount: number): x is Pattern {
  if (!isObj(x)) return false;
  return (
    hasOnly(x, [
      "id",
      "kind",
      "label",
      "n",
      "accuracyPct",
      "restAccuracyPct",
      "meanOffsetMs",
      "restMeanOffsetMs",
      "bars",
      "example",
    ]) &&
    isStr(x.id, 8, 1) &&
    KINDS.includes(x.kind as PatternKind) &&
    isStr(x.label, 80) &&
    isInt(x.n, 0, MAX_NOTES) &&
    isNum(x.accuracyPct, 0, 100) &&
    isNum(x.restAccuracyPct, 0, 100) &&
    (x.meanOffsetMs === null || isNum(x.meanOffsetMs, -MS, MS)) &&
    (x.restMeanOffsetMs === null || isNum(x.restMeanOffsetMs, -MS, MS)) &&
    Array.isArray(x.bars) &&
    x.bars.length <= 8 &&
    x.bars.every((b) => isInt(b, 1, barCount)) &&
    (x.example === null || isStr(x.example, 120))
  );
}

function isTable(x: unknown, columns: readonly string[], maxRows: number): x is Table {
  return (
    isObj(x) &&
    hasOnly(x, ["columns", "rows"]) &&
    Array.isArray(x.columns) &&
    x.columns.length === columns.length &&
    x.columns.every((c, i) => c === columns[i]) &&
    Array.isArray(x.rows) &&
    x.rows.length <= maxRows &&
    x.rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === columns.length &&
        row.every(
          (c) =>
            c === null ||
            isBool(c) ||
            isNum(c, -MAX_NOTES, MAX_NOTES) ||
            isStr(c, REPORT_LIMITS.cell),
        ),
    )
  );
}

/** Checks an untrusted request body is a report this app could have built. */
export function isAttemptReport(x: unknown): x is AttemptReport {
  if (!isObj(x) || x.schemaVersion !== 1 || !CONTEXTS.includes(x.context as AttemptContext)) {
    return false;
  }
  const song = x.song;
  if (!isObj(song) || !isInt(song.barCount, 1, 5000)) return false;
  const barCount = song.barCount;
  const track = song.track;
  if (
    !isStr(song.title, REPORT_LIMITS.title) ||
    !isStr(song.artist, REPORT_LIMITS.title) ||
    !isObj(track) ||
    !isStr(track.name, REPORT_LIMITS.trackName) ||
    !isInt(track.stringCount, 1, 12) ||
    !Array.isArray(track.tuning) ||
    track.tuning.length > 12 ||
    !track.tuning.every((t) => isStr(t, 3, 1)) ||
    !Array.isArray(song.timeSignatures) ||
    song.timeSignatures.length > REPORT_LIMITS.timeSignatures ||
    !song.timeSignatures.every(
      (t) => isObj(t) && isInt(t.fromBar, 1, barCount) && isStr(t.sig, 7, 3) && /^\d+\/\d+$/.test(t.sig),
    )
  ) {
    return false;
  }

  const p = x.player;
  if (
    p !== null &&
    !(
      isObj(p) &&
      (p.level === null || LEVELS.includes(p.level as string)) &&
      Array.isArray(p.style) &&
      p.style.length <= STYLES.length &&
      p.style.every((s) => STYLES.includes(s as string)) &&
      isStr(p.goal, REPORT_LIMITS.goal)
    )
  ) {
    return false;
  }

  const speed = x.speed;
  const tempo = x.tempo;
  const sync = x.sync;
  const det = x.detection;
  const v = x.verdicts;
  const timing = x.timing;
  if (
    !isRange(x.coveredBars, barCount) ||
    !isObj(speed) ||
    !isInt(speed.playbackPercent, 10, 400) ||
    !isInt(speed.targetPercent, 10, 400) ||
    !isObj(tempo) ||
    !isNum(tempo.writtenBpm, 1, 1000) ||
    !isNum(tempo.recordingBpm, 1, 1000) ||
    !isNum(tempo.effectiveBpm, 1, 2000) ||
    !isNum(tempo.beatMs, 1, 60000) ||
    !isObj(sync) ||
    (sync.method !== "dtw" && sync.method !== "offset") ||
    !Array.isArray(sync.lowConfidenceBars) ||
    sync.lowConfidenceBars.length > REPORT_LIMITS.lowConfidenceBars ||
    !sync.lowConfidenceBars.every((b) => isInt(b, 1, barCount)) ||
    !isObj(det) ||
    !isBool(det.checkNotes) ||
    (det.latencySource !== "calibrated" && det.latencySource !== "estimated") ||
    !isObj(det.window) ||
    !isNum(det.window.perfectMs, 0, 2000) ||
    !isNum(det.window.goodMs, 0, 2000) ||
    !isNum(det.window.hitMs, 0, 2000) ||
    !isBool(x.countInEnabled) ||
    !isInt(x.judged, 0, MAX_NOTES) ||
    !isInt(x.accuracyPct, 0, 100) ||
    !isObj(v) ||
    !VERDICTS.every((k) => isInt(v[k], 0, MAX_NOTES)) ||
    !isObj(timing) ||
    !isNum(timing.meanOffsetMs, -MS, MS) ||
    !isNum(timing.spreadMs, 0, MS) ||
    !isInt(x.bestStreak, 0, MAX_NOTES) ||
    (x.weakRange !== null && !isRange(x.weakRange, barCount))
  ) {
    return false;
  }

  const tm = x.topMistake;
  if (tm !== null && !(isObj(tm) && isStr(tm.wanted, 4, 2) && isStr(tm.played, 4, 2) && isInt(tm.count, 1, MAX_NOTES))) {
    return false;
  }
  const stop = x.stop;
  if (
    stop !== null &&
    !(isObj(stop) && (stop.fromBar === null || isInt(stop.fromBar, 1, barCount)) && isInt(stop.stops, 0, 1000))
  ) {
    return false;
  }
  return (
    Array.isArray(x.patterns) &&
    x.patterns.length <= REPORT_LIMITS.patterns &&
    x.patterns.every((pt) => isPattern(pt, barCount)) &&
    isTable(x.troubleNotes, TROUBLE_COLUMNS, REPORT_LIMITS.troubleNotes) &&
    isTable(x.recentAttempts, RECENT_COLUMNS, REPORT_LIMITS.recentAttempts) &&
    (x.sound === undefined || isSoundReport(x.sound)) &&
    (x.history === undefined || isTable(x.history, HISTORY_COLUMNS, REPORT_LIMITS.history))
  );
}

const isCounts = (x: unknown) =>
  isObj(x) && hasOnly(x, ["green", "yellow", "red"]) && ["green", "yellow", "red"].every((k) => isInt(x[k], 0, MAX_NOTES));

function isSoundReport(x: unknown): x is SoundReport {
  if (!isObj(x)) return false;
  const checks = x.checks;
  const notes = x.standoutNotes;
  return (
    hasOnly(x, [
      "reliable",
      "greenPct",
      "checks",
      "volumeSpreadDb",
      "rangOver",
      "cutShort",
      "jumpTrouble",
      "clippedNotes",
      "weakest",
      "suggestedDrill",
      "standoutNotes",
    ]) &&
    isBool(x.reliable) &&
    isInt(x.greenPct, 0, 100) &&
    isObj(checks) &&
    hasOnly(checks, CHECKS) &&
    CHECKS.every((c) => isCounts(checks[c])) &&
    (x.volumeSpreadDb === null || isNum(x.volumeSpreadDb, 0, 200)) &&
    isInt(x.rangOver, 0, MAX_NOTES) &&
    isInt(x.cutShort, 0, MAX_NOTES) &&
    isBool(x.jumpTrouble) &&
    isInt(x.clippedNotes, 0, MAX_NOTES) &&
    (x.weakest === null || CHECKS.includes(x.weakest as Check)) &&
    (x.suggestedDrill === null || DRILL_IDS.includes(x.suggestedDrill as DrillId)) &&
    isTable(notes, SOUND_COLUMNS, REPORT_LIMITS.soundNotes) &&
    (notes as Table).rows.every((r) => r[4] === null || ISSUES.includes(r[4] as string))
  );
}

function isDrill(x: unknown, patternIds: ReadonlySet<string>): x is Drill {
  return (
    isObj(x) &&
    hasOnly(x, ["patternId", "title", "steps"]) &&
    (x.patternId === null || (typeof x.patternId === "string" && patternIds.has(x.patternId))) &&
    isStr(x.title, TIP_LIMITS.drillTitle, 1) &&
    isStr(x.steps, TIP_LIMITS.drillSteps, 1)
  );
}

/** Checks Claude's reply (or a draft from the browser) before it is shown. */
export function isTipText(x: unknown, patternIds: ReadonlySet<string>): x is TipText {
  return (
    isObj(x) &&
    isStr(x.headline, TIP_LIMITS.headline, 1) &&
    isStr(x.summary, TIP_LIMITS.summary, 1) &&
    isStr(x.encouragement, TIP_LIMITS.encouragement) &&
    Array.isArray(x.drills) &&
    x.drills.length >= TIP_LIMITS.minDrills &&
    x.drills.length <= TIP_LIMITS.maxDrills &&
    x.drills.every((d) => isDrill(d, patternIds))
  );
}

export function isTipDraft(x: unknown, patternIds: ReadonlySet<string>): x is TipDraft {
  return isObj(x) && FOCUSES.includes(x.primaryFocus as CoachFocus) && isTipText(x, patternIds);
}

/** Only the text fields, in case a reply carries anything else. */
export function pickTipText(t: TipText): TipText {
  return {
    headline: t.headline.trim(),
    summary: t.summary.trim(),
    drills: t.drills.map((d) => ({ patternId: d.patternId, title: d.title.trim(), steps: d.steps.trim() })),
    encouragement: t.encouragement.trim(),
  };
}

const ACTION_TYPES = ["set_speed", "loop_bars", "enable_count_in", "adjust_timing", "retry", "open_drill"];

function isAction(x: unknown, barCount: number): boolean {
  if (!isObj(x) || !ACTION_TYPES.includes(x.type as string) || !isStr(x.label, 40)) return false;
  switch (x.type) {
    case "set_speed":
      return hasOnly(x, ["type", "label", "speedPercent"]) && isInt(x.speedPercent, 10, 400);
    case "loop_bars":
      return (
        hasOnly(x, ["type", "label", "fromBar", "toBar"]) &&
        isInt(x.fromBar, 1, barCount) &&
        isInt(x.toBar, 1, barCount) &&
        x.fromBar <= x.toBar
      );
    case "adjust_timing":
      return hasOnly(x, ["type", "label", "offsetMs"]) && isNum(x.offsetMs, -1000, 1000);
    case "open_drill":
      return hasOnly(x, ["type", "label", "drill"]) && DRILL_IDS.includes(x.drill as DrillId);
    default:
      return hasOnly(x, ["type", "label"]);
  }
}

/** A whole tip as the browser showed it, for chat context. */
export function isQuickTip(x: unknown, patternIds: ReadonlySet<string>, barCount: number): x is QuickTip {
  if (!isTipDraft(x, patternIds)) return false;
  const actions = (x as unknown as Obj).actions;
  return (
    Array.isArray(actions) &&
    actions.length <= 3 &&
    actions.every((a) => isAction(a, barCount))
  );
}

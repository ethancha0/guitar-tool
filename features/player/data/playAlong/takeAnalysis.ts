/**
 * How each note of a take sounded: on time, as loud as the rest, held as long
 * as written. Pure: samples and notes in, numbers out, so it runs in a worker
 * and in tests alike.
 *
 * Where a note was played comes from the live pluck detector (the result's
 * offset), not from a second detector here. Two detectors would disagree, and
 * the marks on the score would then contradict the grades below them.
 *
 * The sound itself is read from a loudness envelope: the take band-passed to
 * 40-400 Hz (the bass's range, which leaves out most string noise and any
 * click), then measured every 5 ms. Every threshold here is a first guess, to
 * be tuned on real takes; see docs/practice-feedback.md.
 */

export type Grade = "green" | "yellow" | "red";
export type Check = "timing" | "volume" | "length";
export const CHECKS: readonly Check[] = ["timing", "volume", "length"];
export const CHECK_NAME: Record<Check, string> = { timing: "Timing", volume: "Volume", length: "Note length" };

export type NoteIssue = "missed" | "early" | "late" | "weak" | "loud" | "short" | "long";

export const ANALYSIS = {
  hopSec: 0.005,
  bandLowHz: 40,
  bandHighHz: 400,
  timing: { goodMs: 30, badMs: 60 },
  volume: { goodDb: 3, badDb: 8 },
  /** A note has ended once it is this far below its peak... */
  decayDb: 10,
  /** ...for this long, so a dip between two cycles doesn't end it. */
  decayHoldSec: 0.02,
  /** Where the peak is looked for, after the note starts. */
  peakSkipSec: 0.01,
  peakWindowSec: 0.12,
  length: { short: 0.7, veryShort: 0.4, long: 1.25, veryLong: 1.6, slackSec: 0.04 },
  /**
   * A plucked string fades by itself. A note written longer than this is judged
   * as if it were this long, or every long note would look cut short.
   */
  maxJudgedHoldSec: 1.2,
  /** Below this many notes, loudness and length mean little. */
  minSoundNotes: 8,
  /** Notes must stand this far above the quietest moments to be measured. */
  minHeadroomDb: 20,
} as const;

export interface AnalysisNote {
  id: number;
  /** When the note was due, seconds from the take's first sample. */
  dueSec: number;
  /** Written length at the speed played, seconds. */
  lengthSec: number;
  /** Played minus due, milliseconds; null when it was not heard. */
  offsetMs: number | null;
  /** A muted (x) note: only its timing means anything. */
  timingOnly?: boolean;
  /** Reached by a jump of several frets, for the shift drill. */
  jump?: boolean;
}

export interface NoteSound {
  id: number;
  dueSec: number;
  lengthSec: number;
  /** Where it was played, seconds from the take's first sample. */
  startSec: number | null;
  offsetMs: number | null;
  /** Loudest point near the start, dB below full scale. */
  peakDb: number | null;
  /** Peak against the take's typical note, dB. Negative = quieter. */
  levelDb: number | null;
  /** How long it sounded, seconds. */
  heldSec: number | null;
  /** Held against written length. */
  lengthRatio: number | null;
  /** Still sounding when the next note began, though written shorter. */
  rangOver: boolean;
  clipped: boolean;
  jump: boolean;
  grades: { timing: Grade; volume: Grade | null; length: Grade | null };
  grade: Grade;
  issue: NoteIssue | null;
}

export interface CheckSummary {
  green: number;
  yellow: number;
  red: number;
}

export interface TakeAnalysis {
  hopSec: number;
  /** Loudness every `hopSec` from the take's first sample, dB below full scale. */
  envelopeDb: Float32Array;
  /** The quiet between notes, dB. */
  floorDb: number;
  /** The take's typical note peak, dB; null when too few notes. */
  typicalDb: number | null;
  /** Loudness and length are only graded when this is true. */
  soundReliable: boolean;
  soundWhyNot: "few-notes" | "noisy" | null;
  /** Notes that hit full scale: the input gain is too high. */
  clippedNotes: number;
  notes: NoteSound[];
  checks: Record<Check, CheckSummary>;
  /** Share of notes graded green on every check, 0..100. */
  greenPct: number;
  /** The check that went worst, when one did. */
  weakest: Check | null;
  timing: { meanOffsetMs: number; spreadMs: number };
  volume: { spreadDb: number | null };
  length: { rangOver: number; cutShort: number };
  /** Landing notes after a jump went clearly worse than the rest. */
  jumpTrouble: boolean;
}

// --- envelope --------------------------------------------------------------

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** RBJ cookbook filter, normalised. */
function biquad(kind: "lowpass" | "highpass", freq: number, sampleRate: number, q = Math.SQRT1_2): Biquad {
  const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b1 = kind === "lowpass" ? 1 - cos : -(1 + cos);
  const b0 = kind === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2;
  return { b0: b0 / a0, b1: b1 / a0, b2: b0 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

const SILENT_DB = -120;
const toDb = (rms: number) => (rms > 1e-6 ? 20 * Math.log10(rms) : SILENT_DB);

/** Band-passed loudness every `hopSec`, dB below full scale. */
export function loudnessEnvelope(
  samples: Float32Array,
  sampleRate: number,
  hopSec: number = ANALYSIS.hopSec,
): Float32Array {
  const hop = Math.max(1, Math.round(hopSec * sampleRate));
  const out = new Float32Array(Math.ceil(samples.length / hop));
  const hp = biquad("highpass", ANALYSIS.bandLowHz, sampleRate);
  const lp = biquad("lowpass", ANALYSIS.bandHighHz, sampleRate);
  let hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0;
  let lx1 = 0, lx2 = 0, ly1 = 0, ly2 = 0;
  let sum = 0;
  let n = 0;
  let frame = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const h = hp.b0 * x + hp.b1 * hx1 + hp.b2 * hx2 - hp.a1 * hy1 - hp.a2 * hy2;
    hx2 = hx1; hx1 = x; hy2 = hy1; hy1 = h;
    const y = lp.b0 * h + lp.b1 * lx1 + lp.b2 * lx2 - lp.a1 * ly1 - lp.a2 * ly2;
    lx2 = lx1; lx1 = h; ly2 = ly1; ly1 = y;
    sum += y * y;
    n++;
    if (n === hop) {
      out[frame++] = toDb(Math.sqrt(sum / n));
      sum = 0;
      n = 0;
    }
  }
  if (n > 0) out[frame++] = toDb(Math.sqrt(sum / n));
  return out;
}

// --- grading ---------------------------------------------------------------

export function timingGrade(offsetMs: number | null): Grade {
  if (offsetMs === null) return "red";
  const a = Math.abs(offsetMs);
  return a <= ANALYSIS.timing.goodMs ? "green" : a <= ANALYSIS.timing.badMs ? "yellow" : "red";
}

export function volumeGrade(levelDb: number): Grade {
  if (Math.abs(levelDb) <= ANALYSIS.volume.goodDb) return "green";
  return levelDb < -ANALYSIS.volume.badDb ? "red" : "yellow";
}

/**
 * Held for `heldSec` against `lengthSec` written. `reachedNext`: it was still
 * sounding when the next note began; `gapSec` is how far apart the two are
 * written.
 */
export function lengthGrade(
  heldSec: number,
  lengthSec: number,
  reachedNext: boolean,
  gapSec: number,
): { grade: Grade; rangOver: boolean } {
  const L = ANALYSIS.length;
  // The last note of a take rings into the stop, which says nothing.
  if (reachedNext && !Number.isFinite(gapSec)) return { grade: "green", rangOver: false };
  if (reachedNext) {
    // Written to ring into the next note: doing so is right.
    if (lengthSec >= gapSec - 0.05) return { grade: "green", rangOver: false };
    const over = heldSec - lengthSec;
    if (over > Math.max(L.slackSec, (L.veryLong - 1) * lengthSec)) return { grade: "red", rangOver: true };
    if (over > Math.max(L.slackSec, (L.long - 1) * lengthSec)) return { grade: "yellow", rangOver: true };
    return { grade: "green", rangOver: false };
  }
  const judged = Math.min(lengthSec, ANALYSIS.maxJudgedHoldSec);
  const ratio = heldSec / judged;
  if (ratio < L.veryShort) return { grade: "red", rangOver: false };
  if (ratio < L.short) return { grade: "yellow", rangOver: false };
  const over = heldSec - lengthSec;
  if (over > Math.max(L.slackSec, (L.veryLong - 1) * lengthSec)) return { grade: "red", rangOver: false };
  if (over > Math.max(L.slackSec, (L.long - 1) * lengthSec)) return { grade: "yellow", rangOver: false };
  return { grade: "green", rangOver: false };
}

const RANK: Record<Grade, number> = { green: 0, yellow: 1, red: 2 };
const worst = (gs: Array<Grade | null>): Grade =>
  gs.reduce<Grade>((w, g) => (g && RANK[g] > RANK[w] ? g : w), "green");

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function percentile(env: Float32Array, p: number): number {
  if (!env.length) return SILENT_DB;
  const s = Float32Array.from(env).sort();
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

/** A sample at full scale, or within rounding of it. */
const CLIPPED = 0.998;

/** Notes struck together share a start; this close counts as together. */
const CHORD_SEC = 0.012;

export function analyzeTake(input: {
  samples: Float32Array;
  sampleRate: number;
  notes: readonly AnalysisNote[];
}): TakeAnalysis {
  const { samples, sampleRate } = input;
  const hopSec = ANALYSIS.hopSec;
  const env = loudnessEnvelope(samples, sampleRate, hopSec);
  const frames = env.length;
  const frameAt = (sec: number) => Math.max(0, Math.min(frames, Math.round(sec / hopSec)));
  // The quietest moments: the lead-in before the first note, and gaps.
  const floorDb = percentile(env, 0.02);
  const notes = [...input.notes].sort((a, b) => a.dueSec - b.dueSec);
  const takeEnd = samples.length / sampleRate;

  const startOf = (n: AnalysisNote) => (n.offsetMs === null ? null : n.dueSec + n.offsetMs / 1000);
  /** The next note struck after `i`, skipping its chord partners. */
  const nextAfter = (i: number): AnalysisNote | null => {
    for (let k = i + 1; k < notes.length; k++) {
      if (notes[k].dueSec - notes[i].dueSec > CHORD_SEC) return notes[k];
    }
    return null;
  };

  interface Raw {
    n: AnalysisNote;
    start: number | null;
    peakDb: number | null;
    peakFrame: number;
    heldSec: number | null;
    reachedNext: boolean;
    gapSec: number;
    clipped: boolean;
  }

  const raw: Raw[] = notes.map((n, i) => {
    const start = startOf(n);
    const next = nextAfter(i);
    const nextStart = next ? (startOf(next) ?? next.dueSec) : takeEnd;
    const gapSec = next ? next.dueSec - n.dueSec : Infinity;
    const base: Raw = { n, start, peakDb: null, peakFrame: 0, heldSec: null, reachedNext: false, gapSec, clipped: false };
    if (start === null || start < 0 || start >= takeEnd) return base;

    const limit = Math.max(start + hopSec * 2, Math.min(nextStart, takeEnd));
    // A moment after the start: before it, the filter still rings with the
    // note before, and a pluck has barely faded from its peak by then.
    const a = Math.min(frames - 1, Math.floor((start + ANALYSIS.peakSkipSec) / hopSec));
    const b = Math.max(a + 1, Math.min(frameAt(start + ANALYSIS.peakWindowSec), frameAt(limit - 0.005)));
    let peakFrame = a;
    for (let f = a; f < Math.min(b, frames); f++) if (env[f] > env[peakFrame]) peakFrame = f;
    const peakDb = env[Math.min(peakFrame, frames - 1)];

    // Held until it stays `decayDb` under its peak, or the next note starts.
    const hold = Math.max(1, Math.round(ANALYSIS.decayHoldSec / hopSec));
    const end = frameAt(limit);
    let endFrame = -1;
    let below = 0;
    for (let f = peakFrame; f < end; f++) {
      if (env[f] < peakDb - ANALYSIS.decayDb) {
        below++;
        if (below >= hold) {
          endFrame = f - hold + 1;
          break;
        }
      } else below = 0;
    }
    const reachedNext = endFrame < 0;
    const heldSec = Math.max(0, (reachedNext ? limit : endFrame * hopSec) - start);

    let clipped = false;
    const s0 = Math.max(0, Math.floor(start * sampleRate));
    const s1 = Math.min(samples.length, Math.floor((start + ANALYSIS.peakWindowSec) * sampleRate));
    for (let s = s0; s < s1 && !clipped; s++) if (Math.abs(samples[s]) >= CLIPPED) clipped = true;

    return { ...base, peakDb, peakFrame, heldSec, reachedNext, clipped };
  });

  const sounded = raw.filter((r) => r.peakDb !== null && !r.n.timingOnly);
  const typicalDb = sounded.length ? median(sounded.map((r) => r.peakDb!)) : null;
  const soundWhyNot: TakeAnalysis["soundWhyNot"] =
    sounded.length < ANALYSIS.minSoundNotes
      ? "few-notes"
      : typicalDb! - floorDb < ANALYSIS.minHeadroomDb
        ? "noisy"
        : null;
  const soundReliable = soundWhyNot === null;

  const out: NoteSound[] = raw.map((r) => {
    const timing = timingGrade(r.n.offsetMs);
    const measured = soundReliable && r.peakDb !== null && !r.n.timingOnly;
    const levelDb = r.peakDb !== null && typicalDb !== null && !r.n.timingOnly ? r.peakDb - typicalDb : null;
    const volume = measured && levelDb !== null ? volumeGrade(levelDb) : null;
    const len =
      measured && r.heldSec !== null
        ? lengthGrade(r.heldSec, r.n.lengthSec, r.reachedNext, r.gapSec)
        : null;
    const grades = { timing, volume, length: len?.grade ?? null };
    const grade = worst([timing, grades.volume, grades.length]);
    return {
      id: r.n.id,
      dueSec: r.n.dueSec,
      lengthSec: r.n.lengthSec,
      startSec: r.start,
      offsetMs: r.n.offsetMs,
      peakDb: r.peakDb,
      levelDb,
      heldSec: r.heldSec,
      lengthRatio:
        r.heldSec !== null && r.n.lengthSec > 0 && !r.n.timingOnly ? r.heldSec / r.n.lengthSec : null,
      rangOver: len?.rangOver ?? false,
      clipped: r.clipped,
      jump: r.n.jump ?? false,
      grades,
      grade,
      issue: issueOf(r.n.offsetMs, grades, levelDb, len?.rangOver ?? false, r.heldSec, r.n.lengthSec),
    };
  });

  const checks = {} as Record<Check, CheckSummary>;
  for (const c of CHECKS) {
    const s: CheckSummary = { green: 0, yellow: 0, red: 0 };
    for (const n of out) {
      const g = n.grades[c];
      if (g) s[g]++;
    }
    checks[c] = s;
  }

  const heard = out.filter((n) => n.offsetMs !== null).map((n) => n.offsetMs!);
  const mean = heard.length ? heard.reduce((a, b) => a + b, 0) / heard.length : 0;
  const spread = heard.length
    ? Math.sqrt(heard.reduce((a, b) => a + (b - mean) ** 2, 0) / heard.length)
    : 0;
  const levels = soundReliable ? out.filter((n) => n.grades.volume !== null).map((n) => n.levelDb!) : [];
  const lvMean = levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : 0;

  return {
    hopSec,
    envelopeDb: env,
    floorDb,
    typicalDb,
    soundReliable,
    soundWhyNot,
    clippedNotes: out.filter((n) => n.clipped).length,
    notes: out,
    checks,
    greenPct: out.length ? Math.round((100 * out.filter((n) => n.grade === "green").length) / out.length) : 0,
    weakest: weakestCheck(checks),
    timing: { meanOffsetMs: Math.round(mean), spreadMs: Math.round(spread) },
    volume: {
      spreadDb: levels.length
        ? Math.round(10 * Math.sqrt(levels.reduce((a, b) => a + (b - lvMean) ** 2, 0) / levels.length)) / 10
        : null,
    },
    length: {
      rangOver: out.filter((n) => n.rangOver && n.grades.length !== "green").length,
      cutShort: out.filter((n) => n.issue === "short").length,
    },
    jumpTrouble: jumpTrouble(out),
  };
}

function issueOf(
  offsetMs: number | null,
  grades: NoteSound["grades"],
  levelDb: number | null,
  rangOver: boolean,
  heldSec: number | null,
  lengthSec: number,
): NoteIssue | null {
  if (offsetMs === null) return "missed";
  // The worst check names the issue; timing first on a tie, then volume.
  const order: Check[] = ["timing", "volume", "length"];
  let pick: Check | null = null;
  for (const c of order) {
    const g = grades[c];
    if (g && g !== "green" && (pick === null || RANK[g] > RANK[grades[pick]!])) pick = c;
  }
  switch (pick) {
    case "timing":
      return offsetMs < 0 ? "early" : "late";
    case "volume":
      return (levelDb ?? 0) < 0 ? "weak" : "loud";
    case "length":
      return rangOver || (heldSec ?? 0) > lengthSec ? "long" : "short";
    default:
      return null;
  }
}

/** Off-target share for a check: yellow counts once, red twice. */
export function checkTrouble(s: CheckSummary): number {
  const n = s.green + s.yellow + s.red;
  return n ? (s.yellow + 2 * s.red) / (2 * n) : 0;
}

/** Below this, a check went fine. */
const TROUBLE_MIN = 0.12;

function weakestCheck(checks: Record<Check, CheckSummary>): Check | null {
  let best: Check | null = null;
  let score = TROUBLE_MIN;
  for (const c of CHECKS) {
    const t = checkTrouble(checks[c]);
    if (t > score) {
      best = c;
      score = t;
    }
  }
  return best;
}

/** Landings after a jump go clearly worse than the other notes. */
function jumpTrouble(notes: readonly NoteSound[]): boolean {
  const jumps = notes.filter((n) => n.jump);
  const rest = notes.filter((n) => !n.jump);
  if (jumps.length < 3 || rest.length < 3) return false;
  const bad = (xs: readonly NoteSound[]) => xs.filter((n) => n.grade !== "green").length / xs.length;
  return bad(jumps) >= 0.5 && bad(jumps) - bad(rest) >= 0.25;
}

// --- comparing takes ---------------------------------------------------------

/**
 * Maps a time in one take onto another by the notes both share (matched by
 * id), so an earlier take can be drawn behind this one even at another speed.
 * Pairs are `[from, to]` due times; outside them it carries on at the slope of
 * the nearest pair.
 */
export function noteTimeMap(pairs: ReadonlyArray<readonly [number, number]>): ((t: number) => number) | null {
  const p = [...pairs].sort((a, b) => a[0] - b[0]).filter((x, i, a) => i === 0 || x[0] > a[i - 1][0] + 1e-4);
  if (!p.length) return null;
  if (p.length === 1) return (t) => t + (p[0][1] - p[0][0]);
  const slope = (i: number) => (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]);
  return (t) => {
    if (t <= p[0][0]) return p[0][1] + (t - p[0][0]) * slope(0);
    const last = p.length - 1;
    if (t >= p[last][0]) return p[last][1] + (t - p[last][0]) * slope(last - 1);
    let lo = 0;
    let hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (p[mid][0] <= t) lo = mid;
      else hi = mid;
    }
    return p[lo][1] + (t - p[lo][0]) * slope(lo);
  };
}

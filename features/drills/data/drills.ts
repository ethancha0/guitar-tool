/**
 * Drills: short generated parts that work on one thing, graded by the same
 * timing, volume and length checks as a song take. Pure.
 *
 * A drill is played against its own click track, made here as a WAV and
 * played through an `<audio>` element, the path songs use. So the timing the
 * player measured with Play Along's "Measure" applies unchanged, and the
 * scoring, take recording and analysis run exactly as they do for a song.
 */

import type { Check } from "@/features/player/data/playAlong/takeAnalysis";
import { encodeWav } from "@/features/player/data/playAlong/wav";

export type DrillId = "even-eighths" | "long-short" | "finger-check" | "the-shift";
export const DRILL_IDS: readonly DrillId[] = ["even-eighths", "long-short", "finger-check", "the-shift"];

export interface DrillInfo {
  id: DrillId;
  title: string;
  /** What the player does, one sentence. */
  does: string;
  /** What it is for, one sentence. */
  why: string;
  graded: Check[];
  defaultBpm: number;
}

export const DRILLS: Record<DrillId, DrillInfo> = {
  "even-eighths": {
    id: "even-eighths",
    title: "Even 8ths",
    does: "Play the open A string twice per click for one minute.",
    why: "Makes every note land on time and come out the same loudness.",
    graded: ["timing", "volume"],
    defaultBpm: 70,
  },
  "long-short": {
    id: "long-short",
    title: "Long, then short",
    does: "Four notes you let ring, then four you stop halfway, on D (A string, fret 5).",
    why: "Teaches you to end each note on purpose, not just start it.",
    graded: ["length"],
    defaultBpm: 70,
  },
  "finger-check": {
    id: "finger-check",
    title: "Finger check",
    does: "Pluck the open A with your index finger only, then your middle finger only.",
    why: "Shows whether one plucking finger is weaker than the other.",
    graded: ["volume"],
    defaultBpm: 70,
  },
  "the-shift": {
    id: "the-shift",
    title: "The shift",
    does: "On the A string: fret 1, stop it, jump to fret 5 right on the next click.",
    why: "Trains the hand jump so the note you land on is on time and full.",
    graded: ["timing", "volume"],
    defaultBpm: 60,
  },
};

export const MIN_DRILL_BPM = 40;
export const MAX_DRILL_BPM = 200;
export const BPM_STEP = 5;

export function clampBpm(bpm: number): number {
  return Math.max(MIN_DRILL_BPM, Math.min(MAX_DRILL_BPM, Math.round(bpm)));
}

/** Standard 4-string bass, string 1 = lowest. */
const OPEN_MIDI = [28, 33, 38, 43];
const A_STRING = 2;

export type Finger = "index" | "middle";

export interface DrillNote {
  id: number;
  /** From the first beat after the count-in, in beats. */
  beat: number;
  lengthBeats: number;
  /** 1 = lowest string. */
  string: number;
  fret: number;
  midi: number;
  /** For the finger check: which plucking finger. */
  finger?: Finger;
  /** Reached by a jump of several frets. */
  jump?: boolean;
}

export interface DrillCue {
  /** Shown from this beat on. */
  beat: number;
  text: string;
}

export interface DrillScore {
  id: DrillId;
  bpm: number;
  beatsPerBar: number;
  bars: number;
  notes: DrillNote[];
  cues: DrillCue[];
}

const BEATS_PER_BAR = 4;

function note(id: number, beat: number, lengthBeats: number, fret: number, extra: Partial<DrillNote> = {}): DrillNote {
  return { id, beat, lengthBeats, string: A_STRING, fret, midi: OPEN_MIDI[A_STRING - 1] + fret, ...extra };
}

/** Whole bars lasting at least `sec` at `bpm`. */
function barsFor(sec: number, bpm: number): number {
  return Math.max(1, Math.ceil((sec * bpm) / 60 / BEATS_PER_BAR));
}

export function buildDrill(id: DrillId, bpmIn: number): DrillScore {
  const bpm = clampBpm(bpmIn);
  const notes: DrillNote[] = [];
  const cues: DrillCue[] = [];
  let bars = 0;
  switch (id) {
    case "even-eighths": {
      bars = barsFor(60, bpm);
      for (let b = 0; b < bars * BEATS_PER_BAR * 2; b++) notes.push(note(notes.length, b / 2, 0.5, 0));
      cues.push({ beat: 0, text: "Two even notes per click, all the same loudness" });
      break;
    }
    case "long-short": {
      bars = 8;
      for (let bar = 0; bar < bars; bar++) {
        const long = bar % 2 === 0;
        for (let k = 0; k < BEATS_PER_BAR; k++) {
          notes.push(note(notes.length, bar * BEATS_PER_BAR + k, long ? 1 : 0.5, 5));
        }
        cues.push({
          beat: bar * BEATS_PER_BAR,
          text: long ? "Let each note ring until the next" : "Short: stop each note halfway to the next click",
        });
      }
      break;
    }
    case "finger-check": {
      const half = barsFor(10, bpm);
      bars = half * 2;
      for (let b = 0; b < bars * BEATS_PER_BAR; b++) {
        notes.push(note(notes.length, b, 1, 0, { finger: b < half * BEATS_PER_BAR ? "index" : "middle" }));
      }
      cues.push({ beat: 0, text: "Index finger only" });
      cues.push({ beat: half * BEATS_PER_BAR, text: "Now middle finger only" });
      break;
    }
    case "the-shift": {
      bars = 8;
      for (let b = 0; b < bars * BEATS_PER_BAR; b++) {
        const landing = b % 2 === 1;
        notes.push(note(notes.length, b, 0.5, landing ? 5 : 1, { jump: landing }));
      }
      cues.push({ beat: 0, text: "Fret 1, stop it, land on fret 5 right on the click" });
      break;
    }
  }
  return { id, bpm, beatsPerBar: BEATS_PER_BAR, bars, notes, cues };
}

export const beatSec = (bpm: number) => 60 / bpm;

/** The cue in force at `beat`. */
export function cueAt(score: DrillScore, beat: number): DrillCue | null {
  let cue: DrillCue | null = null;
  for (const c of score.cues) if (c.beat <= beat + 1e-6) cue = c;
  return cue;
}

// --- click track ---------------------------------------------------------------

export type ClickKind = "accent" | "beat" | "offbeat";

export interface DrillAudio {
  bytes: Uint8Array<ArrayBuffer>;
  /** Where beat 0 of the drill (after the count-in) is in the file, seconds. */
  firstBeatSec: number;
  /** The count-in clicks, seconds into the file. */
  countInSec: number[];
  durationSec: number;
}

/** Silence before the count-in, so the start is never clipped. */
export const LEAD_IN_SEC = 0.6;
/** After the last beat: the last note rings, and the take keeps its tail. */
export const TAIL_SEC = 1.5;

/**
 * The drill's click: one bar of count-in, then the click through every bar,
 * beat 1 accented, and optionally a softer click on each "and".
 */
export function makeDrillAudio(
  score: DrillScore,
  opts: { eighths?: boolean; sampleRate?: number } = {},
): DrillAudio {
  return makeClickTrack(score, opts);
}

/**
 * The same click for anything with a tempo, a bar length and a number of bars:
 * the coach's exercises and tab sections use it too, so they share the drills'
 * timing path.
 */
export function makeClickTrack(
  score: Pick<DrillScore, "bpm" | "beatsPerBar" | "bars">,
  opts: { eighths?: boolean; sampleRate?: number; countInBars?: number } = {},
): DrillAudio {
  const sr = opts.sampleRate ?? 44100;
  const beat = beatSec(score.bpm);
  const countInBeats = score.beatsPerBar * Math.max(1, opts.countInBars ?? 1);
  const firstBeatSec = LEAD_IN_SEC + countInBeats * beat;
  const totalBeats = score.bars * score.beatsPerBar;
  const durationSec = firstBeatSec + totalBeats * beat + TAIL_SEC;
  const clicks: Array<{ t: number; kind: ClickKind }> = [];
  const countInSec: number[] = [];
  for (let b = 0; b < countInBeats; b++) {
    const t = LEAD_IN_SEC + b * beat;
    countInSec.push(t);
    clicks.push({ t, kind: b % score.beatsPerBar === 0 ? "accent" : "beat" });
  }
  for (let b = 0; b < totalBeats; b++) {
    const t = firstBeatSec + b * beat;
    clicks.push({ t, kind: b % score.beatsPerBar === 0 ? "accent" : "beat" });
    if (opts.eighths) clicks.push({ t: t + beat / 2, kind: "offbeat" });
  }
  const pcm = renderClicks(clicks, durationSec, sr);
  return { bytes: encodeWav(pcm, sr), firstBeatSec, countInSec, durationSec };
}

/**
 * A soft knock, for earphones: plain tones, high enough to stand clear of the bass
 * and no higher. It was a square wave at 1000 and 1600 Hz, which was piercing.
 */
export const CLICK = {
  accent: { freq: 880, amp: 0.36 },
  beat: { freq: 660, amp: 0.26 },
  offbeat: { freq: 550, amp: 0.14 },
} as const;
const CLICK_SEC = 0.045;
/** Fades in this fast, so it doesn't snap; far too short to move the beat. */
const CLICK_ATTACK_SEC = 0.0015;

function renderClicks(clicks: Array<{ t: number; kind: ClickKind }>, durationSec: number, sr: number): Int16Array {
  const pcm = new Int16Array(Math.round(durationSec * sr));
  const len = Math.round(CLICK_SEC * sr);
  const attack = CLICK_ATTACK_SEC * sr;
  for (const { t, kind } of clicks) {
    const { freq, amp } = CLICK[kind];
    const start = Math.round(t * sr);
    for (let i = 0; i < len && start + i < pcm.length; i++) {
      const env = Math.min(1, i / attack) * Math.exp((-6 * i) / len);
      pcm[start + i] = Math.round(amp * 32767 * env * Math.sin((2 * Math.PI * freq * i) / sr));
    }
  }
  return pcm;
}

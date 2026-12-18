/**
 * One plain tip from a take's sound grades: what went worst, and the drill
 * that works on it. Two short sentences a beginner gets at a glance (see
 * docs/coach.md); the numbers stay behind a tap. Pure.
 */

import type { DrillId } from "@/features/drills/data/drills";
import type { Check, TakeAnalysis } from "./takeAnalysis";

export interface SoundTip {
  /** What the tip is about: a check, a jump, the input level, or nothing wrong. */
  topic: Check | "shift" | "gain" | "clean" | "close";
  /** The drill to try, if another one would help. */
  drill: DrillId | null;
  headline: string;
  summary: string;
}

/** At least this share of green notes earns a faster try. */
export const SPEED_UP_GREEN_PCT = 90;
/** Below this, a drill is too fast for now. */
const SLOW_DOWN_GREEN_PCT = 60;
/** A mean timing offset past this is a lean, not scatter. */
const LEAN_MS = 15;
/** Clipped notes before blaming the input level. */
const CLIPPED_NOTES = 3;
const FINGER_GAP_DB = 3;

export interface SoundTipOptions {
  /** The drill this take was, when it was one. */
  drill?: DrillId;
  /** Finger check: index minus middle, dB. */
  fingerGapDb?: number | null;
}

export function soundTip(a: TakeAnalysis, opts: SoundTipOptions = {}): SoundTip {
  if (a.clippedNotes >= CLIPPED_NOTES) {
    return {
      topic: "gain",
      drill: null,
      headline: "Your bass is too loud going in.",
      summary: "Turn the gain knob on your interface down a little.",
    };
  }

  const gap = opts.fingerGapDb;
  if (opts.drill === "finger-check" && gap !== null && gap !== undefined && Math.abs(gap) >= FINGER_GAP_DB) {
    const weaker = gap < 0 ? "index" : "middle";
    return {
      topic: "volume",
      drill: null,
      headline: `Your ${weaker} finger plucks softer.`,
      summary: `Play a few with just your ${weaker} finger until it sounds as strong.`,
    };
  }

  if (a.greenPct >= SPEED_UP_GREEN_PCT) {
    return {
      topic: "clean",
      drill: null,
      headline: "Nice and even!",
      summary: "Try it 5 BPM faster.",
    };
  }

  const inDrill = opts.drill !== undefined;
  const drillAdvice = (other: string): string =>
    inDrill
      ? a.greenPct < SLOW_DOWN_GREEN_PCT
        ? "Slow it down by 10 BPM and go again."
        : other
      : other;

  if (a.jumpTrouble && !inDrill) {
    return {
      topic: "shift",
      drill: "the-shift",
      headline: "The notes after a big jump slipped.",
      summary: "Try The shift drill to land the jump right on the click.",
    };
  }

  switch (a.weakest) {
    case "timing": {
      const m = a.timing.meanOffsetMs;
      return {
        topic: "timing",
        drill: inDrill ? null : "even-eighths",
        headline:
          m <= -LEAN_MS
            ? "You're a little ahead of the click."
            : m >= LEAN_MS
              ? "You're a little behind the click."
              : "Some notes came in early or late.",
        summary: drillAdvice(
          inDrill
            ? "Count along out loud and pluck right on each click."
            : "Try Even 8ths and land each note right on the click.",
        ),
      };
    }
    case "volume": {
      const weak = a.notes.filter((n) => n.issue === "weak").length;
      const loud = a.notes.filter((n) => n.issue === "loud").length;
      return {
        topic: "volume",
        drill: inDrill ? null : "finger-check",
        headline: weak >= loud ? "Some notes came out much quieter." : "Some notes came out much louder.",
        summary: drillAdvice(
          inDrill
            ? "Pluck every note with the same push."
            : "Try Finger check to make every pluck the same.",
        ),
      };
    }
    case "length": {
      const ringing = a.length.rangOver >= a.length.cutShort;
      return {
        topic: "length",
        drill: inDrill ? null : "long-short",
        headline: ringing ? "Some notes kept ringing into the next one." : "Some notes stopped too soon.",
        summary: drillAdvice(
          ringing
            ? inDrill
              ? "Lift your fretting finger a little to stop each short note."
              : "Try Long, then short, and lift your finger to stop each note."
            : inDrill
              ? "Keep your finger down until the next note."
              : "Try Long, then short, and hold each note until the next.",
        ),
      };
    }
    default:
      return {
        topic: "close",
        drill: null,
        headline: "Almost there!",
        summary: drillAdvice("Go again and keep every note even."),
      };
  }
}

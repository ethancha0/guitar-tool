/**
 * The practice coach's local brain: decides whether an attempt is worth
 * coaching, what to focus on, which buttons to offer, and writes a specific
 * tip with drills from the detected patterns. It works with no network; a
 * later phase lets Claude rewrite the text, never the focus or the buttons.
 * Pure.
 */

import { snapSpeedPercent, SPEED_KEYBOARD_PERCENT_MAX } from "../playbackSpeed";
import { DRILLS, type DrillId } from "@/features/drills/data/drills";
import { pitchClassName } from "./describe";
import type { SoundTip } from "./soundTip";
import type { Pattern, PatternKind } from "./patterns";
import type { NoteResult, Summary } from "./playAlongSession";
import {
  fasterSpeed,
  isCleanPass,
  slowerSpeed,
  STABILITY_MIN_NOTES,
  type StopCause,
} from "./stability";

export type AttemptContext = "song_end" | "stopped" | "loop_pass";

/** One finished stretch of playing: a song end, a stop, or one loop pass. */
export interface Attempt {
  /** Increments with every attempt, so consumers can tell them apart. */
  id: number;
  context: AttemptContext;
  summary: Summary;
  results: NoteResult[];
  /** Lowest and highest bar among the judged notes. */
  coveredBars: { from: number; to: number } | null;
  /** Speed it was played at, before any auto-ramp. */
  playbackSpeedPercent: number;
  /** Speed the player is climbing back to. */
  targetSpeedPercent: number;
  /** Loop passes: the speed the clean-pass ramp moved to, if it did. */
  rampedTo: number | null;
  stop: { cause: StopCause; fromBar: number | null; stops: number } | null;
}

export type CoachFocus = "setup" | "tempo" | "timing" | "consistency" | "pitch" | "momentum" | "touch";

export type CoachAction =
  | { type: "set_speed"; speedPercent: number; label: string }
  | { type: "loop_bars"; fromBar: number; toBar: number; label: string }
  | { type: "enable_count_in"; label: string }
  | { type: "adjust_timing"; offsetMs: number; label: string }
  | { type: "retry"; label: string }
  | { type: "open_drill"; drill: DrillId; label: string };

export interface Drill {
  /** The pattern this drill works on, or null for a general drill. */
  patternId: string | null;
  title: string;
  steps: string;
}

export interface QuickTip {
  headline: string;
  summary: string;
  primaryFocus: CoachFocus;
  actions: CoachAction[];
  drills: Drill[];
  encouragement: string;
}

export interface CoachInput {
  attempt: Attempt;
  patterns: Pattern[];
  checkNotes: boolean;
  countInEnabled: boolean;
  /** How the take sounded, once measured (see `soundTip.ts`). */
  sound?: SoundTip | null;
}

/** Sound tips the coach passes on; timing is already the coach's own. */
const TOUCH_TOPICS: ReadonlyArray<SoundTip["topic"]> = ["volume", "length", "shift", "gain"];

/** A short loop pass is still worth a tip, just a noisier one. */
export const LOOP_PASS_MIN_NOTES = 4;
export const MAX_ACTIONS = 3;
export const MAX_LOOP_PASS_ACTIONS = 2;
export const MAX_DRILLS = 2;

/** Setup delay: notes land consistently off by this much... */
const SETUP_OFFSET_MS = 60;
/** ...with no more spread than this. */
const SETUP_SPREAD_MS = 35;
const SETUP_MIN_HITS = 6;
/** Nearer the beat than this on average counts as on it. */
export const TIMING_OFFSET_MS = 40;
const TIMING_MIN_NOTES = 4;

export function isCoachable(a: Attempt): boolean {
  const judged = a.summary.judged;
  switch (a.context) {
    case "song_end":
      return judged >= STABILITY_MIN_NOTES;
    case "stopped":
      return a.stop?.cause === "playing" && judged >= STABILITY_MIN_NOTES;
    case "loop_pass":
      return judged >= LOOP_PASS_MIN_NOTES;
  }
}

export function quickTipFromAttempt(input: CoachInput): QuickTip {
  const { attempt, patterns, checkNotes, countInEnabled, sound } = input;
  const s = attempt.summary;
  const pct = Math.round(s.accuracy * 100);
  const current = attempt.playbackSpeedPercent;
  const ctx = attempt.context;

  const actions: CoachAction[] = [];
  const addAction = (a: CoachAction) => {
    if (actions.some((x) => x.type === a.type)) return;
    actions.push(a);
  };
  // Widened so TypeScript does not narrow it to null across the closure below.
  let focus = null as CoachFocus | null;
  let timingDirection = null as "rushing" | "dragging" | null;
  const match = (f: CoachFocus) => {
    if (focus === null) focus = f;
  };

  // 1. Every note off by about the same amount: the setup's delay, not the player.
  if (
    s.hits >= SETUP_MIN_HITS &&
    Math.abs(s.meanOffsetMs) >= SETUP_OFFSET_MS &&
    s.spreadMs <= SETUP_SPREAD_MS
  ) {
    match("setup");
    addAction({
      type: "adjust_timing",
      offsetMs: medianHitOffset(attempt.results) ?? Math.round(s.meanOffsetMs),
      label: "Adjust timing",
    });
  } else {
    // 2. Too much slipping: slow down, and loop the hardest bars.
    if (pct < 70 || s.miss >= 0.2 * s.judged) {
      match("tempo");
      addSlower(addAction, current);
      if (s.weakRange) addAction(loopAction(s.weakRange));
    }
    // 3–4. Consistently ahead of or behind the beat.
    if (s.meanOffsetMs <= -TIMING_OFFSET_MS && s.early >= TIMING_MIN_NOTES) {
      match("timing");
      timingDirection = "rushing";
      if (!countInEnabled) addAction({ type: "enable_count_in", label: "Turn on count-in" });
    } else if (s.meanOffsetMs >= TIMING_OFFSET_MS && s.late >= TIMING_MIN_NOTES) {
      match("timing");
      timingDirection = "dragging";
      if (!countInEnabled) addAction({ type: "enable_count_in", label: "Turn on count-in" });
      if (pct < 80) addSlower(addAction, current);
    }
    // 5. A run of weak bars to loop.
    if (s.weakRange) {
      match("consistency");
      addAction(loopAction(s.weakRange));
    }
    // 6. The same wrong note, again and again.
    if (checkNotes && s.topMistake && s.topMistake.count >= 2) match("pitch");
    // 7. Right notes on time, but they sounded uneven, cut short or left ringing.
    // Wrong notes, misses and timing come first: only a run that is otherwise
    // fine gets a tip about touch.
    if (focus === null && sound && TOUCH_TOPICS.includes(sound.topic)) {
      match("touch");
      if (sound.drill && ctx !== "loop_pass") {
        addAction({ type: "open_drill", drill: sound.drill, label: `Try ${DRILLS[sound.drill].title}` });
      }
    }
    // 8. A clean pass earns a step back toward full speed.
    if (isCleanPass(s)) {
      match("momentum");
      const faster = snap(fasterSpeed(current, attempt.targetSpeedPercent));
      if (faster > current && !actions.some((a) => a.type === "set_speed")) {
        addAction({ type: "set_speed", speedPercent: faster, label: `Go up to ${faster}%` });
      }
    }
  }
  const primaryFocus: CoachFocus = focus ?? "consistency";

  if (ctx === "song_end" && actions.length < MAX_ACTIONS) {
    addAction({ type: "retry", label: "Play again" });
  }
  const finalActions = limitActions(actions, ctx, current);

  const drills = [
    ...patterns.slice(0, MAX_DRILLS - 1).map((p) => patternDrill(p, attempt)),
    focusDrill(primaryFocus, attempt, timingDirection),
  ].slice(0, MAX_DRILLS);

  const touch = primaryFocus === "touch" && sound ? sound : null;
  return {
    headline: touch ? touch.headline : headline(primaryFocus, timingDirection, pct),
    summary: touch ? touch.summary : summaryText(primaryFocus, timingDirection, attempt, patterns[0]),
    primaryFocus,
    actions: finalActions,
    drills,
    encouragement: encouragement(primaryFocus, s),
  };
}

// --- actions -------------------------------------------------------------------

/** Speeds the player's controls can actually show (5% steps). */
function snap(percent: number): number {
  return snapSpeedPercent(percent, SPEED_KEYBOARD_PERCENT_MAX);
}

function addSlower(add: (a: CoachAction) => void, current: number) {
  const slower = snap(slowerSpeed(current));
  if (slower < current) add({ type: "set_speed", speedPercent: slower, label: `Slow to ${slower}%` });
}

function loopAction(r: { from: number; to: number }): CoachAction {
  return {
    type: "loop_bars",
    fromBar: r.from,
    toBar: r.to,
    label: r.from === r.to ? `Loop bar ${r.from}` : `Loop bars ${r.from}–${r.to}`,
  };
}

/**
 * Stops already show their own buttons, so the tip adds none there. Loop passes
 * keep playing: only gentle changes, and never faster (the auto-ramp does that).
 */
function limitActions(
  actions: CoachAction[],
  ctx: AttemptContext,
  current: number,
): CoachAction[] {
  if (ctx === "stopped") return [];
  if (ctx === "loop_pass") {
    return actions
      .filter(
        (a) =>
          a.type === "enable_count_in" ||
          a.type === "adjust_timing" ||
          (a.type === "set_speed" && a.speedPercent < current),
      )
      .slice(0, MAX_LOOP_PASS_ACTIONS);
  }
  return actions.slice(0, MAX_ACTIONS);
}

function medianHitOffset(results: readonly NoteResult[]): number | null {
  const offs = results
    .filter((r) => r.final && r.offsetMs !== null && r.verdict !== "miss" && r.verdict !== "wrong")
    .map((r) => r.offsetMs as number)
    .sort((a, b) => a - b);
  if (!offs.length) return null;
  const m = offs.length >> 1;
  return Math.round(offs.length % 2 ? offs[m] : (offs[m - 1] + offs[m]) / 2);
}

// --- wording -------------------------------------------------------------------

function barsText(r: { from: number; to: number } | null | undefined): string | null {
  if (!r) return null;
  return r.from === r.to ? `bar ${r.from}` : `bars ${r.from}–${r.to}`;
}

function barListText(bars: number[]): string {
  if (!bars.length) return "those bars";
  if (bars.length === 1) return `bar ${bars[0]}`;
  const contiguous = bars.every((b, i) => i === 0 || b === bars[i - 1] + 1);
  if (contiguous) return `bars ${bars[0]}–${bars[bars.length - 1]}`;
  return `bars ${bars.slice(0, 4).join(", ")}`;
}

/**
 * The tip is read in a glance by someone holding a bass, often a beginner: one
 * short sentence for what happened and one for what to do. No milliseconds,
 * percentages or jargon; those stay on the score and in the results.
 */
function headline(
  focus: CoachFocus,
  dir: "rushing" | "dragging" | null,
  pct: number,
): string {
  switch (focus) {
    case "setup":
      return "Your playing is steady. The app is set up a bit off.";
    case "tempo":
      return "That was a bit too fast for now.";
    case "timing":
      return dir === "rushing" ? "You're playing a little early." : "You're playing a little late.";
    case "consistency":
      return pct >= 80 ? "Almost there!" : "Good start.";
    case "pitch":
      return "One note keeps coming out wrong.";
    case "momentum":
      return "Nice, that was clean!";
    case "touch":
      return "The notes are right. Now make them sound even.";
  }
}

/** The one thing to do about the clearest trouble spot. */
const PATTERN_ADVICE: Record<PatternKind, (p: Pattern, where: string) => string> = {
  offbeat_timing: (_, where) =>
    `In ${where}, count "1-and-2-and" out loud to catch the notes between the beats.`,
  position_shift: (_, where) => `In ${where}, practise the big hand jump by itself, slowly.`,
  string_crossing: (_, where) => `In ${where}, slow down where you change strings.`,
  weak_string: (p, where) =>
    `${p.label} are slipping, so play just those slowly in ${where}.`,
  fast_notes: (_, where) => `Play the fast notes in ${where} slowly until they feel easy.`,
};

function summaryText(
  focus: CoachFocus,
  dir: "rushing" | "dragging" | null,
  a: Attempt,
  top: Pattern | undefined,
): string {
  const s = a.summary;
  switch (focus) {
    case "setup":
      return "Press Adjust timing to fix it.";
    case "timing":
      return dir === "rushing"
        ? "Tap your foot and wait for each tap before you pluck."
        : "Tap your foot and get your finger ready before each tap.";
    case "pitch": {
      if (!s.topMistake) return "Check each fret before you pluck.";
      const { wantedMidi, playedMidi } = s.topMistake;
      const wanted = pitchClassName(wantedMidi);
      const played = pitchClassName(playedMidi);
      return wanted === played
        ? `You're playing ${wanted} too ${playedMidi > wantedMidi ? "high" : "low"}, so check the string and fret on the tab.`
        : `You're playing ${played} where the tab says ${wanted}, so check that fret.`;
    }
    case "momentum":
      return a.playbackSpeedPercent < a.targetSpeedPercent
        ? "Try it a little faster next."
        : "Keep it up, or move on to the next part.";
    case "touch":
      return "Listen to each note: same loudness, and stop it where the tab says.";
    case "tempo":
    case "consistency": {
      if (top) return PATTERN_ADVICE[top.kind](top, barListText(top.bars));
      const where = barsText(s.weakRange);
      if (focus === "tempo") {
        return where
          ? `Slow down and play just ${where} until it feels easy.`
          : "Slow down until it feels easy, then speed back up.";
      }
      return where
        ? `Play just ${where} a few more times.`
        : "Play it a few more times and it will settle.";
    }
  }
}

function encouragement(focus: CoachFocus, s: Summary): string {
  if (focus === "momentum") return `Best streak: ${s.bestStreak} notes. Keep it rolling.`;
  if (focus === "setup") return "Once the timing is set, these will count as on time.";
  if (focus === "touch") return "Getting the notes right was the hard part. This is polish.";
  if (s.bestStreak >= 8) return `You strung ${s.bestStreak} notes together. That's the feel to chase.`;
  return "Slow and right beats fast and messy. You'll get there.";
}

// --- drills --------------------------------------------------------------------

type PatternDrill = (p: Pattern, a: Attempt) => Omit<Drill, "patternId">;

function direction(p: Pattern): string {
  if (p.meanOffsetMs === null || p.restMeanOffsetMs === null) return "";
  const diff = p.meanOffsetMs - p.restMeanOffsetMs;
  if (Math.abs(diff) < 25) return "";
  return ` You play them a little ${diff > 0 ? "late" : "early"}, so aim to land right on the count.`;
}

const PATTERN_DRILLS: Record<PatternKind, PatternDrill> = {
  offbeat_timing: (p) => ({
    title: "Count the notes in between",
    steps: `Loop ${barListText(p.bars)} and count "1-and-2-and" out loud. Play only the notes on the "and"s first, then add the rest back.${direction(p)}`,
  }),
  position_shift: (p) => ({
    title: "Practise the hand jump by itself",
    steps: `Play just the shift${p.example ? ` (${p.example})` : ""} as a two-note pair, 10 times slowly. Look at the target fret before you move, and start moving as the previous note ends.`,
  }),
  string_crossing: (p) => ({
    title: "Change strings slowly",
    steps: `In ${barListText(p.bars)}, play each change of string${p.example ? ` (like ${p.example})` : ""} as a slow pair of notes. Keep your plucking fingers alternating, and mute the string you leave.`,
  }),
  weak_string: (p) => ({
    title: p.label.replace("Notes on the ", "Work on the "),
    steps: `Play just those notes in ${barListText(p.bars)}, slowly. Make sure each one rings clearly before you move on.`,
  }),
  fast_notes: (p) => ({
    title: "Slow down the fast notes",
    steps: `Loop ${barListText(p.bars)} slowly enough to get it right 3 times in a row. Then go up 5%.`,
  }),
};

export function patternDrill(p: Pattern, a: Attempt): Drill {
  return { patternId: p.id, ...PATTERN_DRILLS[p.kind](p, a) };
}

export function focusDrill(
  focus: CoachFocus,
  a: Attempt,
  dir: "rushing" | "dragging" | null = null,
): Drill {
  const s = a.summary;
  const where = barsText(s.weakRange) ?? barsText(a.coveredBars) ?? "the section";
  const d = (title: string, steps: string): Drill => ({ patternId: null, title, steps });
  switch (focus) {
    case "setup":
      return d(
        "Fix the timing offset",
        "Use Adjust timing, or run the click test in setup. Then play the same section again: your on-time count should jump.",
      );
    case "tempo":
      return d(
        "Slow, then build back up",
        `Play ${where} at a speed where you get nearly every note. Each time you get a clean pass, go up 5%.`,
      );
    case "timing":
      return d(
        "Sit on the beat",
        `Turn on the count-in and tap your foot on each beat. Land each note with the tap, ${
          dir === "rushing" ? "not ahead of it" : "not after it"
        }.`,
      );
    case "consistency":
      return d(
        "Loop the tricky bars",
        `Loop ${where} until you get 3 clean passes in a row, then start a bar earlier to join it back up.`,
      );
    case "pitch":
      return d(
        "Find the right note",
        s.topMistake
          ? `Find the ${pitchClassName(s.topMistake.wantedMidi)} on the tab, play it 5 times slowly, then play the bar it's in.`
          : "Play the section slowly and check each fret before you pluck.",
      );
    case "touch":
      return d(
        "Make every note sound the same",
        `Play ${where} slowly. Tap a box in Review take to hear any note that sounded off, then play just that one a few times.`,
      );
    case "momentum":
      return d(
        "Push the tempo",
        "Go up 5% and play it again. If it holds, keep stepping up until you're back at full speed.",
      );
  }
}

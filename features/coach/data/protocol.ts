/**
 * What the browser sends the coach routes and what comes back. Shared by both
 * sides; the server checks every request with these guards, since a request
 * body is untrusted. Pure.
 */

import { parseExercise, type Exercise } from "./exercise";

export type Personality = "sensei" | "friend" | "hype";
export const PERSONALITIES: readonly Personality[] = ["sensei", "friend", "hype"];
export const PERSONALITY_NAME: Record<Personality, string> = {
  sensei: "Strict sensei",
  friend: "Chill friend",
  hype: "Hype coach",
};

export const SKILLS = ["timing", "notes", "fingering", "posture", "hammer-on", "pull-off", "slide", "slap", "sound", "reading"] as const;
export type Skill = (typeof SKILLS)[number];

export const LEVELS = ["new", "some", "steady"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_NAME: Record<Level, string> = { new: "Never played", some: "Know a few lines", steady: "Play whole songs" };

export interface WeakSpot {
  skill: Skill;
  issue: string;
  /** The tab it applies to, or null for everywhere. */
  tabId: string | null;
  timesSeen: number;
  lastSeenAt: number;
  resolved: boolean;
}

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

export interface TabContext {
  title: string;
  barCount: number;
  /** Per bar: how many notes, the frets used, any techniques. Capped at 96 bars. */
  bars: Array<{ bar: number; notes: number; frets: string; techniques?: string }>;
  section: { fromBar: number; toBar: number; speedPercent: number } | null;
}

export interface LiveRequest {
  kind: "take" | "question";
  personality: Personality;
  quiet: boolean;
  mode: "coach" | "tab";
  /** Earlier turns of this session, oldest first, text only. */
  history: Turn[];
  /** What the player said, if anything. */
  words: string | null;
  /** The take's measurements (`takeBundle`), for `kind: "take"`, or the last take for a question about it. */
  take: unknown;
  /** One line per earlier take this session. */
  takeLines: string[];
  weakSpots: WeakSpot[];
  exercise: Exercise | null;
  tab: TabContext | null;
  /** JPEG data URLs: keyframes from the take, or fresh frames for a hand question. */
  frames: string[];
  /** What each frame shows, e.g. "during the take". */
  frameLabels?: string[];
  /** What they said about how much they have played. */
  level?: Level | null;
  /** How their last lesson ended. */
  last?: LastLesson | null;
  /** Tab mode: the song's parts, goal and progress (`planContext`), the same all lesson. */
  plan?: unknown;
  /** Tab mode: how the bars just played stand against the goal, in a line. */
  goalProgress?: string | null;
  /** The player asked about their hands (frames are fresh). */
  handQuestion: boolean;
}

export interface LastLesson {
  daysAgo: number;
  /** What the coach said at the end. */
  recap: string;
  /** The last exercise, e.g. "E and A walk @ 65 bpm". */
  exercise: string | null;
}

export type LiveEvent =
  | { type: "text"; delta: string }
  /** That piece of speech is complete, so it can be said without waiting for the rest. */
  | { type: "text_end" }
  | { type: "exercise"; exercise: Exercise }
  | { type: "section"; section: { fromBar: number; toBar: number; speedPercent: number } }
  /** The song's own recording under their playing; `top`: from its first bar, so they join in. */
  | { type: "music"; top: boolean }
  | { type: "guide"; guide: { string: number; fret: number } }
  /** Play the exercise for them. */
  | { type: "example" }
  /** Play their last take back around one note (an expected note id), then the right version. */
  | { type: "replay"; noteId: number | null }
  /** They said what they want to be able to play, and by when. No parts = the whole song. */
  | { type: "goal"; parts: string[]; speedPercent: 50 | 75 | 100; by: string }
  | { type: "done"; model: string; costUsd: number }
  | { type: "error"; message: string };

export const MAX_FRAMES = 4;
export const MAX_FRAME_BYTES = 400 * 1024;
export const MAX_TURNS = 24;
export const MAX_TURN_CHARS = 4000;
export const MAX_TAKE_JSON = 64 * 1024;
export const MAX_PLAN_JSON = 24 * 1024;
export const MAX_LIVE_BODY = MAX_FRAMES * MAX_FRAME_BYTES * 1.4 + 256 * 1024;

const isStr = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

export const JPEG_PREFIX = "data:image/jpeg;base64,";

export function isWeakSpot(x: unknown): x is WeakSpot {
  if (!isObj(x)) return false;
  return (
    SKILLS.includes(x.skill as Skill) &&
    isStr(x.issue, 300) &&
    (x.tabId === null || isStr(x.tabId, 200)) &&
    typeof x.timesSeen === "number" &&
    typeof x.lastSeenAt === "number" &&
    typeof x.resolved === "boolean"
  );
}

function isTab(x: unknown): x is TabContext {
  if (x === null) return true;
  if (!isObj(x) || !isStr(x.title, 300) || typeof x.barCount !== "number" || !Array.isArray(x.bars) || x.bars.length > 96) return false;
  if (!x.bars.every((b) => isObj(b) && typeof b.bar === "number" && typeof b.notes === "number" && isStr(b.frets, 80) && (b.techniques === undefined || isStr(b.techniques, 80)))) return false;
  const s = x.section;
  return s === null || (isObj(s) && typeof s.fromBar === "number" && typeof s.toBar === "number" && typeof s.speedPercent === "number");
}

/** Checks shape and size; the take bundle itself is only ever shown to Claude as data. */
export function isLiveRequest(x: unknown): x is LiveRequest {
  if (!isObj(x)) return false;
  if (x.kind !== "take" && x.kind !== "question") return false;
  if (!PERSONALITIES.includes(x.personality as Personality)) return false;
  if (typeof x.quiet !== "boolean" || (x.mode !== "coach" && x.mode !== "tab")) return false;
  if (!Array.isArray(x.history) || x.history.length > MAX_TURNS) return false;
  if (!x.history.every((t) => isObj(t) && (t.role === "user" || t.role === "assistant") && isStr(t.text, MAX_TURN_CHARS))) return false;
  if (x.words !== null && !isStr(x.words, 2000)) return false;
  if (x.take !== null && (!isObj(x.take) || JSON.stringify(x.take).length > MAX_TAKE_JSON)) return false;
  if (!Array.isArray(x.takeLines) || x.takeLines.length > 30 || !x.takeLines.every((l) => isStr(l, 300))) return false;
  if (!Array.isArray(x.weakSpots) || x.weakSpots.length > 30 || !x.weakSpots.every(isWeakSpot)) return false;
  if (x.exercise !== null && !parseExercise(x.exercise)) return false;
  if (!isTab(x.tab)) return false;
  if (!Array.isArray(x.frames) || x.frames.length > MAX_FRAMES) return false;
  if (!x.frames.every((f) => isStr(f, MAX_FRAME_BYTES * 1.4) && f.startsWith(JPEG_PREFIX))) return false;
  if (x.frameLabels !== undefined && (!Array.isArray(x.frameLabels) || x.frameLabels.length > MAX_FRAMES || !x.frameLabels.every((l) => isStr(l, 80)))) return false;
  if (x.level != null && !LEVELS.includes(x.level as Level)) return false;
  if (x.last != null && !(isObj(x.last) && typeof x.last.daysAgo === "number" && isStr(x.last.recap, 400) && (x.last.exercise === null || isStr(x.last.exercise, 120)))) return false;
  if (x.plan != null && (!isObj(x.plan) || JSON.stringify(x.plan).length > MAX_PLAN_JSON)) return false;
  if (x.goalProgress != null && !isStr(x.goalProgress, 300)) return false;
  if (typeof x.handQuestion !== "boolean") return false;
  // A turn with nothing to answer.
  return x.kind === "take" ? x.take !== null : typeof x.words === "string" && x.words.trim().length > 0;
}

export interface ReviewRequest {
  personality: Personality;
  mode: "coach" | "tab";
  song: string | null;
  tabId: string | null;
  minutes: number;
  takeLines: string[];
  /** Posture habits and sound flags seen this session, with counts. */
  flags: Array<{ what: string; count: number }>;
  weakSpots: WeakSpot[];
  /** The song's parts, with the note kept about each. */
  parts?: Array<{ name: string; bars: string; note: string | null }>;
}

export interface ReviewReply {
  recap: string;
  weakSpots: Array<{ skill: Skill; issue: string; thisTabOnly: boolean; resolved: boolean }>;
  /** New or changed notes about parts of the song, by the part's name. */
  partNotes?: Array<{ part: string; note: string }>;
}

export function isReviewRequest(x: unknown): x is ReviewRequest {
  if (!isObj(x)) return false;
  return (
    PERSONALITIES.includes(x.personality as Personality) &&
    (x.mode === "coach" || x.mode === "tab") &&
    (x.song === null || isStr(x.song, 300)) &&
    (x.tabId === null || isStr(x.tabId, 200)) &&
    typeof x.minutes === "number" &&
    Array.isArray(x.takeLines) &&
    x.takeLines.length <= 300 &&
    x.takeLines.every((l) => isStr(l, 300)) &&
    Array.isArray(x.flags) &&
    x.flags.length <= 40 &&
    x.flags.every((f) => isObj(f) && isStr(f.what, 120) && typeof f.count === "number") &&
    Array.isArray(x.weakSpots) &&
    x.weakSpots.length <= 40 &&
    x.weakSpots.every(isWeakSpot) &&
    (x.parts === undefined ||
      (Array.isArray(x.parts) && x.parts.length <= 40 && x.parts.every((p) => isObj(p) && isStr(p.name, 60) && isStr(p.bars, 20) && (p.note === null || isStr(p.note, 200)))))
  );
}

export function isReviewReply(x: unknown): x is ReviewReply {
  if (!isObj(x) || !isStr(x.recap, 600) || !Array.isArray(x.weakSpots) || x.weakSpots.length > 12) return false;
  if (x.partNotes !== undefined && !(Array.isArray(x.partNotes) && x.partNotes.length <= 40 && x.partNotes.every((n) => isObj(n) && isStr(n.part, 100) && isStr(n.note, 300)))) return false;
  return x.weakSpots.every(
    (w) => isObj(w) && SKILLS.includes(w.skill as Skill) && isStr(w.issue, 200) && typeof w.thisTabOnly === "boolean" && typeof w.resolved === "boolean",
  );
}

export const REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["recap", "weakSpots", "partNotes"],
  properties: {
    recap: { type: "string", description: "Spoken recap: at most three short sentences, under 400 characters." },
    weakSpots: {
      type: "array",
      description: "The player's weak spots after this session, most important first, at most 8. Keep earlier ones that still apply, mark fixed ones resolved.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["skill", "issue", "thisTabOnly", "resolved"],
        properties: {
          skill: { type: "string", enum: SKILLS },
          issue: { type: "string", description: "Plain words, under 120 characters, e.g. 'rushes the offbeats above 90 bpm'." },
          thisTabOnly: { type: "boolean", description: "True if it is about this song only." },
          resolved: { type: "boolean" },
        },
      },
    },
    partNotes: {
      type: "array",
      description: "Notes to keep about parts of the song played this session, one per part, only new or changed ones. Empty when no parts were given.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["part", "note"],
        properties: {
          part: { type: "string", description: "The part's name exactly as given." },
          note: { type: "string", description: "One short plain sentence to the player, under 100 characters, e.g. 'You rush the second half when it gets faster'." },
        },
      },
    },
  },
} as const;

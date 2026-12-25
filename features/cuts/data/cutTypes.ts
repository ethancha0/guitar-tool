/**
 * Sections of a song, and cuts made from them. A cut is only a recipe: nothing here
 * changes the recording or the tab.
 *
 * Bars are counted in the order they are PLAYED, from 0, with repeats and endings
 * written out. Bar 9 of a song that repeats its first 8 bars is the first bar again.
 */

export type SectionSource = "manual" | "tab" | "detected";

export interface SongSection {
  id: string;
  songId: string;
  name: string;
  /** First bar, in played order, from 0. */
  startBar: number;
  /** The bar after the last one. */
  endBar: number;
  source: SectionSource;
  /** A guess nobody has confirmed yet. */
  draft?: boolean;
}

/** How a part of the cut takes over from the one before it. */
export interface JoinSettings {
  /** Length of the crossfade. */
  crossfadeMs: number;
  /**
   * Where the switch happens, against the bar line: negative is earlier. The beat
   * doesn't move, so this is safe: it only picks which of the two is heard there.
   */
  nudgeMs: number;
  /** Moves the next part against the beat: negative brings it in early. */
  timingMs: number;
}

export interface CutEntry {
  id: string;
  sectionId: string;
  /** Into this entry. On the first one, `nudgeMs` moves where the cut starts. */
  join: JoinSettings;
}

/**
 * - `cut`: stops on the last bar line.
 * - `fade`: fades out over the last `fadeSec`.
 * - `ring`: stops, and lets the last sound ring on.
 * - `song`: plays on to the end of the recording, when the cut ends where the song does.
 */
export type EndingType = "cut" | "fade" | "ring" | "song";

export interface CutEnding {
  type: EndingType;
  fadeSec: number;
}

export interface SongCut {
  id: string;
  songId: string;
  name: string;
  entries: CutEntry[];
  ending: CutEnding;
}

export const DEFAULT_JOIN: JoinSettings = { crossfadeMs: 20, nudgeMs: 0, timingMs: 0 };
export const DEFAULT_ENDING: CutEnding = { type: "cut", fadeSec: 4 };

export const NUDGE_LIMIT_MS = 1000;
export const TIMING_LIMIT_MS = 150;
export const CROSSFADE_LIMIT_MS = 500;
export const FADE_LIMIT_SEC = 15;
const NAME_MAX = 60;
const ENTRIES_MAX = 100;

export function newId(): string {
  // `randomUUID` needs https or localhost; a phone on the home network has neither.
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  );
}

export function newEntry(sectionId: string, join: Partial<JoinSettings> = {}): CutEntry {
  return { id: newId(), sectionId, join: { ...DEFAULT_JOIN, ...join } };
}

export function newCut(songId: string, name: string): SongCut {
  return { id: newId(), songId, name, entries: [], ending: { ...DEFAULT_ENDING } };
}

// --- reading back what was stored ------------------------------------------

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

function num(x: unknown, fallback: number, lo: number, hi: number): number {
  return typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : fallback;
}

export function cleanName(x: unknown, fallback: string): string {
  const name = typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
  return name || fallback;
}

export function parseSection(x: unknown): SongSection | null {
  if (!isObject(x) || typeof x.id !== "string" || typeof x.songId !== "string") return null;
  const startBar = num(x.startBar, -1, -1, 1e5);
  const endBar = num(x.endBar, -1, -1, 1e5);
  if (!Number.isInteger(startBar) || !Number.isInteger(endBar)) return null;
  if (startBar < 0 || endBar <= startBar) return null;
  return {
    id: x.id,
    songId: x.songId,
    name: cleanName(x.name, "Section"),
    startBar,
    endBar,
    source: x.source === "tab" || x.source === "detected" ? x.source : "manual",
    ...(x.draft === true ? { draft: true } : null),
  };
}

export function parseJoin(x: unknown): JoinSettings {
  const j = isObject(x) ? x : {};
  return {
    crossfadeMs: num(j.crossfadeMs, DEFAULT_JOIN.crossfadeMs, 0, CROSSFADE_LIMIT_MS),
    nudgeMs: num(j.nudgeMs, 0, -NUDGE_LIMIT_MS, NUDGE_LIMIT_MS),
    timingMs: num(j.timingMs, 0, -TIMING_LIMIT_MS, TIMING_LIMIT_MS),
  };
}

export function parseEnding(x: unknown): CutEnding {
  const e = isObject(x) ? x : {};
  return {
    type: e.type === "fade" || e.type === "ring" || e.type === "song" ? e.type : "cut",
    fadeSec: num(e.fadeSec, DEFAULT_ENDING.fadeSec, 0.5, FADE_LIMIT_SEC),
  };
}

export function parseCut(x: unknown): SongCut | null {
  if (!isObject(x) || typeof x.id !== "string" || typeof x.songId !== "string") return null;
  const entries = (Array.isArray(x.entries) ? x.entries : [])
    .slice(0, ENTRIES_MAX)
    .flatMap((e): CutEntry[] =>
      isObject(e) && typeof e.sectionId === "string"
        ? [
            {
              id: typeof e.id === "string" ? e.id : newId(),
              sectionId: e.sectionId,
              join: parseJoin(e.join),
            },
          ]
        : [],
    );
  return {
    id: x.id,
    songId: x.songId,
    name: cleanName(x.name, "My cut"),
    entries,
    ending: parseEnding(x.ending),
  };
}

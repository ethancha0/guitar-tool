/**
 * What the browser sends to `/api/versions` and what comes back: one passage of
 * a song at a time. Shared by both sides; the server checks every request with
 * the guard here, since a request body is untrusted.
 */

import {
  LEVELS,
  PER_QUARTER,
  type Bar,
  type BassPart,
  type Grid,
  type Level,
  type SongVersions,
} from "./bars";

export interface VersionsRequest {
  title: string | null;
  artist: string | null;
  /** The passage. */
  part: BassPart;
  /** 1-based number of its first bar in the song. */
  from: number;
  /** Bars in the whole song. */
  total: number;
  levels: Level[];
  /** How hard the song's own tab is. */
  rated: "easy" | "medium" | "hard";
}

export interface VersionsReply {
  levels: Partial<Record<Level, Bar[]>>;
  /** 0-based bars of the passage where a safe bar stands in for a bad one. */
  replaced: Partial<Record<Level, number[]>>;
  usd: number;
}

/** Why there is no reply. `no_key`: Claude is not set up on this server. */
export type VersionsFailure =
  | "no_key"
  | "signed_out"
  | "limit"
  | "timeout"
  | "rate_limited"
  | "refusal"
  | "failed";

const MAX_BARS = 32;
const MAX_NOTES = 64;

const isInt = (x: unknown, min: number, max: number): x is number =>
  typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;

/** One bar of notes, from anywhere: four whole numbers each, within any bass's reach. */
export function isBar(x: unknown): x is Bar {
  return (
    Array.isArray(x) &&
    x.length <= MAX_NOTES &&
    x.every(
      (n) =>
        Array.isArray(n) &&
        n.length === 4 &&
        isInt(n[0], 0, 400) &&
        isInt(n[1], 1, 6) &&
        isInt(n[2], 0, 36) &&
        isInt(n[3], 1, 800),
    )
  );
}

function isGrid(x: unknown): x is Grid {
  const g = x as Grid | null;
  return (
    typeof g === "object" &&
    g !== null &&
    isInt(g.slots, 0, 400) &&
    isInt(g.beat, 1, 72) &&
    (PER_QUARTER as readonly unknown[]).includes(g.perQuarter)
  );
}

const isName = (x: unknown): x is string | null => x === null || (typeof x === "string" && x.length <= 200);

export function isVersionsRequest(x: unknown): x is VersionsRequest {
  const r = x as VersionsRequest | null;
  if (typeof r !== "object" || r === null || typeof r.part !== "object" || r.part === null) return false;
  const { tuning, bars, grids, bpm, sections } = r.part;
  if (![tuning, bars, grids, bpm, sections, r.levels].every(Array.isArray)) return false;
  const count = bars.length;
  return (
    isName(r.title) &&
    isName(r.artist) &&
    isInt(r.total, 1, 5000) &&
    isInt(r.from, 1, r.total) &&
    count >= 1 &&
    count <= MAX_BARS &&
    r.from + count - 1 <= r.total &&
    grids.length === count &&
    bpm.length === count &&
    sections.length === count &&
    tuning.length >= 4 &&
    tuning.length <= 6 &&
    tuning.every((t) => isInt(t, 0, 100)) &&
    bars.every(isBar) &&
    grids.every(isGrid) &&
    grids.some((g) => g.slots > 0) &&
    bpm.every((b) => typeof b === "number" && b >= 10 && b <= 1000) &&
    sections.every(isName) &&
    r.levels.length >= 1 &&
    r.levels.length <= LEVELS.length &&
    new Set(r.levels).size === r.levels.length &&
    r.levels.every((l) => LEVELS.includes(l)) &&
    ["easy", "medium", "hard"].includes(r.rated)
  );
}

export function isVersionsReply(x: unknown, levels: Level[], bars: number): x is VersionsReply {
  const r = x as VersionsReply | null;
  return (
    typeof r === "object" &&
    r !== null &&
    typeof r.levels === "object" &&
    r.levels !== null &&
    typeof r.replaced === "object" &&
    r.replaced !== null &&
    typeof r.usd === "number" &&
    levels.every((level) => {
      const made = r.levels[level];
      return Array.isArray(made) && made.length === bars && made.every(isBar);
    })
  );
}

/** Stored versions, from this device or the account. */
export function isSongVersions(x: unknown): x is SongVersions {
  const s = x as SongVersions | null;
  return (
    typeof s === "object" &&
    s !== null &&
    s.v === 1 &&
    typeof s.madeAt === "number" &&
    typeof s.track === "number" &&
    typeof s.part === "string" &&
    typeof s.levels === "object" &&
    s.levels !== null &&
    typeof s.replaced === "object" &&
    s.replaced !== null &&
    Object.values(s.levels).every((bars) => Array.isArray(bars) && bars.every(isBar))
  );
}

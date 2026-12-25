/**
 * Sections worked out from the sound by scripts/mac-audio/find-sections.sh, turned into drafts
 * on this song's bars. They only ever fill bars that no section of the user's covers. Pure.
 */

import { sortSections, uncoveredBars, type CutsDoc } from "./cutsDoc";
import { cleanName, newId, type SongSection } from "./cutTypes";
import type { SongGrid } from "./songGrid";

export interface DetectedSegment {
  /** Seconds into the recording. */
  start: number;
  end: number;
  label: string;
}

/** What the model calls the parts. "start" and "end" are the silence around the music. */
const NAMES: Record<string, string> = {
  intro: "Intro",
  verse: "Verse",
  chorus: "Chorus",
  bridge: "Bridge",
  inst: "Instrumental",
  solo: "Solo",
  break: "Break",
  outro: "Outro",
};
const SILENCE = new Set(["start", "end", "silence"]);
/** The file covers the recording it was made from, to about this. */
const LENGTH_SLACK_SEC = 3;

/** Reads the script's file. Null when it is something else. */
export function parseDetected(text: string): DetectedSegment[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const list = (data as { segments?: unknown } | null)?.segments;
  if (!Array.isArray(list)) return null;
  const segments = list.flatMap((s): DetectedSegment[] => {
    const { start, end, label } = (s ?? {}) as Partial<DetectedSegment>;
    return Number.isFinite(start) && Number.isFinite(end) && end! > start! && typeof label === "string"
      ? [{ start: start!, end: end!, label }]
      : [];
  });
  return segments.length ? segments.sort((a, b) => a.start - b.start) : null;
}

/** False for a file made from another recording, as far as its length can tell. */
export const fitsRecording = (segments: readonly DetectedSegment[], audioSec: number): boolean =>
  Math.abs(segments[segments.length - 1].end - audioSec) <= LENGTH_SLACK_SEC;

/** The segments as sections, each end on the nearest bar line. */
export function snapDetected(songId: string, segments: readonly DetectedSegment[], grid: SongGrid): SongSection[] {
  const { bars } = grid;
  if (!bars.length) return [];
  const lines = [...bars.map((b) => b.audioStart), bars[bars.length - 1].audioEnd];
  const nearest = (sec: number) => {
    let best = 0;
    lines.forEach((l, i) => {
      if (Math.abs(l - sec) < Math.abs(lines[best] - sec)) best = i;
    });
    return best;
  };
  const seen = new Map<string, number>();
  return segments.flatMap((s): SongSection[] => {
    const startBar = nearest(s.start);
    const endBar = nearest(s.end);
    if (SILENCE.has(s.label) || endBar <= startBar) return [];
    const base = NAMES[s.label] ?? cleanName(s.label, "Section");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const name = n > 1 ? `${base} (${n})` : base;
    return [{ id: newId(), songId, name, startBar, endBar, source: "detected", draft: true }];
  });
}

/**
 * Adds them where there is room. Drafts from an earlier file make way, unless a cut uses them;
 * everything the user made, edited or kept stays exactly as it is. A section that only partly
 * fits gets the longest run of free bars it covers, if that is at least half of it.
 */
export function addDetected(doc: CutsDoc, found: readonly SongSection[], barCount: number): { doc: CutsDoc; added: number } {
  const used = new Set(doc.cuts.flatMap((c) => c.entries.map((e) => e.sectionId)));
  const kept = doc.sections.filter((s) => !(s.draft && s.source === "detected" && !used.has(s.id)));
  const free = uncoveredBars(kept, barCount);
  const added = found.flatMap((s): SongSection[] => {
    const best = free
      .map(([from, to]) => [Math.max(from, s.startBar), Math.min(to, s.endBar)] as const)
      .reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), [0, 0] as const);
    const length = best[1] - best[0];
    return length > 0 && length * 2 >= s.endBar - s.startBar ? [{ ...s, startBar: best[0], endBar: best[1] }] : [];
  });
  if (!added.length) return { doc, added: 0 };
  return { doc: { ...doc, sections: sortSections([...kept, ...added]) }, added: added.length };
}

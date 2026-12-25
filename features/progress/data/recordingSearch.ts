/** Finding and ordering takes on the Recordings page. Pure. */

import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { recordingName } from "@/features/player/data/playAlong/recordings";

export type TakeKind = "all" | "video" | "sound" | "pinned";
export type TakeSort = "new" | "song" | "long" | "big";

/** A take's day in the ways someone may type it: "dec 24", "24 december 2026", "2026-12-24". */
function dayWords(ms: number, locale?: string): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, "0");
  const month = (style: "short" | "long") => d.toLocaleString(locale, { month: style });
  const [day, year] = [d.getDate(), d.getFullYear()];
  return [
    `${year}-${two(d.getMonth() + 1)}-${two(day)}`,
    `${month("short")} ${day} ${year}`,
    `${month("long")} ${day} ${year}`,
    `${day} ${month("long")} ${year}`,
  ].join(" ");
}

const wordsOf = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Every word typed has to start a word in the take's song, name, file or date. */
export function matchesSearch(take: RecordingMeta, title: string, query: string, locale?: string): boolean {
  const typed = wordsOf(query);
  if (!typed.length) return true;
  const words = wordsOf([title, recordingName(take), take.folder?.file ?? "", dayWords(take.recordedAt, locale)].join(" "));
  return typed.every((w) => words.some((x) => x.startsWith(w)));
}

export const isKind = (t: RecordingMeta, kind: TakeKind) =>
  kind === "all" || (kind === "video" ? t.video : kind === "sound" ? !t.video : t.pinned);

/** Newest first within anything equal. */
export function sortTakes(
  takes: readonly RecordingMeta[],
  sort: TakeSort,
  titleOf: (songId: string) => string,
): RecordingMeta[] {
  const newest = (a: RecordingMeta, b: RecordingMeta) => b.recordedAt - a.recordedAt || b.number - a.number;
  return [...takes].sort((a, b) => {
    if (sort === "long") return b.sec - a.sec || newest(a, b);
    if (sort === "big") return b.bytes - a.bytes || newest(a, b);
    if (sort === "song") {
      return titleOf(a.songId).localeCompare(titleOf(b.songId)) || a.songId.localeCompare(b.songId) || newest(a, b);
    }
    return newest(a, b);
  });
}

/** Takes in both places, while one is being moved, are shown once: from the folder. */
export function mergeTakes(browser: readonly RecordingMeta[], folder: readonly RecordingMeta[]): RecordingMeta[] {
  const id = (t: RecordingMeta) => `${t.songId}\u0000${t.track}\u0000${t.recordedAt}`;
  const there = new Set(folder.filter((t) => !t.loose).map(id));
  return [...folder, ...browser.filter((t) => !there.has(id(t)))].sort((a, b) => b.recordedAt - a.recordedAt);
}

/**
 * The take an address means. Its address changes when it moves to the folder, so
 * a link made before that is matched by song, part and number.
 */
export function findTake(takes: readonly RecordingMeta[], key: string | null): RecordingMeta | null {
  if (!key) return null;
  return (
    takes.find((t) => t.key === key) ??
    takes.find((t) => !t.loose && `${t.songId}\u0000${t.track}\u0000${t.number}` === key) ??
    null
  );
}

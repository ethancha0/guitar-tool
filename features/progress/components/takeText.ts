import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";

/** "Bars 5–20", or null for a take without written notes. */
export function barsText({ barRange: b }: Pick<RecordingMeta, "barRange">): string | null {
  return b ? (b.from === b.to ? `Bar ${b.from}` : `Bars ${b.from}–${b.to}`) : null;
}

/** "75%", or null at full speed or when it changed part way. */
export function speedText({ rate }: Pick<RecordingMeta, "rate">): string | null {
  return rate !== null && rate !== 1 ? `${Math.round(rate * 100)}%` : null;
}

export const editorHref = (t: RecordingMeta) => `/progress/recordings/edit?take=${encodeURIComponent(t.key)}`;

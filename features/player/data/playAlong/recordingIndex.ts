/**
 * A short description of every saved recording, so a page can list them all
 * without reading their sound (about 6 MB a minute, plus video). Made from the
 * recordings themselves and kept in localStorage; losing it only means it is
 * made again. See docs/practice-history.md.
 */

import { takeRate } from "./takeRecorder";
import type { StoredRecording } from "./recordingStore";

export interface RecordingMeta {
  key: string;
  songId: string;
  track: number;
  number: number;
  pass: number;
  name?: string;
  pinned: boolean;
  /** Epoch ms when it was made. */
  recordedAt: number;
  sec: number;
  barRange: { from: number; to: number } | null;
  /** Playback speed, or null when it changed during the take. */
  rate: number | null;
  video: boolean;
  /** Room it takes on this device. */
  bytes: number;
  /** Where it is in the player's own folder; missing when it is in the browser. */
  folder?: { dir: string; file: string };
  /** A file from that folder that this app didn't make: it only plays. */
  loose?: boolean;
}

const KEY = "learn-bass.recording-index";
export const RECORDINGS_EVENT = "learn-bass:recordings-changed";

/** Whether the samples are really there: a broken row can't be played. */
export function isPlayable(row: StoredRecording): boolean {
  return ArrayBuffer.isView(row.take?.samples) && row.take.samples.length > 0;
}

export function metaOf(row: StoredRecording): RecordingMeta {
  const t = row.take;
  return {
    key: row.key,
    songId: row.songId,
    track: row.track,
    number: t.number,
    pass: t.pass,
    ...(t.name ? { name: t.name } : {}),
    pinned: !!t.pinned,
    // Takes from before `recordedAt` only have when they were last saved.
    recordedAt: t.recordedAt ?? row.savedAt,
    sec: t.samples.length / t.sampleRate,
    barRange: t.barRange,
    rate: takeRate(t),
    video: !!t.video,
    bytes: t.samples.byteLength + (t.video?.blob.size ?? 0),
  };
}

type Index = Record<string, RecordingMeta>;

function read(): Index {
  try {
    const x = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return x && typeof x === "object" && !Array.isArray(x) ? x : {};
  } catch {
    return {};
  }
}

function write(index: Index): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(index));
  } catch {
    /* full or blocked: it is made again next time */
  }
}

/** The highest take number the index knows of for a song part. */
export function knownNumber(songId: string, track: number): number {
  if (typeof window === "undefined") return 0;
  return Object.values(read()).reduce(
    (n, m) => (m.songId === songId && m.track === track ? Math.max(n, m.number) : n),
    0,
  );
}

export function indexPut(row: StoredRecording): void {
  if (typeof window === "undefined") return;
  write({ ...read(), [row.key]: metaOf(row) });
  window.dispatchEvent(new Event(RECORDINGS_EVENT));
}

export function indexRemove(key: string): void {
  if (typeof window === "undefined") return;
  const index = read();
  delete index[key];
  write(index);
  window.dispatchEvent(new Event(RECORDINGS_EVENT));
}

/**
 * Every recording on this device, newest first. `keys` is what is really saved,
 * so it decides; only ones the index doesn't know are read whole, one at a time.
 */
export async function reconcile(
  known: Index,
  keys: readonly string[],
  get: (key: string) => Promise<StoredRecording | undefined>,
): Promise<{ list: RecordingMeta[]; changed: boolean }> {
  const list: RecordingMeta[] = [];
  let changed = false;
  for (const key of keys) {
    if (known[key]) {
      list.push(known[key]);
      continue;
    }
    const row = await get(key);
    if (!row || !isPlayable(row)) continue;
    changed = true;
    list.push(metaOf(row));
  }
  if (Object.keys(known).length !== list.length) changed = true;
  list.sort((a, b) => b.recordedAt - a.recordedAt || b.number - a.number);
  return { list, changed };
}

export async function listRecordings(
  keys: () => Promise<string[]>,
  get: (key: string) => Promise<StoredRecording | undefined>,
): Promise<RecordingMeta[]> {
  const { list, changed } = await reconcile(read(), await keys(), get);
  if (changed) write(Object.fromEntries(list.map((m) => [m.key, m])));
  return list;
}

/** By song, the one recorded most recently first. */
export function groupBySong(list: readonly RecordingMeta[]): Array<{ songId: string; takes: RecordingMeta[] }> {
  const groups = new Map<string, RecordingMeta[]>();
  for (const m of list) groups.set(m.songId, [...(groups.get(m.songId) ?? []), m]);
  return [...groups].map(([songId, takes]) => ({ songId, takes }));
}

/** "850 KB", "12 MB", "1.4 GB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

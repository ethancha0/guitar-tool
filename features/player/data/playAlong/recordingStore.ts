/**
 * Keeps recordings on this device, per song and part, so they are still there
 * after a reload. See docs/recorder-plan.md, step 5.
 *
 * Its own IndexedDB database, not a new store in `learn-bass` (`audioStore.ts`):
 * adding a store means a version bump, and an open tab on the old version would
 * block it. Only the raw take is kept; Clean bass is made again when needed.
 * Nothing here leaves the device.
 */

import { indexPut, indexRemove, isPlayable } from "./recordingIndex";
import type { Recording } from "./recordings";

/** One recording as saved. Its `id` is given again on loading. */
export interface StoredRecording {
  key: string;
  songId: string;
  track: number;
  savedAt: number;
  take: Omit<Recording, "id">;
}

/** What the store needs from a database, so tests can use memory instead. */
export interface RecordingBackend {
  list(songId: string): Promise<StoredRecording[]>;
  put(row: StoredRecording): Promise<void>;
  remove(key: string): Promise<void>;
}

export const recordingKey = (songId: string, track: number, number: number) =>
  `${songId}\u0000${track}\u0000${number}`;

export function toStored(songId: string, track: number, rec: Recording, savedAt = Date.now()): StoredRecording {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, ...take } = rec;
  return { key: recordingKey(songId, track, rec.number), songId, track, savedAt, take };
}

/** Takes saved before 2026-12-24 are 16-bit. */
function toFloat(samples: Float32Array | Int16Array): Float32Array {
  return samples instanceof Int16Array ? Float32Array.from(samples, (s) => s / 32767) : samples;
}

/** A saved take as the app uses it now, whichever version saved it. */
export function fromRow(row: StoredRecording): Omit<Recording, "id"> {
  return {
    ...row.take,
    samples: toFloat(row.take.samples),
    // Older ones only have when they were saved.
    recordedAt: row.take.recordedAt ?? row.savedAt,
  };
}

/**
 * A song part's recordings as the panel wants them: newest first, with fresh
 * negative ids (see `usePlayAlong`), and the highest take number so new takes
 * carry on from it.
 */
export function fromStored(rows: readonly StoredRecording[], track: number): {
  recordings: Recording[];
  lastNumber: number;
} {
  const mine = rows
    .filter((r) => r.track === track && isPlayable(r))
    .sort((a, b) => b.take.number - a.take.number);
  return {
    recordings: mine.map((r, i) => ({ ...fromRow(r), id: -(i + 1) })),
    lastNumber: mine.reduce((m, r) => Math.max(m, r.take.number), 0),
  };
}

export class RecordingStore {
  constructor(private readonly backend: RecordingBackend) {}

  async load(songId: string, track: number) {
    return fromStored(await this.backend.list(songId), track);
  }

  save(songId: string, track: number, rec: Recording): Promise<void> {
    return this.backend.put(toStored(songId, track, rec));
  }

  remove(songId: string, track: number, number: number): Promise<void> {
    return this.backend.remove(recordingKey(songId, track, number));
  }

  /** Every part's recordings of a song, when the song is deleted. */
  async removeSong(songId: string): Promise<void> {
    for (const row of await this.backend.list(songId)) await this.backend.remove(row.key);
  }
}

// --- IndexedDB -------------------------------------------------------------

const DB_NAME = "learn-bass-recordings";
const STORE = "recordings";
const BY_SONG = "songId";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: "key" });
      store.createIndex(BY_SONG, "songId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The recordings database is open in an older tab."));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = fn(tx.objectStore(STORE));
      // Resolved on commit, so a write that fails late (a full disk) is an error.
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error ?? request.error);
      tx.onabort = () => reject(tx.error ?? new Error("The save was cancelled."));
    });
  } finally {
    db.close();
  }
}

export const indexedDbBackend: RecordingBackend = {
  list: (songId) =>
    run<StoredRecording[]>("readonly", (s) => s.index(BY_SONG).getAll(songId)),
  put: async (row) => {
    await run("readwrite", (s) => s.put(row));
    indexPut(row);
  },
  remove: async (key) => {
    await run("readwrite", (s) => s.delete(key));
    indexRemove(key);
  },
};

/** Every saved recording's key, without reading any of them. */
export const recordingKeys = async (): Promise<string[]> =>
  (await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys())).map(String);

export const readRecording = (key: string): Promise<StoredRecording | undefined> =>
  run<StoredRecording | undefined>("readonly", (s) => s.get(key));

let persistAsked = false;

/**
 * Asks the browser not to clear this site's storage when the disk runs low.
 * Once per page; the browser may say no, which changes nothing else.
 */
export function askToPersist(): void {
  if (persistAsked || typeof navigator === "undefined" || !navigator.storage?.persist) return;
  persistAsked = true;
  void navigator.storage.persist().catch(() => undefined);
}

let shared: RecordingStore | null = null;

/** The device's store, or null where there is no IndexedDB (tests, old browsers). */
export function deviceRecordingStore(): RecordingStore | null {
  if (typeof indexedDB === "undefined") return null;
  shared ??= new RecordingStore(indexedDbBackend);
  return shared;
}

"use client";

/**
 * IndexedDB store for imported backing-track audio. localStorage can't hold
 * multi-MB audio files, so the files live here keyed by song id. Metadata
 * (file names) still lives in the localStorage song store.
 */

const DB_NAME = "learn-bass";
const STORE = "backing-audio";
const VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Audio is kept as raw bytes, not as a Blob: Safari on iOS can refuse to store a
 * Blob ("Error preparing Blob/File data to be stored in object store"), which
 * stopped account songs from opening at all. Bytes take a different path there.
 */
export interface StoredAudio {
  bytes: ArrayBuffer;
  type: string;
}

export async function toStoredAudio(file: Blob): Promise<StoredAudio> {
  return { bytes: await file.arrayBuffer(), type: file.type };
}

/** Rows saved before the bytes format are Blobs, and are still good. */
export function fromStoredAudio(
  row: StoredAudio | Blob | undefined,
): Blob | undefined {
  if (!row || row instanceof Blob) return row;
  return new Blob([row.bytes], { type: row.type });
}

export async function putBackingAudio(
  songId: string,
  file: Blob,
): Promise<IDBValidKey> {
  // Read first: a transaction would close itself while waiting for the bytes.
  const row = await toStoredAudio(file);
  return tx("readwrite", (store) => store.put(row, songId));
}

export async function getBackingAudio(songId: string): Promise<Blob | undefined> {
  try {
    return fromStoredAudio(
      await tx<StoredAudio | Blob | undefined>("readonly", (store) =>
        store.get(songId),
      ),
    );
  } catch {
    return undefined;
  }
}

export function deleteBackingAudio(songId: string): Promise<undefined> {
  return tx("readwrite", (store) => store.delete(songId));
}

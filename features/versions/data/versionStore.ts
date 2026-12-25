"use client";

/**
 * Keeps a song's versions on this device, and tells an open player when they
 * change. `accountVersions.ts` keeps the account's copy.
 *
 * Its own IndexedDB database, for the reason in `recordingStore.ts`: a new store
 * in an existing one means a version bump, which an open tab would block.
 */

import { useEffect, useSyncExternalStore } from "react";
import { removeAccountVersions, syncAccountVersions } from "./accountVersions";
import type { SongVersions } from "./bars";
import { isSongVersions, type VersionsReply } from "./protocol";

/** What the store needs from a database, so tests can use memory instead. */
export interface VersionsBackend {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

const DB_NAME = "learn-bass-versions";
const STORE = "versions";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => void req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The versions database is open in an older tab."));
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

const indexedDbBackend: VersionsBackend = {
  get: (key) => run<unknown>("readonly", (s) => s.get(key)),
  put: async (key, value) => void (await run("readwrite", (s) => s.put(value, key))),
  remove: async (key) => void (await run("readwrite", (s) => s.delete(key))),
};

let backend: VersionsBackend = indexedDbBackend;

/** What is known this page load. Null: the song has none. */
const known = new Map<string, SongVersions | null>();
const listeners = new Set<() => void>();

/** For tests. */
export function setVersionsBackend(next: VersionsBackend): void {
  backend = next;
  known.clear();
}

function remember(songId: string, versions: SongVersions | null): SongVersions | null {
  known.set(songId, versions);
  listeners.forEach((l) => l());
  return versions;
}

/** A song's versions from this device. Never throws: without them the song still plays. */
export async function loadVersions(songId: string): Promise<SongVersions | null> {
  const have = known.get(songId);
  if (have !== undefined) return have;
  const stored = await backend.get(songId).catch((err) => {
    console.warn("[versions] could not read this device's copy", err);
    return null;
  });
  // Saved while this was reading: that one is newer.
  return known.get(songId) ?? remember(songId, isSongVersions(stored) ? stored : null);
}

const OPEN_WAIT_MS = 2000;

/**
 * As {@link loadVersions}, for a song that is being opened, which does not wait
 * for a database that hangs. Late versions come through {@link useSongVersions}.
 */
export const loadVersionsToOpen = (songId: string): Promise<SongVersions | null> =>
  Promise.race([
    loadVersions(songId),
    new Promise<null>((resolve) => setTimeout(resolve, OPEN_WAIT_MS, null)),
  ]);

/** Keeps new versions. They are shown even where the browser refuses to store them. */
export async function saveVersions(songId: string, versions: SongVersions, onAccount: boolean): Promise<void> {
  remember(songId, versions);
  await backend.put(songId, versions).catch((err) => console.warn("[versions] could not keep them on this device", err));
  if (!onAccount) return;
  await syncAccountVersions(songId, versions).catch((err) =>
    // The next time the song is opened from the account sends them again.
    console.warn("[versions] could not save them to the account", err),
  );
}

/** Called when a song is opened from the account: the newer of the two copies wins. */
export async function syncVersions(songId: string): Promise<void> {
  try {
    const newer = await syncAccountVersions(songId, await loadVersions(songId));
    if (!newer) return;
    remember(songId, newer);
    await backend.put(songId, newer);
  } catch (err) {
    console.warn("[versions] could not check the account's copy", err);
  }
}

/** Removes a deleted song's versions everywhere. */
export async function deleteVersions(songId: string): Promise<void> {
  remember(songId, null);
  await Promise.all([backend.remove(songId), backend.remove(draftKey(songId)), removeAccountVersions(songId)]);
}

/** A song that moves into the account gets a new id; its versions go with it. */
export async function moveVersions(from: string, to: string): Promise<void> {
  const [versions, drafts] = [await loadVersions(from), await loadDrafts(from)];
  if (versions) await saveVersions(to, versions, true);
  if (Object.keys(drafts).length) await saveDrafts(to, drafts);
  remember(from, null);
  await Promise.all([backend.remove(from), backend.remove(draftKey(from))]);
}

// --- passages of a job that isn't finished ------------------------------------

/** Finished passages by what was asked for, so trying again pays only for the rest. */
export type Drafts = Record<string, VersionsReply>;

const draftKey = (songId: string) => `${songId}\u0000drafts`;

export async function loadDrafts(songId: string): Promise<Drafts> {
  const drafts = await backend.get(draftKey(songId)).catch(() => null);
  return drafts && typeof drafts === "object" ? (drafts as Drafts) : {};
}

export async function saveDrafts(songId: string, drafts: Drafts | null): Promise<void> {
  const write = drafts ? backend.put(draftKey(songId), drafts) : backend.remove(draftKey(songId));
  await write.catch((err) => console.warn("[versions] could not keep finished passages", err));
}

// --- React binding -------------------------------------------------------------

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/** A song's versions; undefined until this device's copy has been read. */
export function useSongVersions(songId: string): SongVersions | null | undefined {
  useEffect(() => void loadVersions(songId), [songId]);
  return useSyncExternalStore(
    subscribe,
    () => known.get(songId),
    () => undefined,
  );
}

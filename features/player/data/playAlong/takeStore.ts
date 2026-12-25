/**
 * A song's takes wherever they are: this browser, or the player's own folder.
 * What the player and the Recordings page save, load and delete through.
 */

import { folderLibrary } from "./folder";
import { newestThatFit } from "./folderFiles";
import type { FolderLibrary } from "./folderLibrary";
import { knownNumber } from "./recordingIndex";
import { deviceRecordingStore, type RecordingStore } from "./recordingStore";
import { MAX_RECORDING_MIN, MAX_RECORDINGS, type Recording } from "./recordings";

type Which = Pick<Recording, "number" | "recordedAt" | "pinned">;

export class TakeStore {
  constructor(
    private readonly browser: RecordingStore,
    private readonly folder: FolderLibrary | null,
    private readonly browserNumber: (songId: string, track: number) => number = knownNumber,
  ) {}

  /** The highest take number known without reading anything, so new takes never reuse one. */
  lastNumber(songId: string, track: number): number {
    return Math.max(this.browserNumber(songId, track), this.folder?.lastNumber(songId, track) ?? 0);
  }

  /** Newest first. From the folder only the newest that fit in memory: the library has the rest. */
  async load(songId: string, track: number): Promise<{ recordings: Recording[]; lastNumber: number }> {
    const { recordings, lastNumber } = await this.browser.load(songId, track);
    if (!this.folder) return { recordings, lastNumber };
    await this.folder.start();
    const mine = this.folder.getState().takes.filter((t) => !t.loose && t.songId === songId && t.track === track);
    const have = new Set(recordings.map((r) => r.recordedAt));
    const out = [...recordings];
    for (const m of newestThatFit(mine, MAX_RECORDINGS, MAX_RECORDING_MIN * 60)) {
      if (have.has(m.recordedAt)) continue;
      const rec = await this.folder.load(m.key).catch((err) => {
        console.warn("[folder] could not open a take", err);
        return null;
      });
      if (rec) out.push({ ...rec, id: 0 });
    }
    out.sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0) || b.number - a.number);
    return {
      recordings: out.map((r, i) => ({ ...r, id: -(i + 1) })),
      lastNumber: mine.reduce((n, t) => Math.max(n, t.number), lastNumber),
    };
  }

  /**
   * A new take goes to the browser; `folderLibrary` moves it on. One that has moved is
   * changed there, which may give its clip again under a new name.
   */
  save(songId: string, track: number, rec: Recording): Promise<Blob | void> {
    const { folder } = this;
    if (!folder) return this.browser.save(songId, track, rec);
    return folder.exclusive<Blob | void>(() => {
      const key = folder.keyFor(songId, track, rec);
      return key
        ? folder.update(key, { name: rec.name, pinned: rec.pinned })
        : this.browser.save(songId, track, rec);
    });
  }

  /** The player pressed Delete. */
  remove(songId: string, track: number, rec: Which): Promise<void> {
    const { folder } = this;
    if (!folder) return this.browser.remove(songId, track, rec.number);
    return folder.exclusive(() => {
      const key = folder.keyFor(songId, track, rec);
      return key ? folder.remove(key) : this.browser.remove(songId, track, rec.number);
    });
  }

  /**
   * Takes past the limit. Ones in the folder, or on their way there, only leave
   * the list. Returns how many are really gone.
   */
  async drop(songId: string, track: number, recs: readonly Which[]): Promise<number> {
    let gone = 0;
    for (const r of recs) {
      if (this.folder && (this.folder.keyFor(songId, track, r) || this.folder.wants(r))) continue;
      await this.browser.remove(songId, track, r.number);
      gone += 1;
    }
    return gone;
  }
}

let shared: TakeStore | null = null;

/** Null where there is no IndexedDB (tests, old browsers). */
export function takeStore(): TakeStore | null {
  const browser = deviceRecordingStore();
  if (!browser) return null;
  shared ??= new TakeStore(browser, folderLibrary());
  return shared;
}

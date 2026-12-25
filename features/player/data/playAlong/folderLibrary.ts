/**
 * Takes kept as normal files in a folder the player chose. See
 * docs/recording-studio-plan.md, step 8.
 *
 * A take is always saved in the browser first (`recordingStore.ts`). From there
 * it is moved here: every file is written and read back, and only then does the
 * browser's copy go. A drive that is unplugged, a permission that has lapsed or a
 * full disk therefore leaves the take in the browser, to be moved later.
 *
 * Only Delete in the app deletes a file here. Limits on takes don't.
 */

import {
  folderKey,
  freeName,
  looseKey,
  makeSidecar,
  mediaKind,
  metaOfFound,
  metaOfLoose,
  pairFiles,
  parseSidecar,
  pathOf,
  recordingOf,
  safeFileName,
  takeFileName,
  type FoundFile,
  type FoundTake,
  type Sidecar,
} from "./folderFiles";
import type { RecordingMeta } from "./recordingIndex";
import type { StoredRecording } from "./recordingStore";
import type { Recording } from "./recordings";
import { videoExtension, type RecordingVideo } from "./videoTake";
import { decodeWav24, encodeWav } from "./wav";

/** Which takes go to the folder. */
export type FolderSave = "all" | "pinned";

/**
 * "none": not chosen. "ask": the browser wants a press before it opens it again.
 * "missing": moved, renamed, or on a drive that isn't there.
 */
export type FolderStatus = "unsupported" | "checking" | "none" | "ask" | "missing" | "ready";

export interface FolderState {
  status: FolderStatus;
  name: string;
  save: FolderSave;
  /** Newest first; empty until the folder has been read. */
  takes: readonly RecordingMeta[];
  /** Takes in the browser that belong in the folder. */
  waiting: number;
  moving: boolean;
  /** Plain words for the player. */
  error: string | null;
}

/** The browser's API, where TypeScript doesn't know it yet. */
type Permission = { mode: "readwrite" };
export type FolderHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: Permission) => Promise<PermissionState>;
  requestPermission?: (o: Permission) => Promise<PermissionState>;
};
type MovableFile = FileSystemFileHandle & { move?: (name: string) => Promise<void> };

/** What this needs from around it, so tests can use memory instead. */
export interface FolderDeps {
  supported: () => boolean;
  loadHandle: () => Promise<FolderHandle | null>;
  saveHandle: (h: FolderHandle | null) => Promise<void>;
  /** The browser's own takes. */
  browser: {
    list: () => Promise<RecordingMeta[]>;
    get: (key: string) => Promise<StoredRecording | undefined>;
    remove: (key: string) => Promise<void>;
    toRecording: (row: StoredRecording) => Omit<Recording, "id">;
  };
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  /** One tab at a time. */
  lock: <T>(fn: () => Promise<T>) => Promise<T>;
  writeClip: (clip: RecordingVideo, sound: { samples: Float32Array; sampleRate: number }, out: WritableStream) => Promise<{ sec: number }>;
  clipIsWhole: (file: Blob, sec: number) => Promise<boolean>;
}

const SETTINGS = "learn-bass.folder";
/** Highest take number per song part, so numbers carry on while the folder is closed. */
const NUMBERS = "learn-bass.folder-numbers";
/** The app's own folder, made inside whichever one is chosen when that holds other things. */
export const FOLDER_NAME = "Fretly";
const MAX_DEPTH = 3;
const UNKNOWN_SONG = "Other songs";

type Entry = [string, FileSystemDirectoryHandle | FileSystemFileHandle];
const entriesOf = (dir: FileSystemDirectoryHandle) =>
  (dir as unknown as { entries: () => AsyncIterable<Entry> }).entries();
const errorName = (err: unknown) => (err as { name?: string } | null)?.name ?? "";
const partKey = (songId: string, track: number) => `${songId}\u0000${track}`;

export class FolderLibrary {
  private state: FolderState = {
    status: "checking",
    name: "",
    save: "all",
    takes: [],
    waiting: 0,
    moving: false,
    error: null,
  };
  private readonly listeners = new Set<() => void>();
  private root: FolderHandle | null = null;
  private found = new Map<string, FoundTake>();
  private loose = new Map<string, FoundFile>();
  private readonly titles = new Map<string, string>();
  /** Every song is known, so a take whose song isn't is a deleted song's. */
  private titlesComplete = false;
  /** `.json` files already read, by path, size and date. */
  private readonly read = new Map<string, Sidecar | null>();
  /** Takes that couldn't be moved, not tried again until asked. */
  private readonly failed = new Set<string>();
  private held = false;
  private again = false;
  private running: Promise<void> | null = null;
  private started: Promise<void> | null = null;
  /** Short changes, one after another, so a rename can't fall between two steps of a move. */
  private gate: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: FolderDeps) {
    this.state.save = this.settings().save;
  }

  // --- state ---------------------------------------------------------------

  getState = (): FolderState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<FolderState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  private settings(): { save: FolderSave; chosen: boolean } {
    try {
      const x = JSON.parse(this.deps.storage?.getItem(SETTINGS) ?? "{}");
      return { save: x?.save === "pinned" ? "pinned" : "all", chosen: x?.chosen === true };
    } catch {
      return { save: "all", chosen: false };
    }
  }
  private saveSettings(patch: Partial<{ save: FolderSave; chosen: boolean }>) {
    try {
      this.deps.storage?.setItem(SETTINGS, JSON.stringify({ ...this.settings(), ...patch }));
    } catch {
      /* full or blocked: asked again next time */
    }
  }

  setSave(save: FolderSave): void {
    this.saveSettings({ save });
    this.set({ save });
    void this.sync();
  }

  /** `complete` once every song has had time to load. */
  knowTitles(songs: ReadonlyArray<{ id: string; title: string }>, complete = false): void {
    let news = complete && !this.titlesComplete;
    if (complete) this.titlesComplete = true;
    for (const s of songs) {
      if (this.titles.get(s.id) === s.title) continue;
      this.titles.set(s.id, s.title);
      news = true;
    }
    if (!news) return;
    if (this.state.status === "ready") this.publish();
    void this.sync();
  }

  // --- which folder --------------------------------------------------------

  /** Finds the folder chosen before. Safe to call often; it works once. */
  start(): Promise<void> {
    this.started ??= this.check();
    return this.started;
  }

  /** Looks again: another tab, or Finder, may have changed something. */
  async refresh(): Promise<void> {
    this.started ??= Promise.resolve();
    // Moving takes changes the folder itself; look once it is done.
    await this.running;
    await this.check();
  }

  private async check(): Promise<void> {
    if (!this.deps.supported()) return this.set({ status: "unsupported" });
    try {
      this.root = await this.deps.loadHandle();
    } catch (err) {
      console.warn("[folder] could not read which folder was chosen", err);
      this.root = null;
    }
    const { save } = this.settings();
    if (!this.root) return this.set({ status: "none", name: "", save, takes: [] });
    const allowed = (await this.root.queryPermission?.({ mode: "readwrite" })) ?? "granted";
    if (allowed !== "granted") {
      this.set({ status: "ask", name: this.root.name, save, takes: [] });
      return this.count();
    }
    this.set({ name: this.root.name, save });
    await this.scan();
    void this.sync();
  }

  /** From a press: the browser's folder chooser. False when it was closed. */
  async choose(pick: () => Promise<FolderHandle>): Promise<boolean> {
    let picked: FolderHandle;
    try {
      picked = await pick();
    } catch (err) {
      if (errorName(err) === "AbortError") return false;
      console.warn("[folder] could not choose a folder", err);
      this.set({ error: "That folder couldn’t be opened. Try another one." });
      return false;
    }
    try {
      const root = await homeIn(picked);
      await this.deps.saveHandle(root);
      this.root = root;
    } catch (err) {
      console.warn("[folder] could not use the folder", err);
      this.set({ error: "Fretly couldn’t write to that folder. Try another one." });
      return false;
    }
    this.saveSettings({ chosen: true });
    this.failed.clear();
    this.read.clear();
    this.set({ name: this.root.name, error: null });
    await this.scan();
    void this.sync();
    return true;
  }

  /** From a press: the browser asks whether this site may open the folder again. */
  async open(): Promise<void> {
    if (!this.root) return;
    const allowed = (await this.root.requestPermission?.({ mode: "readwrite" })) ?? "granted";
    if (allowed !== "granted") return this.set({ status: "ask" });
    this.failed.clear();
    this.set({ error: null });
    await this.scan();
    void this.sync();
  }

  /** Stops using the folder. Nothing in it is touched. */
  async forget(): Promise<void> {
    await this.running?.catch(() => undefined);
    await this.deps.saveHandle(null);
    this.saveSettings({ chosen: false });
    this.root = null;
    this.found.clear();
    this.loose.clear();
    this.set({ status: "none", name: "", takes: [], waiting: 0, error: null });
  }

  // --- reading -------------------------------------------------------------

  private async scan(): Promise<void> {
    if (!this.root) return;
    try {
      const media: FoundFile[] = [];
      const sidecars: Array<{ file: FoundFile; sidecar: Sidecar }> = [];
      const walk = async (dir: FileSystemDirectoryHandle, path: string, depth: number) => {
        const files: Promise<void>[] = [];
        for await (const [name, h] of entriesOf(dir)) {
          if (name.startsWith(".")) continue;
          if (h.kind === "directory") {
            if (depth < MAX_DEPTH) await walk(h, path ? `${path}/${name}` : name, depth + 1);
          } else if (mediaKind(name) || /\.json$/i.test(name)) {
            files.push(
              h.getFile().then(
                async (f) => {
                  const file = { dir: path, name, size: f.size, modified: f.lastModified };
                  // Left by a write that never finished.
                  if (!f.size) return;
                  if (mediaKind(name)) return void media.push(file);
                  const sidecar = await this.readSidecar(file, f);
                  if (sidecar) sidecars.push({ file, sidecar });
                },
                // Gone since it was listed.
                () => undefined,
              ),
            );
          }
        }
        await Promise.all(files);
      };
      await walk(this.root, "", 0);
      // Files are read side by side; a steady order keeps the same copy winning.
      const byPath = (a: FoundFile, b: FoundFile) => pathOf(a).localeCompare(pathOf(b));
      const { takes, loose } = pairFiles(
        media.sort(byPath),
        sidecars.sort((a, b) => byPath(a.file, b.file)),
      );
      this.found = new Map(takes.map((t) => [t.key, t]));
      this.loose = new Map(loose.map((f) => [looseKey(pathOf(f)), f]));
      this.set({ status: "ready" });
      this.publish();
      await this.count();
    } catch (err) {
      this.fail(err, "Your folder couldn’t be read.");
    }
  }

  private async readSidecar(file: FoundFile, f: File): Promise<Sidecar | null> {
    const key = `${pathOf(file)}\u0000${file.size}\u0000${file.modified}`;
    const known = this.read.get(key);
    if (known !== undefined) return known;
    const sidecar = parseSidecar(await f.text());
    this.read.set(key, sidecar);
    return sidecar;
  }

  /** Works out the list the pages show. */
  private publish() {
    const songOfDir = new Map<string, string>();
    for (const t of this.found.values()) songOfDir.set(t.json.dir, t.sidecar.songId);
    const songOfTitle = new Map([...this.titles].map(([id, title]) => [safeFileName(title, "").toLowerCase(), id]));
    const takes = [
      ...[...this.found.values()].map(metaOfFound),
      ...[...this.loose.values()].map((f) =>
        metaOfLoose(f, songOfDir.get(f.dir) ?? songOfTitle.get(f.dir.split("/").pop()!.toLowerCase()) ?? ""),
      ),
    ].sort((a, b) => b.recordedAt - a.recordedAt || b.number - a.number);
    const numbers: Record<string, number> = {};
    for (const t of takes) {
      if (t.loose) continue;
      const k = partKey(t.songId, t.track);
      numbers[k] = Math.max(numbers[k] ?? 0, t.number);
    }
    try {
      this.deps.storage?.setItem(NUMBERS, JSON.stringify(numbers));
    } catch {
      /* full or blocked */
    }
    this.set({ takes });
  }

  /** The song's name for a take or file whose song isn't in the library. */
  titleOf(songId: string): string | null {
    if (songId.startsWith("folder:")) return songId.slice(7).split("/").pop() || "Not in a song’s folder";
    for (const t of this.found.values()) if (t.sidecar.songId === songId) return t.sidecar.songTitle;
    return null;
  }

  lastNumber(songId: string, track: number): number {
    try {
      const n = JSON.parse(this.deps.storage?.getItem(NUMBERS) ?? "{}")?.[partKey(songId, track)];
      return typeof n === "number" ? n : 0;
    } catch {
      return 0;
    }
  }

  keyFor(songId: string, track: number, rec: { recordedAt?: number }): string | null {
    const key = rec.recordedAt === undefined ? null : folderKey(songId, track, rec.recordedAt);
    return key && this.found.has(key) ? key : null;
  }

  private async file(at: FoundFile): Promise<File> {
    const dir = await this.dir(at.dir);
    return (await dir.getFileHandle(at.name)).getFile();
  }

  private async dir(path: string, create = false): Promise<FileSystemDirectoryHandle> {
    if (!this.root) throw new DOMException("No folder is open.", "NotFoundError");
    let dir: FileSystemDirectoryHandle = this.root;
    for (const part of path ? path.split("/") : []) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }

  /** The whole recording, or null when it is gone. */
  async load(key: string): Promise<Omit<Recording, "id"> | null> {
    const t = this.found.get(key);
    if (!t) return null;
    const wav = decodeWav24(new Uint8Array(await (await this.file(t.sound)).arrayBuffer()));
    if (!wav) return null;
    const clip = t.video ? await this.file(t.video).catch(() => undefined) : undefined;
    return recordingOf(t.sidecar, wav.samples, clip);
  }

  /** The file to show or share: the video when there is one. */
  async mediaFile(key: string): Promise<File | null> {
    const t = this.found.get(key);
    const at = t ? (t.video ?? t.sound) : this.loose.get(key);
    return at ? this.file(at) : null;
  }

  // --- changing ------------------------------------------------------------

  /** One short change at a time. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.gate.then(fn, fn);
    this.gate = run.catch(() => undefined);
    return run;
  }

  /**
   * Renames or pins a take that is here. Call inside `exclusive`. Gives the clip
   * again when its file got a new name: the one read before no longer opens.
   */
  async update(key: string, change: { name?: string; pinned?: boolean }): Promise<Blob | undefined> {
    const t = this.found.get(key);
    if (!t) throw new Error("This take is no longer in the folder.");
    const take = { ...t.sidecar.take, pinned: !!change.pinned };
    if (change.name) take.name = change.name;
    else delete take.name;
    let next: FoundTake = { ...t, sidecar: { ...t.sidecar, take } };
    if (change.name !== t.sidecar.take.name) next = await this.renameFiles(next);
    next.json = await this.writeSidecar(next);
    this.found.set(key, next);
    this.publish();
    return next.video && next.video.name !== t.video?.name ? this.file(next.video) : undefined;
  }

  /**
   * Gives the files the take's new name, where the browser can rename. Where it
   * can't, they keep the old one: the `.json` holds the real name either way.
   */
  private async renameFiles(t: FoundTake): Promise<FoundTake> {
    const next = { ...t };
    try {
      const dir = await this.dir(t.json.dir);
      const names: string[] = [];
      for await (const [name] of entriesOf(dir)) names.push(name);
      const mine = new Set([t.json, t.sound, t.video].filter((f) => f?.dir === t.json.dir).map((f) => f!.name));
      const base = freeName(takeFileName(t.sidecar.take), names.filter((n) => !mine.has(n)));
      const rename = async (f: FoundFile): Promise<FoundFile> => {
        const h: MovableFile = await dir.getFileHandle(f.name);
        const name = base + f.name.slice(f.name.lastIndexOf("."));
        if (f.dir !== t.json.dir || !h.move || name === f.name) return f;
        await h.move(name);
        return { ...f, name };
      };
      next.sound = await rename(next.sound);
      if (next.video) next.video = await rename(next.video);
      next.json = await rename(next.json);
    } catch (err) {
      console.info("[folder] the files keep their old name", err);
    }
    return next;
  }

  private async writeSidecar(t: FoundTake): Promise<FoundFile> {
    const { video } = t.sidecar;
    t.sidecar = {
      ...t.sidecar,
      sound: { name: t.sound.name, size: t.sound.size },
      ...(video && t.video ? { video: { ...video, name: t.video.name, size: t.video.size } } : {}),
    };
    const dir = await this.dir(t.json.dir);
    return write(dir, t.json.dir, t.json.name, new Blob([JSON.stringify(t.sidecar)]));
  }

  /** Deletes a take's files, or one of the player's own. Call inside `exclusive`. */
  async remove(key: string): Promise<void> {
    const t = this.found.get(key);
    const own = this.loose.get(key);
    // The `.json` last: should one fail, the take is still known.
    for (const f of t ? [t.video, t.sound, t.json] : [own]) {
      if (!f) continue;
      try {
        await (await this.dir(f.dir)).removeEntry(f.name);
      } catch (err) {
        if (errorName(err) !== "NotFoundError") throw err;
      }
    }
    this.found.delete(key);
    this.loose.delete(key);
    this.publish();
  }

  /**
   * Makes a new file beside a song's takes, such as a finished video. `fill` writes
   * it and closes it. A file that fails half way is removed. Returns where it is.
   */
  async addFile(
    song: { id: string; title: string },
    base: string,
    ext: string,
    fill: (out: FileSystemWritableFileStream) => Promise<void>,
  ): Promise<{ dir: string; name: string }> {
    const path = song.id.startsWith("folder:")
      ? song.id.slice(7)
      : (this.dirOf(song.id) ?? safeFileName(song.title, UNKNOWN_SONG));
    const dir = await this.dir(path, true);
    const names: string[] = [];
    for await (const [name] of entriesOf(dir)) names.push(name);
    const name = `${freeName(safeFileName(base, "Video"), names)}.${ext}`;
    const h = await dir.getFileHandle(name, { create: true });
    try {
      await fill(await h.createWritable());
      const f = await h.getFile();
      const file = { dir: path, name, size: f.size, modified: f.lastModified };
      this.loose.set(looseKey(pathOf(file)), file);
    } catch (err) {
      await dir.removeEntry(name).catch(() => undefined);
      if (isAccess(err)) this.fail(err, "Your folder couldn’t be written to.");
      throw err;
    }
    this.publish();
    return { dir: path, name };
  }

  // --- moving takes in -----------------------------------------------------

  /** Whether a take belongs in the folder, open or not. */
  wants(rec: { pinned?: boolean }): boolean {
    const { chosen, save } = this.settings();
    return chosen && this.deps.supported() && (save === "all" || !!rec.pinned);
  }

  /** While recording, nothing else should use the disk. */
  hold(on: boolean): void {
    this.held = on;
    if (!on) void this.sync();
  }

  /** From a press on Try again. */
  async retry(): Promise<void> {
    this.failed.clear();
    this.set({ error: null });
    await this.refresh();
  }

  private async pending(): Promise<RecordingMeta[]> {
    if (!this.settings().chosen) return [];
    return (await this.deps.browser.list()).filter((r) => this.wants(r)).reverse();
  }

  private async count(): Promise<void> {
    const waiting = (await this.pending().catch(() => [])).length;
    if (waiting !== this.state.waiting) this.set({ waiting });
  }

  /** Moves every take that belongs here, oldest first. */
  sync(): Promise<void> {
    this.again = true;
    this.running ??= this.moveAll().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async moveAll(): Promise<void> {
    while (this.again) {
      this.again = false;
      await this.count();
      if (this.state.status !== "ready" || this.held) continue;
      const list = (await this.pending().catch(() => [])).filter(
        (r) => !this.failed.has(r.key) && (this.titlesComplete || this.titles.has(r.songId)),
      );
      if (!list.length) continue;
      this.set({ moving: true });
      for (const meta of list) {
        if (this.held || this.state.status !== "ready") break;
        try {
          await this.deps.lock(() => this.moveOne(meta.key));
        } catch (err) {
          this.failed.add(meta.key);
          this.fail(err, "A take couldn’t be saved to your folder. It is still in this browser.");
          // No folder or no room: the next one would fail too.
          if (isAccess(err) || errorName(err) === "QuotaExceededError") {
            for (const r of list) this.failed.add(r.key);
            break;
          }
        }
        await this.count();
      }
      this.set({ moving: false });
    }
  }

  private async moveOne(browserKey: string): Promise<void> {
    const { browser } = this.deps;
    const row = await browser.get(browserKey);
    // Deleted, or moved by another tab.
    if (!row) return;
    const rec = browser.toRecording(row);
    const key = folderKey(row.songId, row.track, rec.recordedAt!);
    // Copied before, but the browser's copy was never removed.
    const there = this.found.get(key);
    if (there && (!rec.video || there.video)) return browser.remove(browserKey);

    const title = this.titles.get(row.songId) ?? this.titleOf(row.songId) ?? UNKNOWN_SONG;
    const path = this.dirOf(row.songId) ?? safeFileName(title, UNKNOWN_SONG);
    const dir = await this.dir(path, true);
    const names: string[] = [];
    for await (const [name] of entriesOf(dir)) names.push(name);
    const base = freeName(takeFileName(rec), names);
    const written: string[] = [];
    try {
      let video: FoundFile | undefined;
      if (rec.video) {
        const name = `${base}.${videoExtension(rec.video.mimeType)}`;
        written.push(name);
        video = await this.writeVideo(dir, path, name, rec as Recording);
      }
      const wav = encodeWav([rec.samples], rec.sampleRate);
      written.push(`${base}.wav`);
      const sound = await write(dir, path, `${base}.wav`, new Blob([wav]));
      if (!sameBytes(wav, new Uint8Array(await (await this.file(sound)).arrayBuffer()))) {
        throw new Error("The sound didn’t read back as it was written.");
      }
      written.push(`${base}.json`);
      const t: FoundTake = {
        key,
        sidecar: makeSidecar(row.songId, title, row.track, rec, sound, video),
        json: { dir: path, name: `${base}.json`, size: 0, modified: 0 },
        sound,
        ...(video ? { video } : {}),
      };
      t.json = await this.writeSidecar(t);
      if (!parseSidecar(await (await this.file(t.json)).text())) {
        throw new Error("The take’s details didn’t read back.");
      }

      await this.exclusive(async () => {
        const now = await browser.get(browserKey);
        if (!now || browser.toRecording(now).recordedAt !== rec.recordedAt) {
          // Deleted while it was being written.
          for (const name of written) await dir.removeEntry(name).catch(() => undefined);
          return;
        }
        this.found.set(key, t);
        const { name, pinned } = now.take;
        if (name !== rec.name || !!pinned !== !!rec.pinned) await this.update(key, { name, pinned });
        await browser.remove(browserKey);
        this.publish();
      });
    } catch (err) {
      this.found.delete(key);
      for (const name of written) await dir.removeEntry(name).catch(() => undefined);
      throw err;
    }
  }

  /** With the bass as its sound; as filmed, silent, when that can't be done. */
  private async writeVideo(dir: FileSystemDirectoryHandle, path: string, name: string, rec: Recording): Promise<FoundFile> {
    const clip = rec.video!;
    try {
      const h = await dir.getFileHandle(name, { create: true });
      const { sec } = await this.deps.writeClip(clip, rec, await h.createWritable());
      const file = await h.getFile();
      if (!(await this.deps.clipIsWhole(file, sec))) throw new Error("The video didn’t read back whole.");
      return { dir: path, name, size: file.size, modified: file.lastModified };
    } catch (err) {
      if (isAccess(err) || errorName(err) === "QuotaExceededError") throw err;
      console.warn("[folder] saving the video without sound", err);
      const f = await write(dir, path, name, clip.blob);
      if (f.size !== clip.blob.size) throw new Error("The video didn’t read back whole.");
      return f;
    }
  }

  /** Where this song's newest take is, so a folder renamed in Finder stays in use. */
  private dirOf(songId: string): string | null {
    const mine = [...this.found.values()].filter((t) => t.sidecar.songId === songId && t.json.dir);
    return mine.sort((a, b) => b.sidecar.take.recordedAt! - a.sidecar.take.recordedAt!)[0]?.json.dir ?? null;
  }

  private fail(err: unknown, message: string) {
    console.warn("[folder]", err);
    if (errorName(err) === "NotAllowedError") this.set({ status: "ask", takes: [] });
    // A song's own folder can go too; only the top one missing means it is gone.
    else if (errorName(err) === "NotFoundError") void this.probe(message);
    else if (errorName(err) === "QuotaExceededError") this.set({ error: "The disk is full. Your takes are still in this browser." });
    else this.set({ error: message });
  }

  private async probe(message: string) {
    try {
      for await (const entry of entriesOf(this.root!)) {
        void entry;
        break;
      }
      this.set({ error: message });
    } catch {
      this.set({ status: "missing", takes: [] });
    }
  }
}

const isAccess = (err: unknown) => ["NotAllowedError", "NotFoundError"].includes(errorName(err));

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The old file stays until the new one is complete: the browser swaps them on close. */
async function write(dir: FileSystemDirectoryHandle, path: string, name: string, data: Blob): Promise<FoundFile> {
  const h = await dir.getFileHandle(name, { create: true });
  const out = await h.createWritable();
  try {
    await out.write(data);
    await out.close();
  } catch (err) {
    await out.abort().catch(() => undefined);
    throw err;
  }
  const f = await h.getFile();
  return { dir: path, name, size: f.size, modified: f.lastModified };
}

/**
 * The folder to use for the one that was picked. An empty one, one called Fretly
 * or one with takes in it is used as it is; in any other, such as Movies, Fretly
 * gets a folder of its own, so the library isn't every film on the Mac.
 */
async function homeIn(picked: FolderHandle): Promise<FolderHandle> {
  if (picked.name.toLowerCase() === FOLDER_NAME.toLowerCase()) return picked;
  let empty = true;
  for await (const [name, h] of entriesOf(picked)) {
    if (name.startsWith(".")) continue;
    empty = false;
    if (h.kind !== "directory") continue;
    for await (const [inner, f] of entriesOf(h)) {
      if (f.kind === "file" && /\.json$/i.test(inner) && parseSidecar(await (await f.getFile()).text())) return picked;
    }
  }
  return empty ? picked : picked.getDirectoryHandle(FOLDER_NAME, { create: true });
}

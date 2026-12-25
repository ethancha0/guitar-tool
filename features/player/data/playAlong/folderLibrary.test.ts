import { beforeEach, describe, expect, it, vi } from "vitest";
import { FolderLibrary, type FolderDeps, type FolderHandle } from "./folderLibrary";
import type { RecordingMeta } from "./recordingIndex";
import { metaOf } from "./recordingIndex";
import { fromRow, RecordingStore, type RecordingBackend, type StoredRecording } from "./recordingStore";
import { makeRecording, type Recording } from "./recordings";
import { TakeStore } from "./takeStore";

// A folder in memory, with the parts of the browser's API that the library uses.

const err = (name: string) => Object.assign(new Error(name), { name });
let clock = 1;

class MemFile {
  kind = "file" as const;
  data: Blob = new Blob([]);
  at = clock++;
  constructor(
    public name: string,
    private readonly dir: MemDir,
  ) {}
  async getFile() {
    if (this.dir.files.get(this.name) !== this) throw err("NotFoundError");
    return new File([this.data], this.name, { lastModified: this.at });
  }
  async createWritable() {
    this.dir.check();
    const parts: Blob[] = [];
    return {
      write: async (b: Blob) => {
        if (this.dir.top.breakOn?.test(this.name)) throw err(this.dir.top.breakWith);
        parts.push(b);
      },
      close: async () => {
        this.data = new Blob(parts);
        this.at = clock++;
      },
      abort: async () => undefined,
    };
  }
  async move(name: string) {
    this.dir.files.delete(this.name);
    this.name = name;
    this.dir.files.set(name, this);
  }
}

class MemDir {
  kind = "directory" as const;
  files = new Map<string, MemFile | MemDir>();
  permission: PermissionState = "granted";
  gone = false;
  breakOn: RegExp | null = null;
  breakWith = "UnknownError";
  top: MemDir;
  constructor(
    public name: string,
    top?: MemDir,
  ) {
    this.top = top ?? this;
  }
  check() {
    if (this.top.gone) throw err("NotFoundError");
    if (this.top.permission !== "granted") throw err("NotAllowedError");
  }
  queryPermission = async () => this.permission;
  requestPermission = async () => (this.permission = "granted");
  async *entries() {
    this.check();
    yield* [...this.files.entries()];
  }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    this.check();
    const f = this.files.get(name);
    if (f instanceof MemFile) return f;
    if (!o?.create) throw err("NotFoundError");
    const made = new MemFile(name, this);
    this.files.set(name, made);
    return made;
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }) {
    this.check();
    const d = this.files.get(name);
    if (d instanceof MemDir) return d;
    if (!o?.create) throw err("NotFoundError");
    const made = new MemDir(name, this.top);
    this.files.set(name, made);
    return made;
  }
  async removeEntry(name: string) {
    this.check();
    if (!this.files.delete(name)) throw err("NotFoundError");
  }
  /** Every file's path. */
  tree(): string[] {
    return [...this.files.values()]
      .flatMap((f) => (f instanceof MemDir ? f.tree().map((p) => `${f.name}/${p}`) : [f.name]))
      .sort();
  }
  sub(name: string) {
    return this.files.get(name) as MemDir;
  }
  asHandle() {
    return this as unknown as FolderHandle;
  }
}

const DAY = new Date(2026, 11, 24, 20).getTime();
const take = (number: number, over: Partial<Recording> = {}): Recording => ({
  ...makeRecording(
    -number,
    number,
    1,
    {
      sampleRate: 1000,
      samples: Float32Array.from({ length: 2000 }, (_, i) => Math.sin(i + number) / 2),
      startCtx: 10,
      endCtx: 12,
      markers: [{ ctxTime: 10.5, mediaTime: 4, rate: 1, running: true }],
      latencySec: 0.1,
    },
    [],
    null,
  ),
  recordedAt: DAY + number * 60_000,
  ...over,
});
const clip = (text = "picture") => ({ blob: new Blob([text]), mimeType: "video/mp4", startSec: 0 });

function world() {
  const rows = new Map<string, StoredRecording>();
  const backend: RecordingBackend = {
    list: async (songId) => [...rows.values()].filter((r) => r.songId === songId).map((r) => structuredClone(r)),
    put: async (row) => void rows.set(row.key, row),
    remove: async (key) => void rows.delete(key),
  };
  const kept = new Map<string, string>();
  const root = new MemDir("Fretly");
  let handle: FolderHandle | null = null;
  const deps: FolderDeps = {
    supported: () => true,
    loadHandle: async () => handle,
    saveHandle: async (h) => void (handle = h),
    browser: {
      list: async () =>
        [...rows.values()].map((r): RecordingMeta => metaOf(r)).sort((a, b) => b.recordedAt - a.recordedAt),
      get: async (key) => rows.get(key),
      remove: backend.remove,
      toRecording: fromRow,
    },
    storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) },
    lock: (fn) => fn(),
    writeClip: vi.fn(async (c, _s, out) => {
      const w = out as unknown as { write: (b: Blob) => Promise<void>; close: () => Promise<void> };
      await w.write(new Blob([c.blob, "+sound"]));
      await w.close();
      return { sec: 2 };
    }),
    clipIsWhole: async () => true,
  };
  /** As a page opened afresh. */
  const open = () => {
    const library = new FolderLibrary(deps);
    library.knowTitles([{ id: "song", title: "Focus Riff" }]);
    return { library, store: new TakeStore(new RecordingStore(backend), library, () => 0) };
  };
  return { rows, root, deps, open, choose: async (l: FolderLibrary) => l.choose(async () => root.asHandle()) };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("moving takes to the folder", () => {
  it("writes a take as files, then frees the browser, and reads it back after a reload", async () => {
    const w = world();
    const { library, store } = w.open();
    await library.start();
    expect(library.getState().status).toBe("none");
    const t = take(5, { video: clip(), name: "Good/one" });
    await store.save("song", 0, t);
    await w.choose(library);
    await library.sync();
    expect(w.root.tree()).toEqual([
      "Focus Riff/2026-12-24 Good one.json",
      "Focus Riff/2026-12-24 Good one.mp4",
      "Focus Riff/2026-12-24 Good one.wav",
    ]);
    expect(w.rows.size).toBe(0);
    expect(library.getState()).toMatchObject({ status: "ready", waiting: 0, moving: false, error: null });

    const again = w.open();
    const { recordings, lastNumber } = await again.store.load("song", 0);
    expect(lastNumber).toBe(5);
    expect(recordings).toHaveLength(1);
    expect(recordings[0]).toMatchObject({ number: 5, name: "Good/one", recordedAt: t.recordedAt });
    expect(await recordings[0].video!.blob.text()).toBe("picture+sound");
    for (let i = 0; i < 2000; i++) expect(Math.abs(recordings[0].samples[i] - t.samples[i])).toBeLessThan(2 ** -22);
  });

  it("with only pinned takes chosen, waits for the pin, and unpinning moves nothing back", async () => {
    const w = world();
    const { library, store } = w.open();
    library.setSave("pinned");
    await w.choose(library);
    const t = take(1);
    await store.save("song", 0, t);
    await store.save("song", 0, take(2));
    await library.sync();
    expect(w.root.tree()).toEqual([]);
    await store.save("song", 0, { ...t, pinned: true });
    await library.sync();
    expect(w.root.tree()).toHaveLength(2);
    expect(w.rows.size).toBe(1);
    await store.save("song", 0, { ...t, pinned: false });
    await library.sync();
    expect(w.root.tree()).toHaveLength(2);
    expect(library.getState().takes[0].pinned).toBe(false);
  });

  it("keeps the take in the browser and leaves no half files when a write fails, then manages it later", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    w.root.breakOn = /\.json$/;
    await store.save("song", 0, take(1, { video: clip() }));
    await store.save("song", 0, take(2));
    await library.sync();
    expect(w.rows.size).toBe(2);
    expect(w.root.tree()).toEqual([]);
    expect(library.getState()).toMatchObject({ waiting: 2, moving: false });
    expect(library.getState().error).toMatch(/still in this browser/);
    w.root.breakOn = null;
    await library.retry();
    await library.sync();
    expect(w.rows.size).toBe(0);
    expect(library.getState().error).toBeNull();
  });

  it("says when the disk is full", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    w.root.breakOn = /wav$/;
    w.root.breakWith = "QuotaExceededError";
    await store.save("song", 0, take(1));
    await library.sync();
    expect(library.getState().error).toMatch(/disk is full/);
    expect(w.rows.size).toBe(1);
  });

  it("saves the clip as filmed when the sound can't be added", async () => {
    const w = world();
    w.deps.writeClip = async () => {
      throw new Error("no encoder");
    };
    const { library, store } = w.open();
    await w.choose(library);
    await store.save("song", 0, take(1, { video: clip("silent") }));
    await library.sync();
    expect(w.rows.size).toBe(0);
    const { recordings } = await store.load("song", 0);
    expect(await recordings[0].video!.blob.text()).toBe("silent");
  });

  it("keeps a rename made, and honours a delete made, while the files were being written", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    const act: Array<() => Promise<unknown>> = [];
    const write = w.deps.writeClip;
    w.deps.writeClip = async (...a) => {
      await act.shift()?.();
      return write(...a);
    };
    const one = take(1, { video: clip() });
    act.push(() => store.save("song", 0, { ...one, name: "Renamed" }));
    await store.save("song", 0, one);
    await library.sync();
    expect(library.getState().takes[0].name).toBe("Renamed");
    expect(w.root.tree()[0]).toBe("Focus Riff/2026-12-24 Renamed.json");
    const two = take(2, { video: clip() });
    act.push(() => store.remove("song", 0, two));
    await store.save("song", 0, two);
    await library.sync();
    expect(w.root.tree()).toHaveLength(3);
    expect(w.rows.size).toBe(0);
  });

  it("waits while recording", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    library.hold(true);
    await store.save("song", 0, take(1));
    await library.sync();
    expect(w.rows.size).toBe(1);
    library.hold(false);
    await library.sync();
    expect(w.rows.size).toBe(0);
  });

  it("doesn't write a second copy when only the last step was missed", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    await store.save("song", 0, take(1));
    const row = [...w.rows.values()][0];
    await library.sync();
    w.rows.set(row.key, row);
    await library.sync();
    expect(w.rows.size).toBe(0);
    expect(w.root.tree()).toHaveLength(2);
  });

  it("keeps two takes that share a number, such as from two browsers", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    await store.save("song", 0, take(1));
    await library.sync();
    await store.save("song", 0, take(1, { recordedAt: DAY + 5 }));
    await library.sync();
    expect((await store.load("song", 0)).recordings).toHaveLength(2);
    expect(w.root.tree()).toContain("Focus Riff/2026-12-24 Take 1 2.wav");
  });
});

describe("the folder going away", () => {
  it("asks again when Chrome wants a press, saving in the browser meanwhile", async () => {
    const w = world();
    const first = w.open();
    await w.choose(first.library);
    await first.store.save("song", 0, take(4));
    await first.library.sync();
    w.root.permission = "prompt";
    const { library, store } = w.open();
    await library.start();
    expect(library.getState()).toMatchObject({ status: "ask", name: "Fretly" });
    expect(store.lastNumber("song", 0)).toBe(4);
    await store.save("song", 0, take(5));
    await library.sync();
    expect(library.getState()).toMatchObject({ status: "ask", waiting: 1 });
    await library.open();
    await library.sync();
    expect(library.getState().status).toBe("ready");
    expect(library.getState().takes.map((t) => t.number)).toEqual([5, 4]);
  });

  it("says when it can't be found, loses nothing, and recovers", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    w.root.gone = true;
    await store.save("song", 0, take(1));
    await library.sync();
    await vi.waitFor(() => expect(library.getState().status).toBe("missing"));
    expect(w.rows.size).toBe(1);
    w.root.gone = false;
    await library.retry();
    await library.sync();
    expect(library.getState().status).toBe("ready");
    expect(w.rows.size).toBe(0);
  });

  it("stops using it without touching the files", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    await store.save("song", 0, take(1));
    await library.sync();
    await library.forget();
    expect(library.getState()).toMatchObject({ status: "none", takes: [] });
    expect(w.root.tree()).toHaveLength(2);
    await store.save("song", 0, take(2));
    await library.sync();
    expect(w.rows.size).toBe(1);
  });
});

const moved = async (...takes: Recording[]) => {
  const w = world();
  const s = w.open();
  await w.choose(s.library);
  for (const t of takes) await s.store.save("song", 0, t);
  await s.library.sync();
  return { ...w, ...s };
};

describe("changing takes", () => {
  it("renames the files too, and gives the clip again under its new name", async () => {
    const t = take(1, { video: clip() });
    const w = await moved(t);
    const again = (await w.store.save("song", 0, { ...t, name: "Best" })) as Blob;
    expect(await again.text()).toBe("picture+sound");
    expect(w.root.tree().map((p) => p.split("/")[1])).toEqual([
      "2026-12-24 Best.json",
      "2026-12-24 Best.mp4",
      "2026-12-24 Best.wav",
    ]);
  });

  it("deletes a take's files on Delete, and on nothing else", async () => {
    const w = await moved(take(1), take(2));
    expect(await w.store.drop("song", 0, [take(1), take(2)])).toBe(0);
    expect(w.root.tree()).toHaveLength(4);
    await w.store.remove("song", 0, take(1));
    expect(w.root.tree()).toEqual(["Focus Riff/2026-12-24 Take 2.json", "Focus Riff/2026-12-24 Take 2.wav"]);
  });

  it("doesn't drop a take that is still on its way to the folder", async () => {
    const w = world();
    const { library, store } = w.open();
    await w.choose(library);
    library.hold(true);
    await store.save("song", 0, take(1));
    expect(await store.drop("song", 0, [take(1)])).toBe(0);
    expect(w.rows.size).toBe(1);
    library.setSave("pinned");
    expect(await store.drop("song", 0, [take(1)])).toBe(1);
    expect(w.rows.size).toBe(0);
  });

  it("follows files renamed in Finder and a song's folder renamed there", async () => {
    const w = await moved(take(1));
    const song = w.root.sub("Focus Riff");
    await (song.files.get("2026-12-24 Take 1.wav") as MemFile).move("mine.wav");
    w.root.files.delete("Focus Riff");
    song.name = "Riff";
    w.root.files.set("Riff", song);
    await w.library.refresh();
    expect(w.library.getState().takes[0].folder).toEqual({ dir: "Riff", file: "mine.wav" });
    await w.store.save("song", 0, take(2));
    await w.library.sync();
    expect(w.root.sub("Focus Riff")).toBeUndefined();
    expect(w.root.tree()).toContain("Riff/2026-12-24 Take 2.wav");
  });

  it("shows a video dropped in a song's folder under that song", async () => {
    const w = await moved(take(1));
    const f = await w.root.sub("Focus Riff").getFileHandle("IMG_1.MOV", { create: true });
    (f as MemFile).data = new Blob(["phone"]);
    const other = await w.root.getDirectoryHandle("Covers", { create: true });
    ((await other.getFileHandle("a.mp4", { create: true })) as MemFile).data = new Blob(["x"]);
    await w.library.refresh();
    const loose = w.library.getState().takes.filter((t) => t.loose);
    expect(loose.map((t) => [t.name, t.songId])).toEqual([
      ["a", "folder:Covers"],
      ["IMG_1", "song"],
    ]);
    expect(w.library.titleOf("folder:Covers")).toBe("Covers");
    expect((await w.store.load("song", 0)).recordings).toHaveLength(1);
    await w.library.exclusive(() => w.library.remove(loose[1].key));
    expect(w.root.tree().some((p) => p.includes("IMG_1"))).toBe(false);
  });
});

describe("which folder", () => {
  it("makes its own inside one that holds other things, and uses an empty one as it is", async () => {
    const w = world();
    const movies = new MemDir("Movies");
    movies.files.set("film.mp4", new MemFile("film.mp4", movies));
    const { library } = w.open();
    await library.choose(async () => movies.asHandle());
    expect(library.getState().name).toBe("Fretly");
    expect(movies.sub("Fretly")).toBeDefined();
    await library.choose(async () => new MemDir("Bass takes").asHandle());
    expect(library.getState().name).toBe("Bass takes");
  });

  it("changes nothing when the chooser is closed", async () => {
    const { library } = world().open();
    await library.start();
    expect(await library.choose(async () => Promise.reject(err("AbortError")))).toBe(false);
    expect(library.getState()).toMatchObject({ status: "none", error: null });
  });
});

describe("adding files", () => {
  const fill = (text: string) => async (out: FileSystemWritableFileStream) => {
    await out.write(new Blob([text]));
    await out.close();
  };

  it("puts a finished video beside the song's takes, never over another file", async () => {
    const w = await moved(take(1));
    const song = { id: "song", title: "Focus Riff" };
    expect(await w.library.addFile(song, "Take 1 edit", "mp4", fill("a"))).toEqual({ dir: "Focus Riff", name: "Take 1 edit.mp4" });
    expect((await w.library.addFile(song, "Take 1 edit", "mp4", fill("bb"))).name).toBe("Take 1 edit 2.mp4");
    const loose = w.library.getState().takes.filter((t) => t.loose);
    expect(loose.map((t) => [t.name, t.songId, t.bytes]).sort((a, b) => Number(a[2]) - Number(b[2]))).toEqual([
      ["Take 1 edit", "song", 1],
      ["Take 1 edit 2", "song", 2],
    ]);
    // A song without takes gets a folder of its own; a folder that isn't a song's stays in use.
    expect((await w.library.addFile({ id: "x", title: "New/Song" }, "IMG_1", "mov", fill("c"))).dir).toBe("New Song");
    expect((await w.library.addFile({ id: "folder:Covers", title: "Covers" }, "b", "mov", fill("c"))).dir).toBe("Covers");
  });

  it("leaves nothing behind when it fails or is cancelled", async () => {
    const w = await moved(take(1));
    const before = w.root.tree();
    await expect(
      w.library.addFile({ id: "song", title: "Focus Riff" }, "half", "mp4", async () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    expect(w.root.tree()).toEqual(before);
    expect(w.library.getState().takes.some((t) => t.loose)).toBe(false);
  });
});

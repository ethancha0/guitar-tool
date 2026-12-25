import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SongVersions } from "./bars";

const account = vi.hoisted(() => ({
  files: new Map<string, string>(),
  user: { id: "u1" } as { id: string } | null,
  on: true,
  fail: false,
}));

vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => account.on,
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: account.user } }) },
    storage: {
      from: () => ({
        list: async (folder: string) =>
          account.fail
            ? { data: null, error: new Error("offline") }
            : {
                data: [...account.files.keys()]
                  .filter((path) => path.startsWith(`${folder}/`))
                  .map((path) => ({ name: path.slice(folder.length + 1) })),
                error: null,
              },
        download: async (path: string) => ({ data: new Blob([account.files.get(path)!]), error: null }),
        upload: async (path: string, file: Blob) => {
          account.files.set(path, await file.text());
          return { data: {}, error: null };
        },
        remove: async (paths: string[]) => {
          paths.forEach((path) => account.files.delete(path));
          return { data: [], error: null };
        },
      }),
    },
  }),
}));

const {
  deleteVersions,
  loadDrafts,
  loadVersions,
  loadVersionsToOpen,
  moveVersions,
  saveDrafts,
  saveVersions,
  setVersionsBackend,
  syncVersions,
} = await import("./versionStore");

const versions = (madeAt: number): SongVersions => ({
  v: 1,
  madeAt,
  track: 1,
  part: "abc",
  levels: { easy: [[[0, 1, 3, 16]]] },
  replaced: {},
  usd: null,
});

let device: Map<string, unknown>;
const useDevice = (rows: Map<string, unknown>) =>
  setVersionsBackend({
    get: async (key) => rows.get(key),
    put: async (key, value) => void rows.set(key, value),
    remove: async (key) => void rows.delete(key),
  });

beforeEach(() => {
  account.files.clear();
  account.on = true;
  account.fail = false;
  account.user = { id: "u1" };
  device = new Map();
  useDevice(device);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => void vi.restoreAllMocks());

describe("versions on this device", () => {
  it("keeps them, and reads them back after a reload", async () => {
    await saveVersions("song", versions(1), false);
    expect(account.files.size).toBe(0);
    useDevice(device);
    expect(await loadVersions("song")).toEqual(versions(1));
    expect(await loadVersions("other")).toBeNull();
  });

  it("does not trust a row it can't read", async () => {
    device.set("song", { v: 1, levels: { easy: [["x"]] } });
    expect(await loadVersions("song")).toBeNull();
  });

  it("lets a song open when the device's copy is slow, and has it later", async () => {
    vi.useFakeTimers();
    let arrive = (_: unknown) => {};
    setVersionsBackend({
      get: () => new Promise((resolve) => (arrive = resolve)),
      put: async () => undefined,
      remove: async () => undefined,
    });
    const opened = loadVersionsToOpen("song");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await opened).toBeNull();
    const later = loadVersions("song");
    arrive(versions(1));
    expect(await later).toEqual(versions(1));
    vi.useRealTimers();
  });

  it("shows new versions even where the browser won't store them", async () => {
    setVersionsBackend({
      get: async () => Promise.reject(new Error("no storage")),
      put: async () => Promise.reject(new Error("no storage")),
      remove: async () => undefined,
    });
    expect(await loadVersions("song")).toBeNull();
    await saveVersions("song", versions(1), false);
    expect(await loadVersions("song")).toEqual(versions(1));
  });
});

describe("versions on the account", () => {
  it("keeps one file, with the newest versions", async () => {
    await saveVersions("song", versions(1), true);
    await saveVersions("song", versions(2), true);
    expect([...account.files.keys()]).toEqual(["u1/song/versions-2.json"]);
    expect(JSON.parse(account.files.get("u1/song/versions-2.json")!)).toEqual(versions(2));
  });

  it("brings them to another device, and to this one when they are newer there", async () => {
    account.files.set("u1/song/versions-5.json", JSON.stringify(versions(5)));
    await syncVersions("song");
    expect(await loadVersions("song")).toEqual(versions(5));
    expect(device.get("song")).toEqual(versions(5));

    account.files.clear();
    account.files.set("u1/song/versions-9.json", JSON.stringify(versions(9)));
    await syncVersions("song");
    expect(await loadVersions("song")).toEqual(versions(9));
  });

  it("sends this device's when the account missed them", async () => {
    account.fail = true;
    await saveVersions("song", versions(3), true);
    expect(account.files.size).toBe(0);
    account.fail = false;
    await syncVersions("song");
    expect([...account.files.keys()]).toEqual(["u1/song/versions-3.json"]);
  });

  it("leaves the device's alone without an account or a connection", async () => {
    await saveVersions("song", versions(3), false);
    account.user = null;
    await syncVersions("song");
    account.on = false;
    await syncVersions("song");
    account.on = true;
    account.fail = true;
    await syncVersions("song");
    expect(await loadVersions("song")).toEqual(versions(3));
  });

  it("deletes them with the song, but not its other files", async () => {
    account.files.set("u1/song/tab.gp", "tab");
    await saveVersions("song", versions(3), true);
    await saveDrafts("song", {});
    await deleteVersions("song");
    expect([...account.files.keys()]).toEqual(["u1/song/tab.gp"]);
    expect(device.size).toBe(0);
    expect(await loadVersions("song")).toBeNull();
  });

  it("moves them when a song gets its new id in the account", async () => {
    await saveVersions("old", versions(3), false);
    await moveVersions("old", "new");
    expect(await loadVersions("old")).toBeNull();
    expect(await loadVersions("new")).toEqual(versions(3));
    expect([...account.files.keys()]).toEqual(["u1/new/versions-3.json"]);
    expect([...device.keys()]).toEqual(["new"]);
  });
});

describe("finished passages", () => {
  it("are kept until the job is done", async () => {
    const reply = { levels: {}, replaced: {}, usd: 0.1 };
    await saveDrafts("song", { a: reply });
    expect(await loadDrafts("song")).toEqual({ a: reply });
    await saveDrafts("song", null);
    expect(await loadDrafts("song")).toEqual({});
  });
});

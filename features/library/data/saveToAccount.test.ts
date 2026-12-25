import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const uploadSongToAccount = vi.fn();
const queueAlignment = vi.fn();
const audio = new Map<string, Blob>();

vi.mock("./supabaseSongStore", () => ({
  uploadSongToAccount: (input: unknown) => uploadSongToAccount(input),
  saveSyncMapToAccount: async () => undefined,
  useSupabaseSongs: () => [],
}));
vi.mock("@/features/player/data/alignmentQueue", () => ({
  queueAlignment: (input: unknown) => queueAlignment(input),
}));
vi.mock("@/features/player/data/audioStore", () => ({
  getBackingAudio: async (id: string) => audio.get(id),
  putBackingAudio: async (id: string, blob: Blob) => void audio.set(id, blob),
  deleteBackingAudio: async (id: string) => void audio.delete(id),
}));

async function load() {
  vi.resetModules();
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
    },
    dispatchEvent: () => true,
  });
  const store = await import("./songStore");
  const { saveSongToAccount } = await import("./saveToAccount");
  store.addImportedSong({
    id: "monster",
    title: "Monster",
    artist: "YOASOBI",
    durationSec: 206,
    bpm: 170,
    difficulty: "advanced",
    hasAudio: true,
    hasTab: true,
    tabData: btoa("tab"),
    createdAt: 1,
    tabFileName: "monster.gp",
    audioFileNames: ["monster.mp3"],
  });
  audio.set("monster", new Blob(["audio"], { type: "audio/mpeg" }));
  return { store, saveSongToAccount };
}

describe("saveSongToAccount", () => {
  beforeEach(() => {
    audio.clear();
    uploadSongToAccount.mockImplementation(async ({ song }) => ({
      ...song,
      persisted: true,
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("moves the song to a new id and starts its alignment", async () => {
    const { store, saveSongToAccount } = await load();
    store.patchAudioSync("monster", {
      dtwStatus: "failed",
      dtwMessage: "Sign in to align a song.",
      backingVol: 0.3,
    });
    store.setPreferredTrackIndex("monster", 2);

    const id = await saveSongToAccount("monster");

    // Every account shares one id space, so "monster" itself may be taken.
    expect(id).toMatch(/^monster-[a-z0-9]+$/);
    expect(store.getImportedSong("monster")).toBeUndefined();
    expect(store.isBrowserOnly(store.getImportedSong(id))).toBe(false);
    expect([...audio.keys()]).toEqual([id]);
    expect(store.getPreferredTrackIndex(id)).toBe(2);
    // The old failure was about the old copy; carrying it over would stop the
    // song from ever being aligned on open.
    expect(store.getAudioSync(id)).toEqual({ offsetMs: 0, backingVol: 0.3 });
    expect(queueAlignment).toHaveBeenCalledWith(
      expect.objectContaining({ songId: id }),
    );
  });

  it("takes the song's versions along, and the passages of a job it stops", async () => {
    const { saveSongToAccount } = await load();
    const store = await import("@/features/versions/data/versionStore");
    const kept = new Map<string, unknown>();
    store.setVersionsBackend({
      get: async (key) => kept.get(key),
      put: async (key, value) => void kept.set(key, value),
      remove: async (key) => void kept.delete(key),
    });
    const versions = { v: 1 as const, madeAt: 1, track: 1, part: "x", levels: { easy: [[]] }, replaced: {}, usd: 1 };
    const drafts = { passage: { levels: {}, replaced: {}, usd: 0.5 } };
    await store.saveVersions("monster", versions, false);
    await store.saveDrafts("monster", drafts);

    const id = await saveSongToAccount("monster");

    expect(await store.loadVersions(id)).toEqual(versions);
    expect(await store.loadDrafts(id)).toEqual(drafts);
    expect(await store.loadVersions("monster")).toBeNull();
    expect([...kept.keys()].filter((key) => !key.startsWith(id))).toEqual([]);
  });

  it("keeps an existing map instead of aligning again", async () => {
    const { store, saveSongToAccount } = await load();
    const syncMap = {
      points: [
        { scoreTime: 0, audioTime: 1 },
        { scoreTime: 10, audioTime: 11 },
      ],
      method: "dtw:mrmsdtw",
      status: "ok" as const,
      createdAt: 1,
    };
    store.patchAudioSync("monster", { syncMap });
    const id = await saveSongToAccount("monster");
    expect(store.getAudioSync(id)).toMatchObject({ syncMap, dtwStatus: "ready" });
    expect(queueAlignment).not.toHaveBeenCalled();
  });

  it("leaves the song untouched when the upload fails", async () => {
    const { store, saveSongToAccount } = await load();
    uploadSongToAccount.mockRejectedValue(new Error("offline"));
    await expect(saveSongToAccount("monster")).rejects.toThrow("offline");
    expect(store.getImportedSong("monster")?.tabData).toBe(btoa("tab"));
    expect([...audio.keys()]).toEqual(["monster"]);
  });

  it("says so when the recording is gone", async () => {
    const { saveSongToAccount } = await load();
    audio.clear();
    await expect(saveSongToAccount("monster")).rejects.toThrow(/recording/);
    expect(uploadSongToAccount).not.toHaveBeenCalled();
  });
});

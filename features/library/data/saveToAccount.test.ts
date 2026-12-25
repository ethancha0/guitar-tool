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

  it("takes the no-bass track along inside this browser, and uploads nothing of it", async () => {
    const { saveSongToAccount } = await load();
    const noBass = new Blob(["no bass"], { type: "audio/wav" });
    audio.set("monster:no-bass", noBass);
    const id = await saveSongToAccount("monster");
    expect([...audio.keys()].sort()).toEqual([id, `${id}:no-bass`]);
    expect(audio.get(`${id}:no-bass`)).toBe(noBass);
    for (const [input] of uploadSongToAccount.mock.calls) {
      expect(Object.values(input as object)).not.toContain(noBass);
    }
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

  // Work done by hand. The aligner starts from it, now that it can reach the song.
  it("takes places lined up by hand along, and aligns between them", async () => {
    const { store, saveSongToAccount } = await load();
    store.upsertSyncAnchor("monster", { scoreTime: 0, audioTime: 1.2 });
    store.upsertSyncAnchor("monster", { scoreTime: 200, audioTime: 201.5 });

    const id = await saveSongToAccount("monster");

    expect(store.getAudioSync(id)?.syncMap?.anchors).toHaveLength(2);
    expect(store.getAudioSync(id)?.dtwStatus).toBe("ready");
    expect(queueAlignment).toHaveBeenCalledWith(
      expect.objectContaining({ songId: id, force: true }),
    );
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

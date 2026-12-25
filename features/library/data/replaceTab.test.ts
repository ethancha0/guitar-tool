import * as alphaTab from "@coderline/alphatab";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportedSong } from "./songStore";

const queueAlignment = vi.fn();
const readScoreTempo = vi.fn();
const audio = new Map<string, Blob>();
vi.mock("@/features/player/data/alignmentQueue", () => ({
  queueAlignment: (input: unknown) => queueAlignment(input),
}));
vi.mock("@/features/player/data/audioStore", () => ({
  getBackingAudio: async (id: string) => audio.get(id),
  putBackingAudio: async () => undefined,
}));
vi.mock("@/features/player/data/trackSynth", () => ({
  readScoreTempo: (bytes: Uint8Array) => readScoreTempo(bytes),
}));

/** One account row and the files behind it. */
let row: Record<string, unknown>;
let files: string[];
const tabs = new Map<string, Uint8Array<ArrayBuffer>>();
const upload = vi.fn();
const update = vi.fn();
const single = vi.fn();
let configured = true;
vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => configured,
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    storage: {
      from: () => ({
        upload,
        download: async (path: string) =>
          files.includes(path)
            ? { data: new Blob([tabs.get(path) ?? "old"]), error: null }
            : { data: null, error: { message: "not found" } },
        remove: async (paths: string[]) => {
          files = files.filter((path) => !paths.includes(path));
          return { error: null };
        },
      }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ single }) }),
      update: (values: object) => ({
        eq: () => {
          const written = update(values);
          // A map is saved only where the row still has the tab it is for.
          return Object.assign(written, { eq: () => written });
        },
      }),
    }),
  }),
}));

const OLD_TAB = "u/song/old.gp";
const NEW_TAB = /^u\/song\/[a-z0-9]+\/new\.gp$/;
const song: ImportedSong = {
  id: "song",
  title: "Song",
  artist: "Artist",
  durationSec: 200,
  bpm: 100,
  difficulty: "advanced",
  hasAudio: true,
  hasTab: true,
  createdAt: 1,
  tabData: btoa("old"),
  tabFileName: "old.gp",
  audioFileNames: ["song.mp3"],
};
const syncMap = {
  points: [
    { scoreTime: 0, audioTime: 1 },
    { scoreTime: 10, audioTime: 11 },
  ],
  anchors: [{ scoreTime: 5, audioTime: 6 }],
  method: "dtw:mrmsdtw",
  status: "ok" as const,
  createdAt: 1,
};
const tab = { file: new File(["new"], "new.gp"), track: 3 };

async function load() {
  vi.resetModules();
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
      removeItem: (k: string) => void values.delete(k),
    },
    dispatchEvent: () => true,
  });
  return { store: await import("./songStore"), ...(await import("./replaceTab")) };
}

beforeEach(() => {
  configured = true;
  tabs.clear();
  audio.clear();
  audio.set("song", new Blob(["audio"]));
  files = [OLD_TAB];
  row = {
    id: "song",
    title: "Song",
    artist: "Artist",
    duration_sec: 200,
    bpm: 100,
    difficulty: "advanced",
    tab_path: OLD_TAB,
    audio_path: "u/song/song.mp3",
    tab_file_name: "old.gp",
    audio_file_names: ["song.mp3"],
    youtube_source: null,
    sync_map: syncMap,
    created_at: "2026-01-01T00:00:00Z",
  };
  readScoreTempo.mockResolvedValue(140);
  upload.mockImplementation(async (path: string) => {
    files.push(path);
    return { error: null };
  });
  update.mockImplementation(async (values: object) => {
    row = { ...row, ...values };
    return { error: null };
  });
  single.mockImplementation(async () => ({ data: { ...row }, error: null }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("replaceSongTab", () => {
  describe("with sections for song cuts", () => {
    const gp = async (tex: string) => {
      const settings = new alphaTab.Settings();
      const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
      return new alphaTab.exporter.Gp7Exporter().export(score, settings) as Uint8Array<ArrayBuffer>;
    };
    const section = { id: "x", songId: "song", name: "Chorus", startBar: 2, endBar: 4, source: "manual" };
    const keepSection = () =>
      window.localStorage.setItem(
        "learn-bass.song-cuts",
        JSON.stringify({ song: { sections: [section], cuts: [], updatedAt: 5 } }),
      );
    const kept = () => JSON.parse(window.localStorage.getItem("learn-bass.song-cuts")!).song.sections;
    /** The same bars, with the repeat of the first two put back. */
    const repeated = async () => ({
      file: new File([await gp("\\ro :1 C4 | \\rc 2 D4 | E4 | F4")], "new.gp"),
    });

    it("moves them to the new tab's bars", async () => {
      configured = false;
      const { store, replaceSongTab } = await load();
      const flat = await gp(":1 C4 | D4 | E4 | F4");
      store.addImportedSong({ ...song, tabData: btoa(String.fromCharCode(...flat)) });
      keepSection();
      await replaceSongTab("song", await repeated());
      expect(kept()).toEqual([{ ...section, startBar: 4, endBar: 6 }]);
    });

    it("moves them for an account song that isn't open here", async () => {
      tabs.set(OLD_TAB, await gp(":1 C4 | D4 | E4 | F4"));
      const { replaceSongTab } = await load();
      keepSection();
      await replaceSongTab("song", await repeated());
      expect(files).not.toContain(OLD_TAB);
      expect(kept()).toEqual([{ ...section, startBar: 4, endBar: 6 }]);
    });
  });

  it("swaps the tab, forgets the old map and lines the song up again", async () => {
    configured = false;
    const { store, replaceSongTab } = await load();
    store.addImportedSong(song);
    store.patchAudioSync("song", {
      syncMap,
      dtwStatus: "ready",
      realignedFor: 3,
      backingVol: 0.4,
    });

    await replaceSongTab("song", tab);

    expect(store.getImportedSong("song")).toEqual({
      ...song,
      tabData: btoa("new"),
      tabFileName: "new.gp",
      bpm: 140,
    });
    // The corrections go with the map: their seconds are the old tab's.
    expect(store.getAudioSync("song")).toEqual({ offsetMs: 0, backingVol: 0.4 });
    expect(store.getPreferredTrackIndex("song")).toBe(3);
    expect(queueAlignment).toHaveBeenCalledWith(
      expect.objectContaining({ songId: "song", restart: true }),
    );
  });

  it("changes nothing when the file isn't a tab", async () => {
    const { store, replaceSongTab } = await load();
    store.addImportedSong({ ...song, persisted: true });
    store.patchAudioSync("song", { syncMap });
    readScoreTempo.mockResolvedValue(null);

    await expect(replaceSongTab("song", tab)).rejects.toThrow("could not be read");
    expect(store.getImportedSong("song")?.tabData).toBe(btoa("old"));
    expect(store.getAudioSync("song")?.syncMap?.points).toHaveLength(2);
    expect(upload).not.toHaveBeenCalled();
  });

  it("puts the new tab in the account, and removes the old one last", async () => {
    const { store, replaceSongTab } = await load();
    store.addImportedSong({ ...song, persisted: true });

    await replaceSongTab("song", tab);

    expect(row).toMatchObject({ tab_file_name: "new.gp", bpm: 140, sync_map: null });
    expect(files).toEqual([expect.stringMatching(NEW_TAB)]);
    expect(row.tab_path).toBe(files[0]);
    expect(store.getImportedSong("song")).toMatchObject({
      tabData: btoa("new"),
      persisted: true,
    });
  });

  it("leaves a song that isn't on this device for the player to download", async () => {
    audio.clear();
    const { store, replaceSongTab } = await load();
    await replaceSongTab("song", tab);
    expect(row.tab_path).toMatch(NEW_TAB);
    expect(store.getImportedSong("song")).toBeUndefined();
    expect(queueAlignment).not.toHaveBeenCalled();
  });

  it("keeps the old tab when the account refuses the change", async () => {
    const { store, replaceSongTab } = await load();
    store.addImportedSong({ ...song, persisted: true });
    store.patchAudioSync("song", { syncMap });
    update.mockResolvedValue({ error: { code: "42501", message: "denied" } });

    await expect(replaceSongTab("song", tab)).rejects.toMatchObject({ message: "denied" });
    expect(files).toEqual([OLD_TAB]);
    expect(store.getImportedSong("song")?.tabData).toBe(btoa("old"));
    expect(store.getAudioSync("song")?.syncMap?.points).toHaveLength(2);
  });

  it("succeeds when the change was saved but the response was lost", async () => {
    const { store, replaceSongTab } = await load();
    store.addImportedSong({ ...song, persisted: true });
    update.mockImplementation(async (values: object) => {
      row = { ...row, ...values };
      return { error: { message: "Failed to fetch" } };
    });
    await replaceSongTab("song", tab);
    expect(files).toEqual([expect.stringMatching(NEW_TAB)]);
  });

  it("works on a project whose table has no sync_map yet", async () => {
    const { store, replaceSongTab } = await load();
    store.addImportedSong({ ...song, persisted: true });
    update.mockImplementation(async (values: object) => {
      if ("sync_map" in values) return { error: { code: "PGRST204" } };
      row = { ...row, ...values };
      return { error: null };
    });
    await replaceSongTab("song", tab);
    expect(row).toMatchObject({ tab_file_name: "new.gp" });
  });
});

describe("the song a tab is being looked for", () => {
  afterEach(() => vi.useRealTimers());

  it("is remembered for the bookmark, for an hour", async () => {
    const { getSongAwaitingTab, setSongAwaitingTab } = await load();
    expect(getSongAwaitingTab()).toBeNull();
    vi.useFakeTimers();
    setSongAwaitingTab({ id: "song", title: "Song" });
    vi.advanceTimersByTime(59 * 60_000);
    expect(getSongAwaitingTab()).toEqual({ id: "song", title: "Song" });
    vi.advanceTimersByTime(2 * 60_000);
    expect(getSongAwaitingTab()).toBeNull();

    setSongAwaitingTab({ id: "song", title: "Song" });
    setSongAwaitingTab(null);
    expect(getSongAwaitingTab()).toBeNull();
  });
});

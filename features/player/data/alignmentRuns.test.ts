import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportedSong, StoredSyncMap } from "@/features/library/data/songStore";
import { ALIGNER_VERSION } from "./alignerVersion";

/**
 * The live site from end to end: a song is lined up on GitHub, and what comes of it is
 * written to the song's account row. The queue and the stores are the real ones. The
 * account, GitHub, the browser's storage and the clock are stand-ins.
 */

const MIN = 60_000;

// --- the account: one row per song ---------------------------------------------

type Row = { id: string; tab_path: string; sync_map: Partial<StoredSyncMap> | null } & Record<string, unknown>;
let rows: Record<string, Row>;

const rowOf = (id: string, tab = `u/${id}/tab.gp`): Row => ({
  id,
  title: id,
  artist: "Artist",
  duration_sec: 200,
  bpm: 120,
  difficulty: "advanced",
  tab_path: tab,
  audio_path: `u/${id}/song.mp3`,
  tab_file_name: "tab.gp",
  audio_file_names: ["song.mp3"],
  sync_map: null,
  created_at: "2026-01-01T00:00:00Z",
});

/** A write that only happens where every filter matches, as in the database. */
function update(values: object) {
  const filters: [string, unknown][] = [];
  const query = {
    eq(column: string, value: unknown) {
      filters.push([column, value]);
      return query;
    },
    then(done: (result: { error: null }) => void) {
      const row = Object.values(rows).find((r) => filters.every(([c, v]) => r[c] === v));
      if (row) Object.assign(row, JSON.parse(JSON.stringify(values)));
      done({ error: null });
    },
  };
  return query;
}

vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => true,
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
      }),
    },
    from: () => ({
      select: () => ({
        eq: (_column: string, id: string) => ({
          single: async () => ({ data: structuredClone(rows[id]) ?? null, error: null }),
        }),
      }),
      update,
    }),
  }),
}));
vi.mock("./audioStore", () => ({
  getBackingAudio: async () => new Blob(["audio"]),
  putBackingAudio: async () => undefined,
}));
vi.mock("./trackSynth", () => ({ readScoreTempo: async () => 120 }));

// --- GitHub --------------------------------------------------------------------

interface Run {
  songId: string;
  /** The tab it fetched. */
  tab: string;
  /** The corrections it was given. */
  places: number;
  stopped: boolean;
}
let runs: Run[];

/** As scripts/align-song.mjs ends: with a map for the tab it fetched, or a refusal. */
function finish(run: Run, outcome: { map: string } | { refusal: string }) {
  const row = rows[run.songId];
  if (run.stopped) return;
  if ("refusal" in outcome) {
    row.sync_map = {
      ...(row.sync_map ?? { points: [] }),
      lastRun: { state: "failed", message: outcome.refusal, reason: "mismatch", at: Date.now() },
    } as Row["sync_map"];
  } else if (row.tab_path === run.tab) {
    row.sync_map = { ...mapOf(outcome.map), anchors: row.sync_map?.anchors };
  }
}

const mapOf = (name: string, more: Partial<StoredSyncMap> = {}): StoredSyncMap => ({
  points: [
    { scoreTime: 0, audioTime: 1 },
    { scoreTime: 180, audioTime: 181 },
  ],
  method: `dtw:${name}`,
  status: "ok",
  createdAt: Date.now(),
  alignerVersion: ALIGNER_VERSION,
  ...more,
});

// --- a browser -----------------------------------------------------------------

const song: ImportedSong = {
  id: "song",
  title: "Song",
  artist: "Artist",
  durationSec: 200,
  bpm: 120,
  difficulty: "advanced",
  hasAudio: true,
  hasTab: true,
  createdAt: 1,
  tabData: btoa("tab"),
  tabFileName: "tab.gp",
  audioFileNames: ["song.mp3"],
  tabStoragePath: "u/song/tab.gp",
  persisted: true,
};

/** Loads the page, on a device with its own storage. The page before it is gone. */
async function load(storage: Map<string, string>) {
  // This sets the clock back as well.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  vi.resetModules();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    dispatchEvent: () => true,
  });
  const store = await import("@/features/library/data/songStore");
  const queue = await import("./alignmentQueue");
  const { replaceSongTab } = await import("@/features/library/data/replaceTab");
  return {
    store,
    replaceSongTab,
    /** Opens a song in the player: its tab comes from the account, then its map. */
    open(id = "song") {
      store.addImportedSong({ ...song, id, tabStoragePath: rows[id].tab_path });
      return queue.recoverAlignment(id, () => new Uint8Array([1]));
    },
    sync: (id = "song") => store.getAudioSync(id),
    /** Whether the player waits behind its overlay. */
    held: (id = "song") =>
      ["pending", "queued"].includes(store.getAudioSync(id)?.dtwStatus ?? ""),
  };
}

/** Lets time go by, and what doesn't run on the clock (reading a response) keep up. */
const breathe = setImmediate;
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 10_000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 10_000));
    await new Promise((done) => breathe(done));
  }
}
let device: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 25) });
  device = new Map();
  rows = { song: rowOf("song") };
  runs = [];
  vi.stubGlobal("fetch", async (_url: string, init?: { method?: string; body: string }) => {
    if (init?.method !== "POST") return Response.json({ mode: "dispatch" });
    const { songId } = JSON.parse(init.body);
    // A newer run for the same song stops the older one.
    for (const run of runs) if (run.songId === songId) run.stopped = true;
    const { tab_path: tab, sync_map } = rows[songId];
    runs.push({ songId, tab, places: sync_map?.anchors?.length ?? 0, stopped: false });
    return Response.json({ dispatchedAt: Date.now() }, { status: 202 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a song that gets another tab", () => {
  const newTab = { file: new File(["new"], "new.gp"), track: 0 };

  // It waited for the old tab's run, up to 20 minutes, and took that run's map for its own.
  it("is lined up at once, whatever becomes of the old tab's run", async () => {
    rows.song.sync_map = mapOf("old tab", { alignerVersion: 3 });
    const page = await load(device);
    void page.open();
    await pass(3 * MIN);
    expect(runs).toHaveLength(1);

    await page.replaceSongTab("song", newTab);
    await pass(1000);
    expect(runs).toHaveLength(2);
    expect(runs[1].tab).toBe(rows.song.tab_path);
    // This one had just finished when GitHub was told to stop it.
    finish({ ...runs[0], stopped: false }, { map: "old tab" });
    await pass(MIN);
    expect(page.held()).toBe(true);

    finish(runs[1], { map: "new tab" });
    await pass(MIN);
    expect(page.held()).toBe(false);
    expect(page.sync()?.syncMap?.method).toBe("dtw:new tab");
  });

  it("has nothing left of the old tab's sync on another device", async () => {
    // The phone has the old tab's map, and a correction in it.
    const phone = await load(device);
    rows.song.sync_map = mapOf("old tab", { anchors: [{ scoreTime: 50, audioTime: 52 }] });
    await phone.open();
    expect(phone.sync()?.syncMap?.method).toBe("dtw:old tab");

    const laptop = await load(new Map());
    await laptop.replaceSongTab("song", newTab);
    await pass(1000);
    finish(runs[0] ?? { songId: "song" }, { refusal: "They don't match." });

    const later = await load(device);
    void later.open();
    await pass(1000);
    expect(later.sync()?.syncMap).toBeUndefined();
  });

  // The phone still shows the old tab when a map for the new one is in the account.
  it("keeps the two apart on a page that was open all along", async () => {
    rows.song.sync_map = mapOf("old tab");
    const phone = await load(device);
    await phone.open();

    rows.song.tab_path = "u/song/abc/new.gp";
    rows.song.sync_map = mapOf("new tab", { createdAt: Date.now() + MIN });
    const queue = await import("./alignmentQueue");
    await queue.recoverAlignment("song", () => new Uint8Array([1]));
    expect(phone.sync()?.syncMap?.method).toBe("dtw:old tab");

    phone.store.upsertSyncAnchor("song", { scoreTime: 50, audioTime: 52 });
    await pass(1000);
    expect(rows.song.sync_map).toMatchObject({ method: "dtw:new tab" });
    expect(rows.song.sync_map?.anchors).toBeUndefined();
  });

  it("doesn't cost a song its map when the tab is still the first one", async () => {
    // From before settings said which tab they are about.
    device.set(
      "learn-bass.audio-sync",
      JSON.stringify({ song: { offsetMs: 0, dtwStatus: "ready", syncMap: mapOf("mine") } }),
    );
    const page = await load(device);
    await page.open();
    expect(page.sync()?.syncMap?.method).toBe("dtw:mine");
    await (await load(device)).open();
    expect(page.sync()?.syncMap?.method).toBe("dtw:mine");
    expect(runs).toHaveLength(0);
  });
});

describe("a song the aligner refused", () => {
  const place = { scoreTime: 2, audioTime: 12 };

  /** Opens it, waits five minutes and closes it again. */
  async function visit(refusal = "They don't match.") {
    const page = await load(device);
    const before = runs.length;
    void page.open();
    await pass(1000);
    const held = page.held();
    await pass(3 * MIN);
    if (runs.length > before) finish(runs[runs.length - 1], { refusal });
    await pass(2 * MIN);
    return { held, asked: runs.length - before, page };
  }

  // One place says where the song starts, which is no map. Each visit asked again, and
  // the player waited for the answer.
  it("isn't asked about again because one place was lined up by hand", async () => {
    expect(await visit()).toMatchObject({ held: true, asked: 1 });
    expect(await visit()).toMatchObject({ held: false, asked: 0 });

    (await load(device)).store.upsertSyncAnchor("song", place);
    await pass(1000);
    for (let i = 0; i < 3; i++) {
      const { held, asked, page } = await visit();
      expect({ held, asked }).toEqual({ held: false, asked: 0 });
      expect(page.sync()?.syncMap?.anchors).toHaveLength(1);
      expect(page.sync()?.dtwMessage).toBe("They don't match.");
    }
  });

  // It was playable at the written tempo before, so it still is.
  it("can be played while a newer aligner looks at it", async () => {
    device.set(
      "learn-bass.audio-sync",
      JSON.stringify({ song: { offsetMs: 0, dtwStatus: "failed", dtwMessage: "Different.", realignedFor: 3 } }),
    );
    const page = await load(device);
    void page.open();
    await pass(MIN);
    expect(runs).toHaveLength(1);
    expect(page.held()).toBe(false);
    finish(runs[0], { map: "found" });
    await pass(MIN);
    expect(page.sync()).toMatchObject({ dtwStatus: "ready", syncMap: { method: "dtw:found" } });
  });

  // They stayed on the device then, and the run reads them from the account.
  it("keeps the places lined up by hand in the last release", async () => {
    const places = [place, { scoreTime: 90, audioTime: 101 }, { scoreTime: 140, audioTime: 150.4 }];
    const byHand = { points: [], method: "anchor-only", status: "ok", createdAt: 1, anchors: places };
    device.set(
      "learn-bass.audio-sync",
      JSON.stringify({ song: { offsetMs: 0, dtwStatus: "failed", dtwMessage: "Different.", syncMap: byHand } }),
    );
    const page = await load(device);
    void page.open();
    await pass(MIN);
    expect(runs).toMatchObject([{ places: 3 }]);
    finish(runs[0], { map: "found" });
    await pass(MIN);
    expect(page.sync()?.syncMap).toMatchObject({ method: "dtw:found", anchors: places });
  });
});

// The app and the run each write the whole map, and neither sees the other do it.
describe("a place lined up by hand while the run is out", () => {
  const place = { scoreTime: 50, audioTime: 52 };

  async function runningSong() {
    rows.song.sync_map = mapOf("old", { alignerVersion: 3 });
    const page = await load(device);
    void page.open();
    await pass(3 * MIN);
    expect(runs).toHaveLength(1);
    return page;
  }

  // The app looks every ten seconds. A place set in between put the old map back in the
  // account, and the app waited 20 minutes for the one it had just replaced.
  it("goes with the new map when that is already there", async () => {
    const page = await runningSong();
    finish(runs[0], { map: "new" });
    page.store.upsertSyncAnchor("song", place);
    page.store.upsertSyncAnchor("song", { scoreTime: 90, audioTime: 93 });
    await pass(1000);
    for (const map of [page.sync()?.syncMap, rows.song.sync_map]) {
      expect(map).toMatchObject({ method: "dtw:new", anchors: [place, { scoreTime: 90 }] });
    }
    await pass(MIN);
    expect(page.sync()).toMatchObject({ dtwStatus: "ready", syncMap: { method: "dtw:new" } });
    expect(page.sync()?.dtwQueuedAt).toBeUndefined();
  });

  it("is kept when the run saved its map without it", async () => {
    const page = await runningSong();
    page.store.upsertSyncAnchor("song", place);
    await pass(1000);
    expect(rows.song.sync_map).toMatchObject({ method: "dtw:old", anchors: [place] });
    // It had read the places just before this one arrived.
    rows.song.sync_map = mapOf("new");
    await pass(MIN);
    for (const map of [page.sync()?.syncMap, rows.song.sync_map]) {
      expect(map).toMatchObject({ method: "dtw:new", anchors: [place] });
    }
  });

  it("doesn't bring back one that was removed on another device", async () => {
    rows.song.sync_map = mapOf("old", { alignerVersion: 3, anchors: [place] });
    const page = await load(device);
    void page.open();
    await pass(MIN);
    expect(page.sync()?.syncMap?.anchors).toHaveLength(1);
    rows.song.sync_map = mapOf("new");
    await pass(MIN);
    expect(page.sync()?.syncMap).toMatchObject({ method: "dtw:new" });
    expect(page.sync()?.syncMap?.anchors).toBeUndefined();
  });
});

describe("a run that GitHub never reports back on", () => {
  // Every visit held the player for 20 minutes, with nothing to press.
  it("holds the player for ten minutes, and only the first time", async () => {
    const page = await load(device);
    void page.open();
    await pass(9 * MIN);
    expect(page.held()).toBe(true);
    await pass(2 * MIN);
    expect(page.held()).toBe(false);
    // Late, but still welcome.
    expect(page.sync()?.dtwQueuedAt).toBeDefined();
    await pass(10 * MIN);
    expect(page.sync()).toMatchObject({ dtwStatus: "failed", dtwReason: "interrupted" });

    const again = await load(device);
    void again.open();
    await pass(MIN);
    expect(runs).toHaveLength(2);
    expect(again.held()).toBe(false);
    finish(runs[1], { map: "found" });
    await pass(MIN);
    expect(again.sync()?.syncMap?.method).toBe("dtw:found");
  });

  it("counts from when it was asked for, not from the last reload", async () => {
    void (await load(device)).open();
    for (let i = 0; i < 3; i++) {
      await pass(4 * MIN);
      void (await load(device)).open();
    }
    const page = await load(device);
    void page.open();
    await pass(1000);
    expect(runs).toHaveLength(1);
    expect(page.held()).toBe(false);
  });

  // Nobody was looking when it should have answered.
  it("is asked again the next day", async () => {
    void (await load(device)).open();
    await pass(MIN);
    await load(device);
    vi.setSystemTime(Date.now() + 24 * 60 * MIN);
    const page = await load(device);
    void page.open();
    await pass(MIN);
    expect(runs).toHaveLength(2);
    expect(page.held()).toBe(false);
  });

  it("says why as soon as the page is opened again, when it was refused meanwhile", async () => {
    void (await load(device)).open();
    await pass(MIN);
    const page = await load(device);
    finish(runs[0], { refusal: "They don't match." });
    void page.open();
    await pass(1000);
    expect(page.sync()).toMatchObject({ dtwStatus: "failed", dtwMessage: "They don't match." });
  });

  it("doesn't keep another song waiting", async () => {
    rows.other = rowOf("other");
    const page = await load(device);
    void page.open();
    await pass(MIN);
    void page.open("other");
    await pass(1000);
    expect(runs.map((r) => r.songId)).toEqual(["song", "other"]);
  });
});

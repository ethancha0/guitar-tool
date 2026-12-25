/**
 * One song, open on two devices at once. The stores and the queue are the real ones. The
 * account is a stand-in. `alignmentRuns.test.ts` has the runs of one device.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredSyncMap } from "@/features/library/data/songStore";
import { ALIGNER_VERSION } from "@/features/player/data/alignerVersion";

const MIN = 60_000;
type Row = { id: string; tab_path: string; sync_map: (Partial<StoredSyncMap> & { lastRun?: object }) | null } & Record<string, unknown>;
let row: Row;
let dispatched: number;
/** The account can't be reached. */
let offline = false;
let signedOut = false;

vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => true,
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: signedOut ? null : { id: "u" } }, error: null }) },
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
    from: () => ({
      select: () => ({ eq: () => ({ single: async () =>
        offline ? { data: null, error: { message: "Failed to fetch" } } : { data: structuredClone(row), error: null } }) }),
      update: (values: object) => {
        const where: [string, unknown][] = [];
        const q = {
          eq(c: string, v: unknown) { where.push([c, v]); return q; },
          then(done: (r: { error: null }) => void) {
            if (where.every(([c, v]) => row[c] === v)) Object.assign(row, JSON.parse(JSON.stringify(values)));
            done({ error: null });
          },
        };
        return q;
      },
    }),
  }),
}));
vi.mock("@/features/player/data/audioStore", () => ({
  getBackingAudio: async () => new Blob(["audio"]),
  putBackingAudio: async () => undefined,
}));

const map = (name: string, more: Partial<StoredSyncMap> = {}): StoredSyncMap => ({
  points: [{ scoreTime: 0, audioTime: 1 }, { scoreTime: 180, audioTime: 181 }],
  method: `dtw:${name}`, status: "ok", createdAt: Date.now(), alignerVersion: ALIGNER_VERSION, ...more,
});

/** A device with its own storage and its own page, which can stay open next to another. */
async function device(storage = new Map<string, string>()) {
  vi.resetModules();
  const window = {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
    dispatchEvent: () => true,
  };
  vi.stubGlobal("window", window);
  const store = await import("@/features/library/data/songStore");
  const queue = await import("@/features/player/data/alignmentQueue");
  const on = () => vi.stubGlobal("window", window);
  return {
    storage,
    async open() {
      on();
      store.addImportedSong({
        id: "song", title: "Song", artist: "A", durationSec: 200, bpm: 120, difficulty: "advanced", hasAudio: true,
        hasTab: true, createdAt: 1, tabData: btoa("tab"), tabFileName: "tab.gp", audioFileNames: ["song.mp3"],
        tabStoragePath: row.tab_path, persisted: true,
      });
      void queue.recoverAlignment("song", () => new Uint8Array([1]));
      await pass(1000);
    },
    async place(scoreTime: number) {
      on();
      store.upsertSyncAnchor("song", { scoreTime, audioTime: scoreTime + 2 });
      await pass(1000);
    },
    async remove(scoreTime: number) {
      on();
      store.removeSyncAnchor("song", scoreTime);
      await pass(1000);
    },
    async discard() {
      on();
      store.patchAudioSync("song", { offsetMs: 0, syncMap: undefined });
      await pass(1000);
    },
    async runAgain() {
      on();
      void queue.queueAlignment({ songId: "song", gpBytes: new Uint8Array([1]), audioBlob: new Blob(["a"]), force: true });
      await pass(1000);
    },
    sync: () => (on(), store.getAudioSync("song")),
  };
}
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 10_000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 10_000));
    await new Promise((done) => realImmediate(done));
  }
}
const realImmediate = setImmediate;
const placesOf = (m: { anchors?: { scoreTime: number }[] } | null | undefined) => (m?.anchors ?? []).map((a) => a.scoreTime);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 25) });
  row = { id: "song", title: "Song", artist: "A", duration_sec: 200, bpm: 120, difficulty: "advanced", tab_path: "u/song/tab.gp",
    audio_path: "u/song/song.mp3", tab_file_name: "tab.gp", audio_file_names: ["song.mp3"], sync_map: map("first"), created_at: "2026-01-01T00:00:00Z" };
  dispatched = 0;
  offline = signedOut = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (_u: string, init?: { method?: string }) => {
    if (init?.method !== "POST") return Response.json({ mode: "dispatch" });
    dispatched++;
    return Response.json({ dispatchedAt: Date.now() }, { status: 202 });
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("one device keeps every place it sets", async () => {
  const phone = await device();
  await phone.open();
  await phone.place(50);
  await phone.place(90);
  expect(placesOf(row.sync_map)).toEqual([50, 90]);
});

it("keeps a place set on the laptop when the phone, open all along, sets another", async () => {
  const phone = await device();
  await phone.open();
  const laptop = await device();
  await laptop.open();
  await laptop.place(50);
  expect(placesOf(row.sync_map)).toEqual([50]);
  await phone.place(90);
  expect(placesOf(row.sync_map)).toEqual([50, 90]);
});

it("and the laptop still has its own place after the song is opened there again", async () => {
  const phone = await device();
  await phone.open();
  const laptop = await device();
  await laptop.open();
  await laptop.place(50);
  await phone.place(90);
  const again = await device(laptop.storage);
  await again.open();
  expect(placesOf(again.sync()?.syncMap)).toContain(50);
});

it("keeps a map that was solved again on the laptop when the phone sets a place", async () => {
  const phone = await device();
  await phone.open();
  const laptop = await device();
  await laptop.open();
  await laptop.runAgain();
  await pass(MIN);
  row.sync_map = map("second");
  await pass(MIN);
  expect(laptop.sync()?.syncMap?.method).toBe("dtw:second");
  await phone.place(90);
  expect(row.sync_map?.method).toBe("dtw:second");
});

it("doesn't ask again, or hold the player, on a second device for a song this version refused", async () => {
  row.sync_map = { points: [], lastRun: { state: "failed", message: "They don't match.", reason: "mismatch", alignerVersion: ALIGNER_VERSION, at: Date.now() - 60 * MIN } } as unknown as Row["sync_map"];
  const phone = await device();
  await phone.open();
  expect({ dispatched, status: phone.sync()?.dtwStatus }).toEqual({ dispatched: 0, status: "failed" });
});

it("keeps the reason of a refused run when a place is set before the app has looked", async () => {
  const phone = await device();
  await phone.open();
  await phone.runAgain();
  await pass(MIN);
  row.sync_map = { ...row.sync_map, lastRun: { state: "failed", message: "They don't match.", reason: "mismatch", at: Date.now() } };
  await phone.place(90);
  await pass(MIN);
  expect(phone.sync()).toMatchObject({ dtwMessage: "They don't match." });
});

it("doesn't bring back a place that the other device removed or moved", async () => {
  const phone = await device();
  await phone.open();
  await phone.place(50);
  await phone.place(70);
  const laptop = await device();
  await laptop.open();
  await laptop.remove(50);
  row.sync_map!.anchors![0].audioTime = 99;
  await phone.place(90);
  expect(row.sync_map?.anchors?.map((a) => [a.scoreTime, a.audioTime])).toEqual([[70, 99], [90, 92]]);
});

it("removes a place on one device and keeps what the other set meanwhile", async () => {
  const phone = await device();
  await phone.open();
  await phone.place(50);
  const laptop = await device();
  await laptop.open();
  await laptop.place(90);
  await phone.remove(50);
  expect(placesOf(row.sync_map)).toEqual([90]);
});

it("saves a place set without a connection when the song is opened again", async () => {
  const phone = await device();
  await phone.open();
  const laptop = await device();
  await laptop.open();
  offline = true;
  await phone.place(90);
  offline = false;
  await laptop.place(50);
  const again = await device(phone.storage);
  await again.open();
  expect(placesOf(row.sync_map)).toEqual([50, 90]);
  expect(placesOf(again.sync()?.syncMap)).toEqual([50, 90]);
});

it("keeps places set while signed out", async () => {
  const phone = await device();
  await phone.open();
  signedOut = true;
  await phone.place(50);
  await phone.place(90);
  signedOut = false;
  const again = await device(phone.storage);
  await again.open();
  expect(placesOf(row.sync_map)).toEqual([50, 90]);
});

it("saves places set in quick succession in order", async () => {
  const phone = await device();
  await phone.open();
  void phone.place(50);
  void phone.place(60);
  await phone.place(70);
  expect(placesOf(row.sync_map)).toEqual([50, 60, 70]);
});

it("saves places set in the last release, which didn't note what the account has", async () => {
  row.sync_map = map("first", { anchors: [{ scoreTime: 50, audioTime: 52 }] });
  const phone = await device();
  await phone.open();
  const stored = JSON.parse(phone.storage.get("learn-bass.audio-sync")!);
  delete stored.song.accountPlaces;
  phone.storage.set("learn-bass.audio-sync", JSON.stringify(stored));
  const laptop = await device();
  await laptop.open();
  await laptop.remove(50);
  await phone.place(90);
  expect(placesOf(row.sync_map)).toEqual([90]);
});

it("discards a map for good, and leaves a later one from another device alone", async () => {
  const phone = await device();
  await phone.open();
  await phone.place(50);
  await phone.discard();
  expect(row.sync_map).toBeNull();
  row.sync_map = map("later", { anchors: [{ scoreTime: 70, audioTime: 72 }] });
  const again = await device(phone.storage);
  await again.open();
  expect(row.sync_map).toMatchObject({ method: "dtw:later", anchors: [{ scoreTime: 70 }] });
  expect(again.sync()?.syncMap?.method).toBe("dtw:later");
});

it("says that a song with an older map was refused, without asking again", async () => {
  row.sync_map = {
    ...map("old", { alignerVersion: 3, createdAt: Date.now() - 100 * MIN }),
    lastRun: { state: "failed", message: "They don't match.", reason: "mismatch", alignerVersion: ALIGNER_VERSION, at: Date.now() - 60 * MIN },
  };
  const phone = await device();
  await phone.open();
  expect(dispatched).toBe(0);
  expect(phone.sync()).toMatchObject({ dtwStatus: "ready", dtwReason: "mismatch", syncMap: { method: "dtw:old" } });
});

it("asks again when it was an older aligner that refused, or the run was cut off", async () => {
  for (const run of [{ reason: "mismatch", alignerVersion: ALIGNER_VERSION - 1 }, { reason: "mismatch" }, { reason: "interrupted" }]) {
    dispatched = 0;
    row.sync_map = { points: [], lastRun: { state: "failed", message: "No.", at: Date.now() - 60 * MIN, ...run } } as unknown as Row["sync_map"];
    await (await device()).open();
    expect(dispatched).toBe(1);
  }
});

/**
 * Orders of events that `alignmentRuns.test.ts` doesn't have: two devices with the song open
 * at once. The stores and the queue are the real ones. The account is a stand-in.
 * Each test says what the handoff claims, so a test that fails is a fault.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredSyncMap } from "@/features/library/data/songStore";
import { ALIGNER_VERSION } from "@/features/player/data/alignerVersion";

const MIN = 60_000;
type Row = { id: string; tab_path: string; sync_map: (Partial<StoredSyncMap> & { lastRun?: object }) | null } & Record<string, unknown>;
let row: Row;
let dispatched: number;

vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => true,
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: structuredClone(row), error: null }) }) }),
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
  vi.stubGlobal("fetch", async (_u: string, init?: { method?: string }) => {
    if (init?.method !== "POST") return Response.json({ mode: "dispatch" });
    dispatched++;
    return Response.json({ dispatchedAt: Date.now() }, { status: 202 });
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("control: one device keeps every place it sets", async () => {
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
  row.sync_map = { points: [], lastRun: { state: "failed", message: "They don't match.", reason: "mismatch", at: Date.now() - 60 * MIN } } as unknown as Row["sync_map"];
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

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ on: false, deleted: [] as string[] }));
vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => account.on,
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({
      delete: () => ({
        in: async (_column: string, ids: string[]) => {
          account.deleted.push(...ids);
          return { error: null };
        },
      }),
    }),
  }),
}));

const { deleteSongPlan } = await import("./songPlanStore");

const KEY = "learn-bass.coach-song-plans";
let kept: Map<string, string>;

beforeEach(() => {
  kept = new Map([[KEY, JSON.stringify({ song: {}, "song:easy": {}, "song:solo": {}, other: {}, "other:easy": {} })]]);
  account.on = false;
  account.deleted = [];
  vi.stubGlobal("window", {
    localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("deletes the plans of a song's versions along with its own", async () => {
  await deleteSongPlan("song");
  expect(Object.keys(JSON.parse(kept.get(KEY)!))).toEqual(["other", "other:easy"]);
  expect(account.deleted).toEqual([]);

  account.on = true;
  await deleteSongPlan("song");
  expect(account.deleted).toEqual(["song", "song:easy", "song:medium", "song:hard", "song:solo"]);
});

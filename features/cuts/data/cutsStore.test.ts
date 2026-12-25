import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addSection, putCut, type CutsDoc } from "./cutsDoc";
import { newCut, newEntry } from "./cutTypes";
import { testSection } from "./testing";

type Row = Record<string, unknown>;
/** An account that answers as slowly as it is told to. */
const account = {
  tables: { song_sections: [] as Row[], song_cuts: [] as Row[] } as Record<string, Row[]>,
  online: true,
  user: "u" as string | null,
  delay: () => 0,
};
const answer = <T>(make: () => T) =>
  new Promise<T>((res) => setTimeout(() => res(make()), account.delay()));

function query(table: string) {
  let op = "select";
  let rows: Row[] = [];
  const where: Array<(r: Row) => boolean> = [];
  const q = {
    select: () => q,
    order: () => q,
    delete: () => ((op = "delete"), q),
    upsert: (r: Row[]) => ((op = "upsert"), (rows = r), q),
    eq: (k: string, v: unknown) => (where.push((r) => r[k] === v), q),
    in: (k: string, v: unknown[]) => (where.push((r) => v.includes(r[k])), q),
    then: (ok: (x: unknown) => unknown, bad: (x: unknown) => unknown) =>
      answer(() => {
        if (!account.online) return { data: null, error: { message: "Failed to fetch" } };
        const all = account.tables[table];
        const hit = (r: Row) => r.user_id === account.user && where.every((f) => f(r));
        if (op === "select") return { data: structuredClone(all.filter(hit)), error: null };
        if (op === "delete") account.tables[table] = all.filter((r) => !hit(r));
        for (const r of rows) {
          const i = all.findIndex((x) => x.id === r.id && x.user_id === r.user_id);
          if (i < 0) all.push(structuredClone(r));
          else all[i] = structuredClone(r);
        }
        return { error: null };
      }).then(ok, bad),
  };
  return q;
}

vi.mock("@/lib/supabase/client", () => ({
  isSupabaseConfigured: () => true,
  createClient: () => ({
    auth: {
      getUser: () =>
        answer(() =>
          !account.online
            ? { data: { user: null }, error: { name: "AuthRetryableFetchError" } }
            : account.user
              ? { data: { user: { id: account.user } }, error: null }
              : { data: { user: null }, error: { name: "AuthSessionMissingError" } },
        ),
    },
    from: query,
  }),
}));

const KEY = "learn-bass.song-cuts";
/** One browser's storage. */
function browser() {
  const kept = new Map<string, string>();
  return {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    },
  };
}
const here = (): CutsDoc | undefined =>
  JSON.parse((window as unknown as ReturnType<typeof browser>).localStorage.getItem(KEY) ?? "{}").s;
/** An edit, as the page writes it before it is sent. Leaves what else is kept with the song. */
function edit(change: (d: CutsDoc) => CutsDoc, updatedAt = Date.now()) {
  const doc = change(here() ?? { sections: [], cuts: [], updatedAt: 0 });
  window.localStorage.setItem(KEY, JSON.stringify({ s: { ...doc, updatedAt } }));
}
const ids = (d: { sections: Array<{ id: string }>; cuts: Array<{ id: string }> } | undefined) =>
  [...(d?.sections ?? []), ...(d?.cuts ?? [])].map((x) => x.id).sort();
const inAccount = () => [...account.tables.song_sections, ...account.tables.song_cuts].map((r) => r.id).sort();
const mine = { ...newCut("s", "Mine"), id: "cut1", entries: [newEntry("verse")] };
const verse = testSection("verse", 0, 4);
const chorus = testSection("chorus", 4, 8);

const { syncSongCuts, moveCutBars, moveSongCuts } = await import("./cutsStore");

beforeEach(() => {
  Object.assign(account, { tables: { song_sections: [], song_cuts: [] }, online: true, user: "u", delay: () => 0 });
  vi.stubGlobal("window", browser());
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function seed() {
  edit((d) => putCut(addSection(d, verse), mine));
  expect((await syncSongCuts("s")).saved).toBe("account");
  expect(inAccount()).toEqual(["cut1", "verse"]);
}

describe("syncSongCuts", () => {
  it("never lets sections filled in from the tab replace the account's", async () => {
    await seed();
    vi.stubGlobal("window", browser());
    account.online = false;
    expect(await syncSongCuts("s")).toMatchObject({ saved: "failed", doc: null });
    edit((d) => addSection(d, testSection("marker", 0, 8)), 1);
    account.online = true;
    expect(ids((await syncSongCuts("s")).doc!)).toEqual(["cut1", "verse"]);
    expect(inAccount()).toEqual(["cut1", "verse"]);
  });

  it("adds work done offline to the account's", async () => {
    await seed();
    vi.stubGlobal("window", browser());
    edit((d) => addSection(d, chorus));
    await syncSongCuts("s");
    expect(inAccount()).toEqual(["chorus", "cut1", "verse"]);
    expect(ids(here())).toEqual(["chorus", "cut1", "verse"]);
  });

  it("doesn't send sections nobody touched", async () => {
    edit((d) => addSection(d, verse), 1);
    expect((await syncSongCuts("s")).saved).toBe("device");
    expect(inAccount()).toEqual([]);
  });

  it("keeps both devices' work, and passes a deletion on", async () => {
    await seed();
    const one = window;
    vi.stubGlobal("window", browser());
    await syncSongCuts("s");
    const two = window;
    edit((d) => ({ ...d, cuts: [...d.cuts, { ...mine, id: "cut2" }] }));
    await syncSongCuts("s");
    vi.stubGlobal("window", one);
    edit((d) => addSection({ ...d, cuts: [] }, chorus));
    await syncSongCuts("s");
    expect(inAccount()).toEqual(["chorus", "cut2", "verse"]);
    vi.stubGlobal("window", two);
    expect(ids((await syncSongCuts("s")).doc!)).toEqual(["chorus", "cut2", "verse"]);
    // Everything deleted stays deleted.
    edit((d) => ({ ...d, sections: [], cuts: [] }));
    await syncSongCuts("s");
    vi.stubGlobal("window", one);
    const { doc } = await syncSongCuts("s");
    expect(ids(doc!)).toEqual([]);
    expect(inAccount()).toEqual([]);
  });

  it("loses nothing when saves overlap, however slow the account is", async () => {
    vi.useFakeTimers();
    let n = 7;
    const random = () => ((n = (n * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let run = 0; run < 60; run++) {
      account.tables = { song_sections: [], song_cuts: [] };
      vi.stubGlobal("window", browser());
      account.delay = () => 300 + random() * 700;
      edit((d) => putCut(addSection(d, verse), mine));
      const first = syncSongCuts("s");
      await vi.advanceTimersByTimeAsync(random() * 3000);
      edit((d) => addSection(d, chorus));
      const second = syncSongCuts("s");
      await vi.advanceTimersByTimeAsync(20_000);
      await Promise.all([first, second]);
      expect(inAccount()).toEqual(["chorus", "cut1", "verse"]);
      expect(ids(here())).toEqual(["chorus", "cut1", "verse"]);
    }
  });

  it("doesn't take another account's emptiness for a deletion", async () => {
    await seed();
    account.user = "someone else";
    expect(ids((await syncSongCuts("s")).doc!)).toEqual(["cut1", "verse"]);
  });

  it("stays on the device when signed out", async () => {
    account.user = null;
    edit((d) => addSection(d, verse));
    expect(await syncSongCuts("s")).toMatchObject({ saved: "device", account: false });
    expect(ids(here())).toEqual(["verse"]);
  });
});

describe("a song that changes", () => {
  it("moves sections with a new tab, the account's too", async () => {
    await seed();
    vi.stubGlobal("window", browser());
    await moveCutBars("s", (d) => ({ ...d, sections: d.sections.map((s) => ({ ...s, startBar: 8, endBar: 12 })) }));
    expect(account.tables.song_sections[0]).toMatchObject({ start_bar: 8, end_bar: 12 });
    expect(here()!.sections[0]).toMatchObject({ startBar: 8, endBar: 12 });
  });

  it("goes along to a new id", async () => {
    edit((d) => putCut(addSection(d, verse), mine));
    moveSongCuts("s", "t");
    await syncSongCuts("t");
    expect(account.tables.song_sections.map((r) => r.song_id)).toEqual(["t"]);
  });
});

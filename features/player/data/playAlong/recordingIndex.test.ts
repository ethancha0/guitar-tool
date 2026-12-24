import { describe, expect, it, vi } from "vitest";
import { formatBytes, groupBySong, metaOf, reconcile } from "./recordingIndex";
import { fromRow, toStored, type StoredRecording } from "./recordingStore";
import { makeRecording, type Recording } from "./recordings";

const rec = (number: number, more: Partial<Recording> = {}): Recording => ({
  ...makeRecording(
    -number,
    number,
    1,
    {
      sampleRate: 100,
      samples: new Float32Array(300),
      startCtx: 10,
      endCtx: 12,
      markers: [{ ctxTime: 10.5, mediaTime: 4, rate: 0.7, running: true }],
      latencySec: 0.1,
    },
    [],
    null,
  ),
  ...more,
});
const db = (rows: StoredRecording[]) => {
  const map = new Map(rows.map((r) => [r.key, r]));
  return { keys: [...map.keys()], get: vi.fn(async (k: string) => map.get(k)) };
};

describe("recording index", () => {
  it("describes a take without its sound", () => {
    const video = { blob: new Blob(["1234"]), mimeType: "video/mp4", startSec: 0 };
    const m = metaOf(toStored("song", 2, rec(3, { name: "Best", pinned: true, video, recordedAt: 5 }), 99));
    expect(m).toMatchObject({ songId: "song", track: 2, number: 3, name: "Best", pinned: true, recordedAt: 5, sec: 3, rate: 0.7, video: true, bytes: 1204 });
    expect(m).not.toHaveProperty("samples");
  });

  it("keeps an old take's date when it is renamed later", () => {
    const old = toStored("song", 0, rec(1), 1000);
    const renamed = toStored("song", 0, { ...fromRow(old), id: -1, name: "New" }, 9000);
    expect(metaOf(renamed).recordedAt).toBe(1000);
  });

  it("reads only takes it doesn't know, and forgets ones that are gone", async () => {
    const a = toStored("a", 0, rec(1, { recordedAt: 10 }));
    const b = toStored("b", 0, rec(1, { recordedAt: 20 }));
    const { keys, get } = db([a, b]);
    const gone = { ...metaOf(a), key: "gone" };
    const { list, changed } = await reconcile({ [a.key]: metaOf(a), gone }, keys, get);
    expect(list.map((m) => m.songId)).toEqual(["b", "a"]);
    expect(get.mock.calls).toEqual([[b.key]]);
    expect(changed).toBe(true);
    const again = await reconcile(Object.fromEntries(list.map((m) => [m.key, m])), keys, get);
    expect(again.changed).toBe(false);
  });

  it("skips a broken take instead of failing", async () => {
    const bad = toStored("a", 0, rec(1));
    (bad.take as { samples: unknown }).samples = [];
    const { keys, get } = db([bad]);
    expect((await reconcile({}, keys, get)).list).toEqual([]);
  });

  it("groups by song, latest first", () => {
    const m = (songId: string, recordedAt: number) => metaOf(toStored(songId, 0, rec(1, { recordedAt })));
    expect(groupBySong([m("b", 3), m("a", 2), m("b", 1)]).map((g) => [g.songId, g.takes.length])).toEqual([["b", 2], ["a", 1]]);
  });

  it("says sizes plainly", () => {
    expect([400, 850_000, 12_400_000, 1_420_000_000].map(formatBytes)).toEqual(["1 KB", "850 KB", "12 MB", "1.4 GB"]);
  });
});

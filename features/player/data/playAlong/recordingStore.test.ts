import { describe, expect, it } from "vitest";
import {
  fromStored,
  RecordingStore,
  toStored,
  type RecordingBackend,
  type StoredRecording,
} from "./recordingStore";
import { makeRecording, type Recording } from "./recordings";
import type { TakeAudio } from "./takeRecorder";

const sound = (): TakeAudio => ({
  sampleRate: 100,
  samples: Float32Array.from({ length: 300 }, (_, i) => i / 1000),
  startCtx: 10,
  endCtx: 12,
  markers: [{ ctxTime: 10.5, mediaTime: 4, rate: 1, running: true }],
  latencySec: 0.1,
});
const rec = (number: number): Recording => makeRecording(-number, number, 1, sound(), [], null);

/** IndexedDB copies what it stores; so does this. */
function memory(): RecordingBackend & { rows: Map<string, StoredRecording> } {
  const rows = new Map<string, StoredRecording>();
  return {
    rows,
    list: async (songId) => [...rows.values()].filter((r) => r.songId === songId).map((r) => structuredClone(r)),
    put: async (row) => void rows.set(row.key, structuredClone(row)),
    remove: async (key) => void rows.delete(key),
  };
}

describe("toStored / fromStored", () => {
  it("round-trips a recording, samples and all, with a new id", () => {
    const row = toStored("song", 2, rec(3), 1000);
    expect(row.take).not.toHaveProperty("id");
    const { recordings, lastNumber } = fromStored([structuredClone(row)], 2);
    expect(lastNumber).toBe(3);
    expect(recordings).toHaveLength(1);
    const back = recordings[0];
    expect(back.id).toBe(-1);
    expect(back.number).toBe(3);
    expect(back.samples).toBeInstanceOf(Float32Array);
    expect(back.samples).toEqual(sound().samples);
    expect(back.markers).toEqual(sound().markers);
  });

  it("opens a take saved as 16-bit, as float", () => {
    const old = toStored("song", 0, rec(2), 1000);
    old.take.samples = new Int16Array([0, 32767, -32767, 3277]) as unknown as Float32Array;
    const [back] = fromStored([structuredClone(old)], 0).recordings;
    expect(back.samples).toBeInstanceOf(Float32Array);
    expect(Array.from(back.samples, (s) => Math.round(s * 1000) / 1000)).toEqual([0, 1, -1, 0.1]);
  });

  it("keeps the part's own, newest first, and skips broken rows", () => {
    const rows = [
      toStored("song", 0, rec(1)),
      toStored("song", 0, rec(4)),
      toStored("song", 1, rec(9)),
      { ...toStored("song", 0, rec(7)), take: { ...rec(7), samples: [] as unknown as Float32Array } },
    ];
    const { recordings, lastNumber } = fromStored(rows, 0);
    expect(recordings.map((r) => r.number)).toEqual([4, 1]);
    expect(recordings.map((r) => r.id)).toEqual([-1, -2]);
    expect(lastNumber).toBe(4);
  });

  it("has nothing for a part never recorded", () => {
    expect(fromStored([], 0)).toEqual({ recordings: [], lastNumber: 0 });
  });
});

describe("RecordingStore", () => {
  it("saves, loads, and removes per song and part", async () => {
    const db = memory();
    const store = new RecordingStore(db);
    await store.save("a", 0, rec(1));
    await store.save("a", 0, rec(2));
    await store.save("a", 1, rec(1));
    await store.save("b", 0, rec(1));
    expect((await store.load("a", 0)).recordings.map((r) => r.number)).toEqual([2, 1]);

    await store.remove("a", 0, 2);
    expect((await store.load("a", 0)).recordings.map((r) => r.number)).toEqual([1]);
    expect((await store.load("a", 1)).recordings).toHaveLength(1);
  });

  it("removes every part of a deleted song and nothing else", async () => {
    const db = memory();
    const store = new RecordingStore(db);
    await store.save("a", 0, rec(1));
    await store.save("a", 3, rec(1));
    await store.save("b", 0, rec(1));
    await store.removeSong("a");
    expect([...db.rows.values()].map((r) => r.songId)).toEqual(["b"]);
  });
});

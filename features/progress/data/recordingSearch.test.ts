import { describe, expect, it } from "vitest";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { findTake, isKind, matchesSearch, mergeTakes, sortTakes } from "./recordingSearch";

const take = (over: Partial<RecordingMeta> = {}): RecordingMeta => ({
  key: "k",
  songId: "a",
  track: 0,
  number: 5,
  pass: 1,
  pinned: false,
  recordedAt: new Date(2026, 11, 24, 20).getTime(),
  sec: 30,
  barRange: null,
  rate: 1,
  video: true,
  bytes: 10,
  ...over,
});
const has = (q: string, over: Partial<RecordingMeta> = {}, title = "Café Riff") => matchesSearch(take(over), title, q, "en-US");

describe("matchesSearch", () => {
  it("finds by song, name, file and date, in any order and without accents", () => {
    for (const q of ["", "cafe", "RIFF take", "take 5", "dec 24", "December 24", "24 december", "2026-12", "riff, dec"]) {
      expect(has(q), q).toBe(true);
    }
    expect(has("img", { folder: { dir: "x", file: "IMG_12.mov" } })).toBe(true);
  });
  it("needs every word", () => {
    expect(has("riff november")).toBe(false);
    expect(has("take 6")).toBe(false);
  });
});

describe("the list", () => {
  it("splits by kind", () => {
    expect(isKind(take({ video: false }), "sound")).toBe(true);
    expect(isKind(take(), "sound")).toBe(false);
    expect(isKind(take(), "pinned")).toBe(false);
  });
  it("sorts, newest first within a song", () => {
    const list = [
      take({ key: "1", songId: "b", recordedAt: 3, sec: 1, bytes: 9 }),
      take({ key: "2", songId: "a", recordedAt: 1, sec: 9, bytes: 1 }),
      take({ key: "3", songId: "a", recordedAt: 2, sec: 5, bytes: 5 }),
    ];
    const keys = (s: "new" | "song" | "long" | "big") => sortTakes(list, s, (id) => id).map((t) => t.key).join("");
    expect([keys("new"), keys("song"), keys("long"), keys("big")]).toEqual(["132", "321", "231", "132"]);
  });
  it("shows a take being moved once, and one not moved still", () => {
    const at = take().recordedAt;
    const got = mergeTakes(
      [take({ key: "b1" }), take({ key: "b2", recordedAt: at + 1 })],
      [take({ key: "f1" }), take({ key: "l", loose: true, recordedAt: at + 1 })],
    );
    expect(got.map((t) => t.key).sort()).toEqual(["b2", "f1", "l"]);
  });
  it("finds a take by a link made before it moved", () => {
    const list = [take({ key: "folder", number: 5 })];
    expect(findTake(list, "a\u00000\u00005")?.key).toBe("folder");
    expect(findTake(list, "a\u00000\u00006")).toBeNull();
    expect(findTake(list, null)).toBeNull();
  });
});

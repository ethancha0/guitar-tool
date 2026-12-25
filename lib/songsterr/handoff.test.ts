import { describe, expect, it } from "vitest";
import { readHandoff } from "./handoff";

const valid = {
  songId: 27,
  revisionId: 5184162,
  image: "v5-2-1-GEwclkOmjsFXZOxQ",
  title: "Song",
  artist: "Artist",
  link: "https://www.songsterr.com/a/wsa/artist-song-tab-s27t1",
  tracks: [
    { partId: 0, instrumentId: 30, name: "Guitar" },
    { partId: 1, instrumentId: 33, name: "Bass" },
  ],
};

function link(payload: unknown): string {
  return `#songsterr=${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
}

describe("readHandoff", () => {
  it("reads a song, and the part that was open", () => {
    const result = readHandoff(link(valid));

    expect(result?.song).toMatchObject({ songId: 27, image: valid.image, title: "Song" });
    expect(result?.ref).toEqual({ songId: 27, revisionId: 5184162, trackIndex: 1 });
  });

  it("finds nothing in an ordinary address", () => {
    expect(readHandoff("")).toBeNull();
    expect(readHandoff("#top")).toBeNull();
    expect(readHandoff("#songsterr=")).toBeNull();
  });

  it("accepts an image id with dots in it", () => {
    const image = "ta.tos2w0.n0000000000.HvxW7XgBjxAcnjgrDPto9e.v0-3-2-SeGeQFVt6DT1lgoQ";
    expect(readHandoff(link({ ...valid, image }))?.song.image).toBe(image);
  });

  it.each([
    ["no song id", { songId: undefined }],
    ["a negative song id", { songId: -1 }],
    ["a revision that is text", { revisionId: "5184162" }],
    ["an image that climbs out of its folder", { image: "../../evil" }],
    ["an image that is dots", { image: ".." }],
    ["an image with a slash", { image: "a/b" }],
    ["an image with a query", { image: "a?b=c" }],
    ["no tracks", { tracks: [] }],
    ["a track id that is a path", { tracks: [{ partId: "0/../x" }] }],
    ["a track that is nothing", { tracks: [null] }],
    ["far too many tracks", { tracks: Array.from({ length: 101 }, (_, partId) => ({ partId })) }],
  ])("refuses %s", (_name, change) => {
    expect(() => readHandoff(link({ ...valid, ...change }))).toThrow(/could not be read/);
  });

  it.each(["#songsterr=%%%", "#songsterr=bm90IGpzb24", link(null), link(7)])(
    "refuses %s",
    (hash) => {
      expect(() => readHandoff(hash)).toThrow(/could not be read/);
    },
  );

  it("drops details that make no sense and keeps the rest", () => {
    const result = readHandoff(
      link({
        ...valid,
        title: { evil: true },
        artist: "a".repeat(1000),
        link: "https://evil.example/a-tab-s1t9",
        popularTrackBass: "1",
        videos: ["left out"],
        tracks: [{ partId: 0, instrumentId: "33", name: "Bass", tuning: ["x"], difficulty: 99 }],
      }),
    );

    expect(result?.song).toMatchObject({ title: "Song", popularTrackBass: undefined });
    expect(result?.song.artist).toHaveLength(300);
    expect(result?.song.tracks[0]).toMatchObject({
      name: "Bass",
      tuning: undefined,
      difficulty: undefined,
    });
    expect(result?.song.url).toBe("https://www.songsterr.com/a/wsa/song-tab-s27");
    expect(result?.ref.trackIndex).toBeUndefined();
  });
});

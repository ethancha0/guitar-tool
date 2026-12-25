import { afterEach, describe, expect, it, vi } from "vitest";
import { searchSongsterr, songsterrPageFor } from "./api";

/** Answers a search with these songs, as described in Songsterr's `openapi.json`. */
function mockSearch(records: unknown[]) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ records }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("searchSongsterr track normalisation", () => {
  it("falls back to the instrument when Songsterr sends an empty track name", async () => {
    mockSearch([
      {
        songId: 1,
        title: "Yoru Ni Kakeru",
        artist: "Yoasobi",
        tracks: [{ name: "   ", instrument: "Electric Bass (finger)", instrumentId: 33 }],
      },
    ]);

    const [song] = await searchSongsterr("yoru ni kakeru");
    expect(song.tracks[0].name).toBe("Electric Bass (finger)");
  });

  it("classifies tracks by GM range, not by the sampled instrument label", async () => {
    mockSearch([
      {
        songId: 1,
        title: "T",
        artist: "A",
        tracks: [
          { name: "Lead Vocals", instrument: "Tenor Sax", instrumentId: 66 },
          { name: "Bass", instrument: "Electric Bass (pick)", instrumentId: 34 },
          { name: "Drums", instrument: "Drums", instrumentId: 1024 },
        ],
      },
    ]);

    const [song] = await searchSongsterr("t");
    expect(song.tracks.map((t) => t.family)).toEqual(["vocals", "bass", "drums"]);
  });
});

describe("searchSongsterr", () => {
  it("uses the search meant for apps, and says which app is asking", async () => {
    const fetch = mockSearch([{ songId: 14, title: "T", artist: "A", hasPlayer: true, tracks: [] }]);

    expect(await searchSongsterr(" red hot & blue ")).toHaveLength(1);

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://www.songsterr.com/api/search?pattern=red%20hot%20%26%20blue&size=10");
    expect(new Headers(init.headers).get("user-agent")).toMatch(/\/\d/);
  });

  it("sends no name of its own from a browser, which would need permission for that", async () => {
    vi.stubGlobal("window", {});
    const fetch = mockSearch([]);

    expect(await searchSongsterr("t")).toEqual([]);
    expect(fetch.mock.calls[0][1].headers).toEqual({ Accept: "application/json" });
  });

  it("leaves out songs that have only chords, which can't be imported", async () => {
    mockSearch([
      { songId: 1, title: "Chords", artist: "A", hasPlayer: false, tracks: [] },
      { songId: 2, title: "Tab", artist: "A", hasPlayer: true, tracks: [] },
    ]);

    expect((await searchSongsterr("t")).map((song) => song.songId)).toEqual([2]);
  });
});

describe("songsterrPageFor", () => {
  it.each([
    ["14", "https://www.songsterr.com/a/wsa/song-tab-s14"],
    ["songsterr.com/a/wsa/x-tab-s14?revision=7", "https://songsterr.com/a/wsa/x-tab-s14?revision=7"],
    ["https://www.songsterr.com/a/wsa/x-tab-s14", "https://www.songsterr.com/a/wsa/x-tab-s14"],
    [" red hot & blue ", "https://www.songsterr.com/?pattern=red%20hot%20%26%20blue"],
  ])("finds %s", (input, page) => {
    expect(songsterrPageFor(input)).toBe(page);
  });
});

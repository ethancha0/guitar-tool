import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadTab, findSongs, isUnreachable, lookUpSong } from "./client";
import type { SongsterrSong } from "./types";

const META = {
  songId: 14,
  revisionId: 8611143,
  image: "v0-image",
  title: "Come As You Are",
  artist: "Nirvana",
  tracks: [
    { instrumentId: 27, name: "Guitar" },
    { instrumentId: 33, name: "Bass", tuning: [43, 38, 33, 28] },
  ],
};
const BAR = {
  signature: [4, 4],
  voices: [{ beats: Array(4).fill({ notes: [{ fret: 3, string: 3 }], duration: [1, 4], type: 4 }) }],
};
const CDN = "https://dqsljvtekg760.cloudfront.net";
const OTHER_CDN = "https://d3d3l6a6rcgkaf.cloudfront.net";

type Answer = { status?: number; json?: unknown } | Error;
let asked: string[];

/** Answers each address with the first rule that is part of it. */
function serve(rules: Record<string, Answer>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      asked.push(url);
      const rule = Object.keys(rules).find((part) => url.includes(part));
      const answer = rule ? rules[rule] : new TypeError("Failed to fetch");
      if (answer instanceof Error) throw answer;
      return Response.json(answer.json ?? {}, { status: answer.status ?? 200 });
    }),
  );
}

beforeEach(() => {
  asked = [];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("looking a song up", () => {
  it("asks Songsterr from the browser, and our server not at all", async () => {
    serve({ "songsterr.com/api/meta/14": { json: META } });

    const { song } = await lookUpSong("14");

    expect(song).toMatchObject({ songId: 14, revisionId: 8611143, image: "v0-image" });
    expect(asked).toEqual(["https://www.songsterr.com/api/meta/14"]);
  });

  it("asks our server when the browser isn't allowed to", async () => {
    serve({
      "www.songsterr.com": new TypeError("Failed to fetch"),
      "/api/songsterr/song": { json: { song: { songId: 14 } } },
      "/api/songsterr/search": { json: { results: [{ songId: 14 }] } },
    });

    expect((await lookUpSong("14")).song.songId).toBe(14);
    expect((await findSongs("nirvana")).map((song) => song.songId)).toEqual([14]);
  });

  it.each([403, 429])("doesn't try another way once Songsterr says no (%i)", async (status) => {
    serve({ "www.songsterr.com": { status } });

    const error = await lookUpSong("14").catch((err) => err);
    expect(error.message).toBe(`Songsterr turned this app away (${status}).`);
    // Only the player can still get to it, on Songsterr's own site.
    expect(isUnreachable(error)).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("says why when both are turned away, and that another way may work", async () => {
    serve({
      "www.songsterr.com": new TypeError("Failed to fetch"),
      "/api/songsterr": { status: 502, json: { error: "Songsterr turned this app away (429)." } },
    });

    const error = await findSongs("nirvana").catch((err) => err);
    expect(error.message).toBe("Songsterr turned this app away (429).");
    expect(isUnreachable(error)).toBe(true);
  });

  it("takes no for an answer when the song isn't there", async () => {
    serve({ "songsterr.com/api/meta": { status: 404 } });

    const error = await lookUpSong("14").catch((err) => err);
    expect(error.message).toBe("That song is not on Songsterr.");
    expect(isUnreachable(error)).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it("looks up the revision and the part a link names", async () => {
    serve({
      "/api/meta/14/77": { json: { ...META, revisionId: 77 } },
      "/api/meta/14": { json: META },
    });

    const { song, ref } = await lookUpSong(
      "https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-tab-s14t0?revision=77",
    );
    expect(song.revisionId).toBe(77);
    expect(ref.trackIndex).toBe(0);
  });
});

describe("downloading a tab", () => {
  let song: SongsterrSong;
  beforeEach(async () => {
    serve({ "/api/meta/14": { json: { ...META, revisionId: 77 } } });
    song = (await lookUpSong("14")).song;
    asked = [];
  });

  it("gets every track of the revision that was looked up", async () => {
    serve({ [CDN]: { json: { measures: [BAR] } } });

    const tab = await downloadTab(song);

    expect(asked).toEqual([`${CDN}/14/77/v0-image/0.json`, `${CDN}/14/77/v0-image/1.json`]);
    expect(tab).toMatchObject({
      fileName: "nirvana-come-as-you-are.gp",
      partIds: [0, 1],
      warnings: [],
    });
    // Guitar Pro files are zip archives.
    expect(String.fromCharCode(tab.data[0], tab.data[1])).toBe("PK");
  });

  it("tries the second address for a track the first one lacks", async () => {
    serve({
      [`${CDN}/14/77/v0-image/1.json`]: { status: 403 },
      [CDN]: { json: { measures: [BAR] } },
      [OTHER_CDN]: { json: { measures: [BAR] } },
    });

    expect((await downloadTab(song)).partIds).toEqual([0, 1]);
    expect(asked).toContain(`${OTHER_CDN}/14/77/v0-image/1.json`);
  });

  it("carries on without a track that can't be had, and says which", async () => {
    serve({ "1.json": { status: 404 }, "0.json": { json: { measures: [BAR] } } });

    const tab = await downloadTab(song);

    expect(tab.partIds).toEqual([0]);
    expect(tab.warnings).toEqual([
      expect.objectContaining({ code: "part_missing", partId: 1 }),
    ]);
  });

  it("fails when no track can be had", async () => {
    serve({});

    await expect(downloadTab(song)).rejects.toThrow("could not be downloaded from Songsterr");
  });

  it("fails for a song without a revision to download", async () => {
    await expect(downloadTab({ ...song, image: undefined })).rejects.toThrow("no tab to download");
  });
});

import { describe, expect, it } from "vitest";
import { parseSongsterrUrl, songNameFromLink } from "./url";
import { SongsterrError } from "./types";

describe("parseSongsterrUrl", () => {
  it("reads the song id out of a slug URL", () => {
    expect(
      parseSongsterrUrl("https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-tab-s14"),
    ).toEqual({ songId: 14, trackIndex: undefined, revisionId: undefined });
  });

  it("reads the track index when the link points at one track", () => {
    expect(
      parseSongsterrUrl("https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-tab-s14t6"),
    ).toMatchObject({ songId: 14, trackIndex: 6 });
  });

  it("keeps track index 0 rather than dropping it as falsy", () => {
    expect(
      parseSongsterrUrl("https://www.songsterr.com/a/wsa/x-tab-s14t0"),
    ).toMatchObject({ songId: 14, trackIndex: 0 });
  });

  it("pins an explicit revision", () => {
    expect(
      parseSongsterrUrl("https://www.songsterr.com/a/wsa/x-tab-s14?revision=8611143"),
    ).toMatchObject({ songId: 14, revisionId: 8611143 });
  });

  it.each([
    ["https://www.songsterr.com/a/wsa/x-tab-s14t5/r8611143", 5],
    ["https://www.songsterr.com/a/wsa/x-tab-s14/r8611143/", undefined],
  ])("finds the revision at the end of %s", (link, trackIndex) => {
    expect(parseSongsterrUrl(link)).toEqual({ songId: 14, trackIndex, revisionId: 8611143 });
  });

  it("supports the legacy query form", () => {
    expect(parseSongsterrUrl("https://www.songsterr.com/a/wa/song?id=14&track=6")).toMatchObject({
      songId: 14,
      trackIndex: 6,
    });
  });

  it("accepts a bare song id", () => {
    expect(parseSongsterrUrl("14")).toEqual({ songId: 14 });
  });

  it("accepts a host-only URL without a scheme", () => {
    expect(parseSongsterrUrl("songsterr.com/a/wsa/x-tab-s14")).toMatchObject({ songId: 14 });
  });

  it("rejects other hosts", () => {
    expect(() => parseSongsterrUrl("https://ultimate-guitar.com/x-tab-s14")).toThrow(
      SongsterrError,
    );
  });

  it("rejects a songsterr URL with no id in the slug", () => {
    expect(() => parseSongsterrUrl("https://www.songsterr.com/a/wsa/browse")).toThrow(
      SongsterrError,
    );
  });

  it("rejects empty input", () => {
    expect(() => parseSongsterrUrl("   ")).toThrow(SongsterrError);
  });
});

describe("songNameFromLink", () => {
  it.each([
    ["https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-tab-s14t5", "nirvana come as you are"],
    ["https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-bass-tab-s14", "nirvana come as you are"],
    ["songsterr.com/a/wsa/nirvana-come-as-you-are-sheet-s14/?revision=8611143", "nirvana come as you are"],
    ["https://www.songsterr.com/a/wsa/nirvana-come-as-you-are-tab-s14t5/r8611143", "nirvana come as you are"],
    // A title that ends in an instrument loses it. The search still finds the song.
    ["https://www.songsterr.com/a/wsa/meghan-trainor-all-about-that-bass-tab-s4", "meghan trainor all about that"],
    ["https://www.songsterr.com/a/wa/song?id=14", ""],
    ["14", ""],
  ])("reads the name in %s", (link, name) => {
    expect(songNameFromLink(link)).toBe(name);
  });
});

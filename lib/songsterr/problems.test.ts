import { describe, expect, it } from "vitest";
import { tabProblems } from "./problems";
import type { SongsterrTrack } from "./types";

const tracks = ["Guitar", "Bass", "Drums"].map(
  (name, index) => ({ index, name }) as SongsterrTrack,
);
const missing = (partId: number) => ({ code: "part_missing", message: "", partId });
const barLength = (partId: number, bars: number[]) => ({
  code: "bar_length",
  message: "",
  partId,
  bars,
});

describe("tabProblems", () => {
  it("has nothing to say about a tab that came through whole", () => {
    expect(tabProblems([{ code: "velocity_unknown", message: "" }], tracks, 1)).toEqual({
      missing: null,
      bars: null,
    });
  });

  it("puts the picked part first", () => {
    expect(tabProblems([missing(0), missing(1)], tracks, 1).missing).toBe(
      "This part did not download. Try again, or pick another one.",
    );
  });

  it("names the other parts that are missing", () => {
    expect(tabProblems([missing(0), missing(2)], tracks, 1).missing).toBe(
      "These parts did not download: Guitar and Drums.",
    );
  });

  it("points at the bars of the picked part, and leaves out those of others", () => {
    const warnings = [barLength(0, [5]), barLength(1, [12])];
    expect(tabProblems(warnings, tracks, 1).bars).toMatch(/^The notes in bar 12 don't add up/);
    expect(tabProblems(warnings, tracks, 2).bars).toBeNull();
  });

  it("does not list every bar of a tab that is off all through", () => {
    const bars = Array.from({ length: 15 }, (_, i) => i + 1);
    expect(tabProblems([barLength(1, bars)], tracks, 1).bars).toContain(
      "bars 1, 2, 3 and 12 more don't",
    );
  });
});

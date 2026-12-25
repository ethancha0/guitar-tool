import { describe, expect, it } from "vitest";
import type { Bar, BassPart, Grid } from "@/features/versions/data/bars";
import type { VersionsRequest } from "@/features/versions/data/protocol";
import { repairPrompt, versionsPrompt, versionsSchema } from "./prompt";

const FOUR: Grid = { slots: 16, beat: 4, perQuarter: 4 };
const eighths: Bar = Array.from({ length: 8 }, (_, i) => [i * 2, 1, 3, 2]);

function request(over: Partial<VersionsRequest> = {}, part: Partial<BassPart> = {}): VersionsRequest {
  const bars = part.bars ?? [eighths, eighths, eighths, eighths];
  return {
    title: "Test Song",
    artist: "Nobody",
    part: {
      tuning: [28, 33, 38, 43],
      bars,
      grids: bars.map(() => FOUR),
      bpm: bars.map(() => 126),
      sections: bars.map(() => null),
      ...part,
    },
    from: 17,
    total: 60,
    levels: ["easy", "medium", "hard", "solo"],
    rated: "hard",
    ...over,
  };
}

describe("versionsPrompt", () => {
  it("says what a bar, a string and each version is, with the numbers the checks use", () => {
    const { system, user } = versionsPrompt(request());
    expect(system).toContain("A bar is 16 slots (sixteenth notes), 0 to 15. Beats 1, 2, 3, 4 are slots 0, 4, 8, 12.");
    expect(system).toContain("String 1 = E (lowest), 2 = A, 3 = D, 4 = G (highest).");
    expect(system).toContain("up to 2 frets further in 1 slot, 5 in 2 slots, 11 in 4 slots");
    expect(system).toContain("Sixteenths are playable in runs.");
    expect(system).toContain("THE FOUR VERSIONS");
    expect(system).toContain("At most 4 notes a bar, starting only on beats (slots 0, 4, 8, 12), frets 0 to 5.");
    expect(system).toContain("at most 8 notes a bar, starting only on even slots (eighth notes), frets 0 to 9.");
    expect(system).toContain("At most 14 notes a bar, frets 0 to 20.");
    expect(user).toContain('"Test Song" by Nobody. 126 BPM. 60 bars in all; this passage is bars 17 to 20 (4 bars).');
    expect(user).toContain("\n17: [[0,1,3,2],[2,1,3,2]");
    expect(user).toContain("for every bar from 17 to 20");
  });

  it("warns about very fast notes, and allows the groups the original has", () => {
    const run: Bar = Array.from({ length: 6 }, (_, i) => [i, 1, 3, 1]);
    const fast = { bpm: [194, 194] };
    expect(versionsPrompt(request({}, { bars: [eighths, eighths], ...fast })).system).toContain(
      "sixteenths are very fast (13 a second): only in groups of up to 4,",
    );
    expect(versionsPrompt(request({}, { bars: [eighths, run], ...fast })).system).toContain("groups of up to 6,");
  });

  it("points out the bars that are different", () => {
    const { system } = versionsPrompt(
      request({}, {
        grids: [FOUR, { ...FOUR, slots: 8 }, FOUR, { slots: 12, beat: 3, perQuarter: 3 }],
        bars: [eighths, [], eighths, []],
      }),
    );
    expect(system).toContain(
      "Bar 18 is different. 8 slots (sixteenth notes), 0 to 7. Beats 1, 2 are slots 0, 4. At most: easy 2, medium 4, hard and solo 7 notes.",
    );
    expect(system).toContain("Bar 20 is different. 12 slots (eighth-note triplets), 0 to 11.");
  });

  it("names bars in a row by the first and the last", () => {
    const grids = Array.from({ length: 10 }, (_, i) => ([1, 2, 3, 5].includes(i) ? { ...FOUR, slots: 8 } : FOUR));
    const { system } = versionsPrompt(request({}, { grids, bars: grids.map(() => []) }));
    expect(system).toContain("Bars 18 to 20 and 22 are different.");
  });

  it("asks for a harder medium when the song is already easy", () => {
    const easy = versionsPrompt(request({ rated: "easy", levels: ["medium", "hard", "solo"] })).system;
    expect(easy).toContain("THE THREE VERSIONS");
    expect(easy).not.toContain("- easy:");
    expect(easy).toContain("Harder than the original, which is already easy");
  });

  it("says where in the song the passage is", () => {
    const first = versionsPrompt(request({ from: 1 }, { sections: ["Intro", null, null, null] })).user;
    expect(first).toContain("It opens the song. Intro starts at bar 1.");
    expect(versionsPrompt(request({ from: 57 })).user).toContain("It ends the song: bring it to a close.");
    const whole = versionsPrompt(request({ from: 1, total: 4 })).user;
    expect(whole).not.toContain("opens");
    expect(whole).not.toContain("ends the song");
  });
});

describe("repairPrompt", () => {
  it("names each bar by its number in the song, and why", () => {
    const text = repairPrompt({ medium: [{ bar: 2, text: "it is missing" }], solo: [{ bar: 0, text: "a" }, { bar: 0, text: "b" }] }, 17);
    expect(text).toContain("medium\n- bar 19: it is missing\n\nsolo\n- bar 17: a; b\n");
  });
});

describe("versionsSchema", () => {
  it("has a list of numbered bars for each version asked for", () => {
    const schema = versionsSchema(["easy", "solo"]);
    expect(schema.required).toEqual(["easy", "solo"]);
    expect(Object.keys(schema.properties)).toEqual(["easy", "solo"]);
  });
});

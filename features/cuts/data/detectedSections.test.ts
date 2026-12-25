import { describe, expect, it } from "vitest";

import { confirmSections, editSection } from "./cutsDoc";
import { newCut, newEntry, type SongSection } from "./cutTypes";
import { addDetected, fitsRecording, parseDetected, snapDetected } from "./detectedSections";
import { testGrid, testSection } from "./testing";

// 16 bars of 2 s, from second 1 to second 33 of a 36 s recording.
const grid = testGrid(Array(16).fill(120));
const segments = [
  { start: 0, end: 0.6, label: "start" },
  { start: 0.6, end: 9.3, label: "intro" },
  { start: 9.3, end: 16.2, label: "verse" },
  { start: 16.2, end: 24.9, label: "chorus" },
  { start: 24.9, end: 33.2, label: "verse" },
  { start: 33.2, end: 36, label: "end" },
];
const doc = (sections: SongSection[], cuts = [] as ReturnType<typeof newCut>[]) => ({ sections, cuts, updatedAt: 0 });
const shape = (list: readonly SongSection[]) => list.map((s) => [s.name, s.startBar, s.endBar]);

describe("reading the script's file", () => {
  it("reads the segments and leaves the rest", () => {
    const text = JSON.stringify({ path: "x.wav", bpm: 120, beats: [1], segments: [...segments, { start: 3 }] });
    expect(parseDetected(text)).toEqual(segments);
  });
  it("turns down anything else", () => {
    for (const x of ["", "null", "[]", '{"segments":[]}', '{"segments":[{"start":2,"end":1,"label":"x"}]}', "{"]) {
      expect(parseDetected(x)).toBeNull();
    }
  });
  it("notices a file for another recording by its length", () => {
    expect(fitsRecording(segments, 36.4)).toBe(true);
    expect(fitsRecording(segments, 45)).toBe(false);
  });
});

describe("putting them on bars", () => {
  it("snaps to the nearest bar line and drops the silence", () => {
    const found = snapDetected("s", segments, grid);
    expect(shape(found)).toEqual([
      ["Intro", 0, 4],
      ["Verse", 4, 8],
      ["Chorus", 8, 12],
      ["Verse (2)", 12, 16],
    ]);
    expect(found.every((s) => s.draft && s.source === "detected")).toBe(true);
  });
  it("follows a tempo change, and drops a section shorter than a bar", () => {
    // 4 bars of 2 s, then 4 bars of 4 s: lines at 1 3 5 7 9 13 17 21 25.
    const slow = testGrid([120, 120, 120, 120, 60, 60, 60, 60]);
    const found = snapDetected(
      "s",
      [
        { start: 1, end: 12.4, label: "verse" },
        { start: 12.4, end: 13.6, label: "break" },
        { start: 13.6, end: 25, label: "chorus" },
      ],
      slow,
    );
    expect(shape(found)).toEqual([["Verse", 0, 5], ["Chorus", 5, 8]]);
  });
});

describe("adding them to a song", () => {
  const found = snapDetected("s", segments, grid);

  it("fills an empty song", () => {
    const { doc: d, added } = addDetected(doc([]), found, 16);
    expect(added).toBe(4);
    expect(d.sections).toHaveLength(4);
  });

  it("never touches a section the user made, and only fills around it", () => {
    const mine = testSection("mine", 3, 9);
    const { doc: d, added } = addDetected(doc([mine]), found, 16);
    expect(d.sections).toContain(mine);
    expect(shape(d.sections)).toEqual([["Intro", 0, 3], ["mine", 3, 9], ["Chorus", 9, 12], ["Verse (2)", 12, 16]]);
    expect(added).toBe(3);
  });

  it("does nothing when the song is covered", () => {
    const full = doc([testSection("a", 0, 16)]);
    expect(addDetected(full, found, 16)).toEqual({ doc: full, added: 0 });
  });

  it("replaces only drafts of its own that nobody kept, edited or used", () => {
    let d = addDetected(doc([]), found, 16).doc;
    const [intro, verse, chorus] = d.sections;
    d = confirmSections(d, new Set([intro.id]));
    d = editSection(d, verse.id, { name: "My verse" }, 16);
    d = { ...d, cuts: [{ ...newCut("s", "c"), entries: [newEntry(chorus.id)] }] };
    const again = addDetected(d, [{ ...found[3], id: "new" }], 16).doc;
    expect(again.sections.map((s) => s.id)).toEqual([intro.id, verse.id, chorus.id, "new"]);
    expect(again.sections[1].name).toBe("My verse");
  });
});

import { describe, expect, it } from "vitest";

import type { SongFacts } from "./joinScore";
import { suggestCuts } from "./suggestCuts";
import { testGrid, testSection } from "./testing";
import type { SongSection } from "./cutTypes";

/** Sections one after another, at 120 bpm: a bar is two seconds. */
function song(outline: Array<[string, number]>, facts: Partial<SongFacts> = {}) {
  let at = 0;
  const sections: SongSection[] = outline.map(([name, bars], i) => {
    const s = testSection(`${i}`, at, at + bars, name);
    at += bars;
    return s;
  });
  const grid = testGrid(Array(at).fill(120));
  return {
    sections,
    grid,
    facts: { harmony: Array.from({ length: at }, () => ({ chroma: Array(12).fill(0) })), loudness: Array(at).fill(-12), ...facts },
  };
}

const POP: Array<[string, number]> = [
  ["Intro", 4], ["Verse 1", 8], ["Pre-Chorus", 4], ["Chorus", 8], ["Interlude", 4], ["Verse 2", 8],
  ["Pre-Chorus", 4], ["Chorus", 8], ["Solo", 8], ["Bridge", 8], ["Chorus", 12], ["Outro", 4],
];

const names = (s: SongSection[], ids: string[]) => ids.map((id) => s.find((x) => x.id === id)!.name);

describe("a TV-size cut", () => {
  const { sections, grid, facts } = song(POP);
  const { list, note } = suggestCuts(sections, grid, facts, { type: "length", seconds: 90 });

  it("offers up to three, near the length", () => {
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list.length).toBeLessThanOrEqual(3);
    for (const s of list) expect(Math.abs(s.seconds - 90)).toBeLessThanOrEqual(27);
    expect(Math.abs(list[0].seconds - 90)).toBeLessThanOrEqual(12);
    expect(note).toBeNull();
  });

  it("plays a verse through to its chorus and ends strong", () => {
    const kinds = names(sections, list[0].sectionIds);
    expect(kinds.join(">")).toMatch(/Verse \d>Pre-Chorus>Chorus/);
    expect(kinds[kinds.length - 1]).toMatch(/Chorus|Outro/);
    expect(list[0].why).toContain("plays a verse through to its chorus");
  });

  it("keeps the song's order, and gives the same answer every time", () => {
    for (const s of list) {
      const order = s.sectionIds.map(Number);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
    const again = suggestCuts(sections, grid, facts, { type: "length", seconds: 90 });
    expect(again.list).toEqual(list);
  });

  it("gives each a different outline", () => {
    expect(new Set(list.map((s) => s.sectionIds.join())).size).toBe(list.length);
  });

  it("uses the song's own ending when it gets there", () => {
    for (const s of list) {
      expect(s.ending.type).toBe(s.sectionIds.includes("11") ? "song" : "ring");
    }
  });
});

describe("rough joins", () => {
  it("are avoided when another cut is as good", () => {
    // The last chorus is a semitone up from everything else.
    const base = [[0, 4, 7], [9, 0, 4], [5, 9, 0], [7, 11, 2]];
    const at = POP.slice(0, 10).reduce((n, [, b]) => n + b, 0);
    const harmony = Array.from({ length: at + 16 }, (_, i) => {
      const chroma = Array(12).fill(0);
      for (const n of base[i % 4]) chroma[(n + (i >= at && i < at + 12 ? 1 : 0)) % 12] += 1;
      return { chroma };
    });
    const { sections, grid, facts } = song(POP, { harmony });
    const { list } = suggestCuts(sections, grid, facts, { type: "length", seconds: 90 });
    const [first] = list;
    expect(first.rough).toBeNull();
    // Reaching the raised chorus through the bridge is the song's own key change, not a join.
    for (const s of list) if (s.rough) expect(s.rough).toMatch(/^key goes up here/);
  });
});

describe("only the chorus", () => {
  it("offers it alone, with its lead-in, and with others", () => {
    const { sections, grid, facts } = song(POP);
    const { list } = suggestCuts(sections, grid, facts, { type: "chorus" });
    expect(names(sections, list[0].sectionIds)).toEqual(["Chorus"]);
    expect(list).toHaveLength(3);
    expect(new Set(list.map((s) => names(sections, s.sectionIds).join())).size).toBe(3);
    for (const s of list) expect(names(sections, s.sectionIds)).toContain("Chorus");
  });

  it("says so when it can't tell which part that is", () => {
    const { sections, grid, facts } = song([["A", 8], ["B", 8], ["C", 8]]);
    const { list, note } = suggestCuts(sections, grid, facts, { type: "chorus" });
    expect(list).toEqual([]);
    expect(note).toContain("No section is called a chorus");
  });

  it("takes the loudest part that comes back, and says that", () => {
    const outline: Array<[string, number]> = [["A", 8], ["B", 8], ["A 2", 8], ["B 2", 8], ["C", 8]];
    const loudness = outline.flatMap(([n, b]) => Array(b).fill(n.startsWith("B") ? -8 : -16));
    const { sections, grid, facts } = song(outline, { loudness });
    const { list, note } = suggestCuts(sections, grid, facts, { type: "chorus" });
    expect(names(sections, list[0].sectionIds)).toEqual(["B"]);
    expect(note).toContain("“B” is taken to be the chorus");
  });
});

describe("when nothing fits", () => {
  it("says there are no sections", () => {
    const { grid, facts } = song(POP);
    expect(suggestCuts([], grid, facts, { type: "chorus" })).toEqual({ list: [], note: "Mark the song’s sections first." });
  });

  it("says the length can't be met", () => {
    const { sections, grid, facts } = song([["Verse", 30], ["Chorus", 30]]);
    const { list, note } = suggestCuts(sections, grid, facts, { type: "length", seconds: 20 });
    expect(list).toEqual([]);
    expect(note).toContain("No run of sections");
  });

  it("copes with many sections", () => {
    const many = Array.from({ length: 40 }, (_, i): [string, number] => [["Verse", "Pre-Chorus", "Chorus", "Solo"][i % 4], 2]);
    const { sections, grid, facts } = song(many);
    expect(suggestCuts(sections, grid, facts, { type: "length", seconds: 120 }).list).toHaveLength(3);
  });
});

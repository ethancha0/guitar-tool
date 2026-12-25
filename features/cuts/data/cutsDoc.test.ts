import { describe, expect, it } from "vitest";

import { newCut, type SongSection } from "./cutTypes";
import {
  addSection,
  confirmSections,
  editSection,
  EMPTY_DOC,
  insertEntry,
  moveEntry,
  parseDoc,
  putCut,
  removeSection,
  sectionsFromMarkers,
  splitSection,
  uncoveredBars,
} from "./cutsDoc";
import { pickCopy } from "./cutsStore";

const section = (id: string, startBar: number, endBar: number, more: Partial<SongSection> = {}): SongSection => ({
  id, songId: "s", name: id, startBar, endBar, source: "manual", ...more,
});
const docOf = (...sections: SongSection[]) => ({ ...EMPTY_DOC, sections });

describe("sections", () => {
  it("come from the tab's markers, each time a repeat plays them", () => {
    // Written: Intro bar 1, Verse bars 2-3 played twice, Chorus bar 4.
    const played = [0, 1, 2, 1, 2, 3].map((barIndex) => ({ barIndex }));
    const markers = [
      { fromBar: 1, name: "Intro" },
      { fromBar: 2, name: "Verse" },
      { fromBar: 4, name: "Chorus" },
    ];
    expect(sectionsFromMarkers("s", markers, played).map((s) => [s.name, s.startBar, s.endBar])).toEqual([
      ["Intro", 0, 1],
      ["Verse", 1, 3],
      ["Verse (2)", 3, 5],
      ["Chorus", 5, 6],
    ]);
  });

  it("stay at least a bar long and inside the song when dragged", () => {
    const doc = docOf(section("a", 2, 6));
    const drag = (c: { startBar?: number; endBar?: number }) => {
      const s = editSection(doc, "a", c, 8).sections[0];
      return [s.startBar, s.endBar];
    };
    expect(drag({ endBar: 1 })).toEqual([2, 3]);
    expect(drag({ startBar: 9 })).toEqual([5, 6]);
    expect(drag({ startBar: -3 })).toEqual([0, 6]);
    expect(drag({ endBar: 20 })).toEqual([2, 8]);
    expect(drag({ startBar: 3.4 })).toEqual([3, 6]);
  });

  it("stop being drafts once edited or confirmed", () => {
    const doc = docOf(section("a", 0, 2, { draft: true, source: "detected" }), section("b", 2, 4, { draft: true }));
    const edited = editSection(doc, "a", { name: "Intro" }, 4);
    expect(edited.sections.map((s) => s.draft)).toEqual([undefined, true]);
    expect(edited.sections[0].source).toBe("manual");
    expect(confirmSections(doc).sections.some((s) => s.draft)).toBe(false);
  });

  it("split in two, in the cuts as well", () => {
    let doc = addSection(docOf(), section("a", 0, 8));
    doc = putCut(doc, insertEntry(newCut("s", "Mine"), "a"));
    doc = splitSection(doc, "a", 4);
    expect(doc.sections.map((s) => [s.startBar, s.endBar])).toEqual([[0, 4], [4, 8]]);
    expect(doc.cuts[0].entries.map((e) => e.sectionId)).toEqual(doc.sections.map((s) => s.id));
    expect(splitSection(doc, "a", 4)).toBe(doc);
  });

  it("leave the cuts when deleted", () => {
    let doc = docOf(section("a", 0, 4), section("b", 4, 8));
    doc = putCut(doc, ["a", "b", "a"].reduce((c, id) => insertEntry(c, id), newCut("s", "Mine")));
    expect(removeSection(doc, "a").cuts[0].entries.map((e) => e.sectionId)).toEqual(["b"]);
  });

  it("know which bars have none", () => {
    expect(uncoveredBars([section("b", 6, 8), section("a", 2, 4)], 10)).toEqual([[0, 2], [4, 6], [8, 10]]);
    expect(uncoveredBars([section("a", 0, 6), section("b", 4, 8)], 8)).toEqual([]);
  });
});

describe("cuts", () => {
  it("reorder by dropping a part in a gap", () => {
    const cut = ["a", "b", "c"].reduce((c, id) => insertEntry(c, id), newCut("s", "Mine"));
    const ids = (from: number, to: number) => moveEntry(cut, from, to).entries.map((e) => e.sectionId).join("");
    expect(ids(0, 3)).toBe("bca");
    expect(ids(2, 0)).toBe("cab");
    expect(ids(0, 2)).toBe("bac");
    expect(ids(1, 1)).toBe("abc");
    expect(ids(1, 2)).toBe("abc");
  });
});

describe("what was stored", () => {
  it("is read back whole, and broken parts are left out", () => {
    let doc = docOf(section("a", 0, 4));
    doc = putCut(doc, insertEntry(newCut("s", "Mine"), "a"));
    expect(parseDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    const broken = parseDoc({
      sections: [{ id: "x", songId: "s", startBar: 4, endBar: 4 }, section("ok", 1, 2), null],
      cuts: [{ id: "c", songId: "s", entries: [{ sectionId: 5 }, { sectionId: "ok", join: { nudgeMs: 1e9 } }] }],
    })!;
    expect(broken.sections.map((s) => s.id)).toEqual(["ok"]);
    expect(broken.cuts[0].entries).toHaveLength(1);
    expect(broken.cuts[0].entries[0].join.nudgeMs).toBe(1000);
  });

  it("opens with the account's copy unless this device has newer changes it hasn't sent", () => {
    const at = (updatedAt: number) => ({ ...EMPTY_DOC, updatedAt });
    expect(pickCopy({ doc: at(5), syncedAt: 5 }, at(9))).toBe("remote");
    expect(pickCopy({ doc: at(5), syncedAt: 5 }, at(0))).toBe("remote"); // deleted elsewhere
    expect(pickCopy({ doc: at(8), syncedAt: 5 }, at(5))).toBe("local");
    expect(pickCopy({ doc: at(8), syncedAt: 5 }, at(9))).toBe("remote");
    expect(pickCopy(null, at(0))).toBe("remote");
    expect(pickCopy({ doc: at(8), syncedAt: 0 }, null)).toBe("local");
  });
});

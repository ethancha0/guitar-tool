import { describe, expect, it } from "vitest";

import { mergeDocs, sameDoc } from "./cutsMerge";
import { EMPTY_DOC, type CutsDoc } from "./cutsDoc";
import { newCut, newEntry, type SongSection } from "./cutTypes";
import { testSection } from "./testing";

const verse = testSection("verse", 0, 8);
const chorus = testSection("chorus", 8, 16);
const cut = (id: string, ...sectionIds: string[]) => ({ ...newCut("s", id), id, entries: sectionIds.map((s) => newEntry(s)) });
const doc = (sections: SongSection[], cuts: CutsDoc["cuts"] = [], updatedAt = 5): CutsDoc => ({ sections, cuts, updatedAt });
const ids = (d: CutsDoc) => [d.sections.map((s) => s.id), d.cuts.map((c) => c.id)];

describe("mergeDocs", () => {
  const a = cut("a", "verse");
  const b = cut("b", "chorus");
  const base = doc([verse, chorus], [a, b]);

  it("keeps what each side added", () => {
    const mine = doc([verse, chorus], [a, b, cut("mine", "verse")]);
    const theirs = doc([verse, chorus, testSection("solo", 16, 20)], [a, b, cut("theirs", "verse")]);
    expect(ids(mergeDocs(base, mine, theirs))).toEqual([["verse", "chorus", "solo"], ["a", "b", "mine", "theirs"]]);
  });

  it("takes a change from the side that made it, and mine when both did", () => {
    const mine = doc([{ ...verse, name: "Mine" }, { ...chorus, name: "Both, mine" }]);
    const theirs = doc([verse, { ...chorus, name: "Both, theirs" }]);
    expect(mergeDocs(base, mine, theirs).sections.map((s) => s.name)).toEqual(["Mine", "Both, mine"]);
    expect(mergeDocs(base, base, theirs).sections.map((s) => s.name)).toEqual(["verse", "Both, theirs"]);
  });

  it("deletes what one side deleted, unless the other changed it", () => {
    expect(ids(mergeDocs(base, doc([verse], [a]), base))).toEqual([["verse"], ["a"]]);
    expect(ids(mergeDocs(base, base, doc([verse], [b])))).toEqual([["verse"], ["b"]]);
    const changed = doc([verse, { ...chorus, endBar: 20 }], [a, b]);
    expect(ids(mergeDocs(base, doc([verse], [a, b]), changed))[0]).toEqual(["verse", "chorus"]);
    expect(ids(mergeDocs(base, base, doc([], [])))).toEqual([[], []]);
  });

  it("keeps the order of cuts from the side that moved them", () => {
    expect(ids(mergeDocs(base, base, doc([verse, chorus], [b, a])))[1]).toEqual(["b", "a"]);
    expect(ids(mergeDocs(base, doc([verse, chorus], [b, a]), base))[1]).toEqual(["b", "a"]);
  });

  it("takes the same section made on two devices as one, and points its cuts there", () => {
    const mine = doc([{ ...verse, id: "v2" }], [cut("c", "v2")]);
    const got = mergeDocs(EMPTY_DOC, mine, doc([verse, chorus]));
    expect(ids(got)[0]).toEqual(["verse", "chorus"]);
    expect(got.cuts[0].entries[0].sectionId).toBe("verse");
  });

  it("tells copies apart by content, not by the order of keys", () => {
    const { id, ...rest } = verse;
    expect(sameDoc(doc([verse]), doc([{ ...rest, id }], [], 9))).toBe(true);
    expect(sameDoc(doc([verse]), doc([{ ...verse, draft: true }]))).toBe(false);
  });
});

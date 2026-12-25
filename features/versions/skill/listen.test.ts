import { describe, expect, it } from "vitest";
import { lib, song } from "@/features/versions/data/testSong";
import { harmony, keyOf, noteLines, offNotes } from "./listen";
import { draftsOf, openTab, readAnswers, review, run, showNotes, type Tab } from "./tool";

const drafts = (tab: Tab, written: object) =>
  draftsOf(tab, readAnswers([{ name: "a.json", text: JSON.stringify(written) }], tab.part.bars.length));

/** Bass E1 and A1, under E minor and A minor chords on a piano. */
const minor = () => {
  const score = lib.importer.ScoreLoader.loadAlphaTex(
    `\\track "Piano" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 e2
       \\section "Verse" :2 (0.1 0.2 0.3) (1.2 2.3 2.4) | :1 (0.1 0.2 0.3) | :1 (0.1 0.2 0.3)
     \\track "Bass" \\staff {tabs} \\instrument 33 \\tuning g2 d2 a1 e1
       :2 0.4 0.3 | :1 0.4 | :1 0.4`,
    new lib.Settings(),
  );
  return openTab(lib, new lib.exporter.Gp7Exporter().export(score, new lib.Settings()));
};

describe("listening for Claude", () => {
  it("names what the other parts play", () => {
    expect(harmony(minor())).toEqual(["E B G, then C A E", "E B G", "E B G"]);
  });

  it("writes bars as note names, held over the bar line, with rests and marks", () => {
    const { part } = minor();
    expect(noteLines(part, [[[0, 1, 0, 2], [4, 1, 3, 4, "h"], [12, 4, 0, 8]], [[6, 2, 0, 1, "x"], [8, 5, 0, 2]], []])).toEqual([
      "E1 - . . | G1h - - - | . . . . | G2 - - -",
      "- - - - | . . x . | ? - . . | . . . .",
      ". . . . | . . . . | . . . . | . . . .",
    ]);
  });

  it("points at notes that fit neither the key nor the parts around them", () => {
    const tab = minor();
    const odd = (bar: number[][]) => offNotes(tab, drafts(tab, { solo: { 2: bar } }));
    expect(odd([[0, 4, 4, 4], [4, 4, 2, 4], [8, 4, 0, 8]])).toEqual([]);
    expect(odd([[0, 4, 0, 6], [8, 4, 1, 8]])).toEqual([
      "solo bar 2 has G# on slot 8, which is not in the key or in the parts around it",
    ]);
    // On its way to another note it may pass through anything.
    expect(odd([[0, 4, 0, 6], [6, 4, 1, 2], [8, 4, 2, 8]])).toEqual([]);
    expect(offNotes(tab, drafts(tab, { easy: { 2: [[0, 1, 3, 16]] } }))).toEqual([
      "easy bar 2 starts on G, the original has E",
    ]);
  });

  it("names the key, and lets the whole song decide where a passage leaves it open", () => {
    // Twelve bars on G and D alone, which fit many keys, then a scale of G major.
    const bars = [...Array(12).fill(":2 0.2 3.4"), ":4 3.4 0.3 2.3 3.3", ":4 0.2 2.2 4.2 0.1"].join(" | ");
    const tab = openTab(lib, new lib.exporter.Gp7Exporter().export(song(bars), new lib.Settings()));
    expect(keyOf(minor())).toBe("C major / A minor, or G major / E minor");
    tab.others = [];
    expect(keyOf(tab)).toBe("G major / E minor");
    const solo = (fret: number) => offNotes(tab, drafts(tab, { solo: { 2: [[0, 4, fret, 8]] } }));
    expect([solo(4), solo(5)]).toEqual([[], []]);
    expect(solo(3)).toEqual(["solo bar 2 has A# on slot 0, which is not in the key or in the parts around it"]);
  });

  it("shows what was written next to the chords", () => {
    const tab = minor();
    const written = drafts(tab, { easy: { 1: [[0, 1, 0, 16]] }, solo: { 1: [[0, 4, 4, 8]], 2: [] } });
    expect(showNotes(tab, written.slice(1))).toBe(
      "SOLO\n[Verse]\n1: B2 - - - | - - - - | . . . . | . . . .  with E B G, then C A E\n" +
        "2: . . . . | . . . . | . . . . | . . . .  with E B G\n3: not written yet  with E B G",
    );
    expect(showNotes(tab, written, [2, 3])).toBe("EASY\n3: not written yet  with E B G\n\nSOLO\n3: not written yet  with E B G");
    const bytes = new lib.exporter.Gp7Exporter().export(song(":4 5.4 5.4 5.4 5.4"), new lib.Settings());
    const files = { read: () => bytes, readJson: () => [{ name: "a.json", text: '{"hard": {"1": [[0,1,5,4]]}}' }], write: () => {} };
    expect(run(lib, files, ["show", "song.gp", "work", "--version", "hard", "--bars", "1"]).text).toMatch(/^HARD\n1: A1 - - - \| \./);
    expect(run(lib, files, ["show", "song.gp", "work", "--version", "solo"])).toEqual({ text: "Nothing written yet.", ok: false });
  });

  it("says which bars are copies, of an earlier passage or of the original", () => {
    const riff = ":4 5.4 5.4 5.4 5.4 | :4 3.4 3.4 5.4 5.4 | :4 1.4 1.4 3.4 3.4 | :4 0.4 0.4 3.4 5.4";
    const turn = ":2 5.3 3.3 | :2 1.4 3.4 | :2 5.3 7.3 | :2 1.4 1.3";
    const four = (bars: string) => Array(4).fill(bars).join(" | ");
    const bytes = new lib.exporter.Gp7Exporter().export(song([four(riff), four(turn), four(riff)].join(" | ")), new lib.Settings());
    const tab = openTab(lib, bytes);
    const own = Object.fromEntries(tab.part.bars.slice(0, 32).map((bar, i) => [i + 1, bar]));
    const { text } = review(tab, drafts(tab, { hard: own, solo: { ...own, 48: [[0, 4, 0, 16]] } }));
    expect(text).toContain(
      "Every bar is written.\nCopied from the passage they repeat: bars 33-48 of hard.\n" +
        "Copied from the passage they repeat: bars 33-47 of solo.\n48 of the 48 bars of hard are the same as in the original.",
    );
  });
});

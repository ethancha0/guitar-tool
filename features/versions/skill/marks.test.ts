import { describe, expect, it } from "vitest";
import { extractTrackTab } from "@/features/player/data/trackSynth";
import { ruleEasy } from "@/features/versions/data/easyRules";
import { lib, song, type TestSong } from "@/features/versions/data/testSong";
import { describe as describeTab, draftsOf, openTab, readAnswers, review, writeTab, type Tab } from "./tool";
import type { MarkedBar } from "./marks";

const open = (bars: string, options?: TestSong) =>
  openTab(lib, new lib.exporter.Gp7Exporter().export(song(bars, options), new lib.Settings()));
const drafts = (tab: Tab, written: object) =>
  draftsOf(tab, readAnswers([{ name: "a.json", text: JSON.stringify(written) }], tab.part.bars.length));
const PLAIN = ":4 5.4 5.4 5.4 5.4";

describe("how notes are played", () => {
  it("is read from the tab, dead notes too", () => {
    const tab = open(":8 5.4{h} 7.4 5.4{sl} 3.4 x.4 5.4{s} 7.2{p} x.2{p}");
    expect(tab.played[0]).toEqual([
      [0, 1, 5, 2],
      [2, 1, 7, 2, "h"],
      [4, 1, 5, 2],
      [6, 1, 3, 2, "s"],
      [8, 1, 0, 2, "x"],
      [10, 1, 5, 2, "t"],
      [12, 3, 7, 2, "p"],
      [14, 3, 0, 2, "px"],
    ]);
    expect(tab.part.bars[0]).toHaveLength(6);
    expect(describeTab(tab)).toContain('[2,1,7,2,"h"]');
  });

  it("comes back from the file as it was written, over ties and bar lines", () => {
    const tab = open([PLAIN, ":8{tu 3} 5.4 5.4 5.4 3.4 3.4 3.4 5.4 5.4 5.4 3.4 3.4 3.4", PLAIN].join(" | "));
    const solo: MarkedBar[] = [
      [[0, 1, 5, 7, "t"], [7, 1, 7, 1, "h"], [8, 3, 7, 3, "p"], [11, 3, 0, 3, "tx"], [14, 2, 7, 2]],
      [[0, 2, 9, 4, "s"], [4, 2, 0, 1, "x"], [5, 1, 5, 1], [6, 1, 3, 10, "h"]],
      [[4, 4, 7, 12]],
    ];
    const { bytes, replaced } = writeTab(lib, tab, drafts(tab, { solo: { 1: solo[0], 2: solo[1], 3: solo[2] } }));
    const again = openTab(lib, bytes);
    const without = (bars: MarkedBar[]) => bars.map((bar) => bar.map(([slot, string, fret, , marks]) => [slot, string, fret, marks]));
    expect(replaced).toEqual({});
    expect(without(again.made.solo!)).toEqual(without(solo));
    // A dead note that would be tied over a beat ends there instead.
    expect(again.made.solo![0][3]).toEqual([11, 3, 0, 1, "tx"]);
  });

  it("is played by the app", async () => {
    const tab = open([PLAIN, PLAIN].join(" | "));
    const hard = { 1: [[0, 1, 5, 4], [4, 1, 7, 4, "h"], [8, 1, 5, 4, "h"], [12, 1, 3, 4, "s"]], 2: [[0, 1, 5, 4, "t"], [4, 1, 0, 4, "tx"], [8, 3, 7, 8, "p"]] };
    const { bytes } = writeTab(lib, tab, drafts(tab, { hard }));
    const { notes } = await extractTrackTab(bytes, 2);
    expect(notes.map((n) => (n.dead ? "dead" : (n.technique ?? "")))).toEqual(["", "hammer", "pull", "slide", "slap", "dead", "pop"]);
  });

  it("is checked: a hammer-on or slide needs a note to come from", () => {
    const tab = open([PLAIN, PLAIN].join(" | "));
    const bars = { 1: [[0, 1, 5, 4, "h"], [4, 1, 5, 4, "s"], [8, 2, 7, 4, "h"]], 2: [[0, 2, 5, 4], [6, 2, 7, 4, "h"]] };
    const written = drafts(tab, { hard: bars });
    const { text, problems } = review(tab, written);
    expect(problems).toBe(4);
    expect(text).toContain('- hard bar 2: the "h" on slot 6 needs a note right before it, on the same string at another fret');
    // Written all the same, they become plain notes.
    const { bytes, replaced } = writeTab(lib, tab, written);
    expect(replaced).toEqual({ hard: [1, 2] });
    expect(openTab(lib, bytes).made.hard).toEqual([[[0, 1, 5, 4], [4, 1, 5, 4], [8, 2, 7, 4]], [[0, 2, 5, 4], [6, 2, 7, 4]]]);
    expect(() => drafts(tab, { hard: { 1: [[0, 1, 5, 4, "q"]] } })).toThrow("a.json: hard bar 1: must be a list of");
  });

  it("stays in a version that is not changed, with what was added in Guitar Pro", () => {
    const tab = open([PLAIN, PLAIN].join(" | "));
    const first = writeTab(lib, tab, drafts(tab, { solo: { 1: [[0, 4, 5, 8], [8, 4, 7, 8, "h"]], 2: [[0, 4, 5, 16]] } }));
    const score = lib.importer.ScoreLoader.loadScoreFromBytes(first.bytes, new lib.Settings());
    score.tracks[2].staves[0].bars[1].voices[0].beats[0].notes[0].vibrato = lib.model.VibratoType.Slight;
    const edited = openTab(lib, new lib.exporter.Gp7Exporter().export(score, new lib.Settings()));
    const easy = Object.fromEntries(ruleEasy(tab.part).map((bar, i) => [i + 1, bar]));
    const { bytes, versions } = writeTab(lib, edited, drafts(edited, { easy }));
    const again = openTab(lib, bytes);
    expect(versions).toEqual(["Bass (Easy)", "Bass (Solo)"]);
    expect(again.score.tracks.map((t) => t.name)).toEqual(["Guitar", "Bass", "Bass (Easy)", "Bass (Solo)"]);
    expect(again.made.solo![0][1]).toEqual([8, 4, 7, 8, "h"]);
    expect(again.score.tracks[3].staves[0].bars[1].voices[0].beats[0].notes[0].vibrato).toBe(lib.model.VibratoType.Slight);
  });
});

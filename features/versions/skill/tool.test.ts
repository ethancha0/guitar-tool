import { describe, expect, it } from "vitest";
import { LEVELS, type Bar, type Level } from "@/features/versions/data/bars";
import { ruleEasy } from "@/features/versions/data/easyRules";
import { lib, song, type TestSong } from "@/features/versions/data/testSong";
import { describe as describeTab, draftsOf, openTab, readAnswers, review, run, writeTab, type Tab } from "./tool";

type Written = Partial<Record<Level, Record<number, Bar | number>>>;

const RIFF = ":8 5.4 5.4 7.3 5.4 3.4 3.4 5.3 3.4";
const TURN = ":16 5.4 5.4 7.3 5.4 3.4 3.4 5.3 3.4 5.4 5.4 7.3 5.4 3.4 3.4 5.3 3.4";

const fileOf = (bars: string, options?: TestSong) =>
  new lib.exporter.Gp7Exporter().export(song(bars, options), new lib.Settings());
const open = (bars: string, options?: TestSong) => openTab(lib, fileOf(bars, options));
const times = (bar: string, count: number) => Array.from({ length: count }, () => bar).join(" | ");
const answers = (tab: Tab, ...written: Written[]) =>
  readAnswers(written.map((w, i) => ({ name: `${i}.json`, text: JSON.stringify(w) })), tab.part.bars.length);
const drafts = (tab: Tab, ...written: Written[]) => draftsOf(tab, answers(tab, ...written));

/** Runs the command line on files held in memory. */
function shell(files: Record<string, Uint8Array | string>) {
  return (...args: string[]) =>
    run(
      lib,
      {
        read: (path) => files[path] as Uint8Array,
        readJson: (folder) =>
          Object.entries(files).flatMap(([path, text]) =>
            path.startsWith(`${folder}/`) ? [{ name: path.slice(folder.length + 1), text: text as string }] : [],
          ),
        write: (path, bytes) => void (files[path] = bytes),
      },
      args,
    );
}

describe("reading a tab", () => {
  it("prints the bass with its bar numbers and the rules, without what is said about one passage", () => {
    const text = describeTab(open(times(RIFF, 4), { tempo: 132 }));
    expect(text).toContain('"Test": 4 bars, 132 BPM');
    expect(text).toContain("  1 Bass  <- the bass");
    expect(text).toContain("1: [[0,1,5,2],[2,1,5,2],[4,2,7,2]");
    expect(text).toContain("- solo: a bass solo");
    expect(text).not.toContain("one passage of a song");
  });

  it("says which passages repeat and where the bass rests", () => {
    const other = ":8 0.4 0.4 0.4 0.4 3.4 3.4 3.4 3.4";
    const text = describeTab(open([times(RIFF, 16), times(other, 16), times(":1 r", 6), times(RIFF, 16)].join(" | ")));
    expect(text).toContain("bars 1-16, 17-32.");
    expect(text).toContain("The bass rests in bars 33-38");
    expect(text).toContain("BARS 39-54: the same as 1-16, copied for you");
    expect(text).not.toContain("\n39: ");
  });

  it("names the sections at their bars, and the notes of the other parts", () => {
    const score = lib.importer.ScoreLoader.loadAlphaTex(
      `\\track "Piano" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 e2
       \\section "Verse" :2 (0.6 2.5 2.4 0.3) (3.5 2.4 0.3 1.2) | \\section "Chorus" :8 0.6 0.6 0.6 0.6 0.6 0.6 0.6 0.6
       \\track "Bass" \\staff {tabs} \\instrument 33 \\tuning g2 d2 a1 e1
       :2 0.4 3.3 | :1 0.4`,
      new lib.Settings(),
    );
    const tab = openTab(lib, new lib.exporter.Gp7Exporter().export(score, new lib.Settings()));
    const listing = "[Verse]\n1: [[0,1,0,8],[8,2,3,8]]  with E B G, then C E G\n[Chorus]\n2: [[0,1,0,16]]  with E";
    expect(describeTab(tab)).toContain(`BARS 1-2\n${listing}`);
    expect(describeTab(tab, { bars: [0, 2] })).toBe(listing);
  });

  it("leaves the end of a very long song for later", () => {
    const bars = Array.from({ length: 200 }, (_, i) => TURN.replace("5.4", `${i % 12}.4`).replace("7.3", `${i % 7}.3`));
    const text = describeTab(open(bars.join(" | ")));
    expect(text.length).toBeLessThan(30_000);
    expect(text).toMatch(/print them with --bars \d+-200 when you get there$/);
  });

  it("asks for a part when there is no bass", () => {
    expect(() => open(RIFF, { tuning: "e4 b3 g3 d3 a2 e2", name: "Lead", program: 30 })).toThrow(
      "No bass found. Choose a part with --part:\n  0 Guitar\n  1 Lead",
    );
    expect(() => openTab(lib, new Uint8Array([1, 2, 3]))).toThrow("not a Guitar Pro file");
  });
});

describe("what was written", () => {
  const tab = open(times(RIFF, 4));

  it("takes bars from any number of files, and a number for a bar to repeat", () => {
    const [easy] = drafts(tab, { easy: { 1: [[0, 1, 5, 8]], 2: 1 } }, { easy: { 3: [], 4: 2 } });
    expect(easy.bars).toEqual([[[0, 1, 5, 8]], [[0, 1, 5, 8]], [], [[0, 1, 5, 8]]]);
  });

  it("names every mistake and its file", () => {
    const read = (text: string) => () => readAnswers([{ name: "a.json", text }], 4);
    expect(read('{"easy": {"1": [[0,1,5]]}}')).toThrow("a.json: easy bar 1: must be a list of [slot, string, fret, length]");
    expect(read('{"easy": {"5": []}}')).toThrow("a.json: easy bar 5: the song has bars 1 to 4");
    expect(read('{"simple": {"1": []}}')).toThrow('a.json: "simple" must be one of easy, medium, hard, solo');
    expect(read("{")).toThrow("a.json: ");
    expect(() => answers(tab, { easy: { 1: [] } }, { easy: { 1: [] } })).toThrow("1.json: easy bar 1: written twice");
  });

  it("counts bars that only repeat each other as not written", () => {
    const [easy] = drafts(tab, { easy: { 1: 2, 2: 1, 3: [], 4: [] } });
    expect(easy.bars).toEqual([null, null, [], []]);
  });

  it("copies a passage that repeats, unless its bars are written too", () => {
    const long = open([times(RIFF, 16), times(TURN, 16), times(RIFF, 16)].join(" | "));
    const own = { 1: [[0, 1, 5, 16]] as Bar, 34: [[0, 1, 3, 16]] as Bar };
    const [easy] = drafts(long, { easy: own });
    expect(long.sections[2].same).toBe(0);
    expect([easy.bars[0], easy.bars[32], easy.bars[33], easy.bars[1]]).toEqual([[[0, 1, 5, 16]], [[0, 1, 5, 16]], [[0, 1, 3, 16]], null]);
  });
});

describe("checking", () => {
  const tab = open(times(RIFF, 4));

  it("names broken rules, bars still to write and what comes next", () => {
    const { text, problems, missing } = review(tab, drafts(tab, { easy: { 1: [[1, 1, 5, 2]], 2: [] } }));
    expect(text).toContain("- easy bar 1: a note starts on slot 1");
    expect(text).toContain("Still to write for easy: 3-4");
    expect([problems, missing]).toEqual([1, 2]);
    expect(review(tab, drafts(tab, { easy: { 1: [[0, 1, 5, 2]] } })).text).toContain("Next passage: bars 1-4");
  });

  it("points out a bar that starts on a note the original doesn't have there", () => {
    const bars = { 1: [[0, 1, 4, 16]] as Bar, 2: 1, 3: [[0, 1, 5, 16]] as Bar, 4: 3 };
    const { text, problems } = review(tab, drafts(tab, { easy: bars, solo: bars }));
    expect(problems).toBe(0);
    expect(text).toContain("- easy bar 1 starts on G#, the original has A E G D");
    expect(text).not.toContain("solo bar 1 starts");
    expect(text).toContain("Every bar is written.");
  });
});

describe("writing the file", () => {
  const easyOf = (tab: Tab) => Object.fromEntries(ruleEasy(tab.part).map((bar, i) => [i + 1, bar]));

  it("adds the versions after the parts that were there, and finds them again", () => {
    const tab = open([times(RIFF, 3), ":8{tu 3} 5.4 5.4 5.4 3.4 3.4 3.4 5.4 5.4 5.4 3.4 3.4 3.4"].join(" | "));
    const solo: Bar[] = [[[0, 4, 7, 6], [8, 4, 9, 4]], [[0, 4, 5, 20]], [[4, 3, 7, 1], [5, 3, 9, 1]], [[0, 3, 7, 1], [1, 3, 9, 1], [2, 4, 7, 4]]];
    const { bytes, versions, replaced } = writeTab(lib, tab, drafts(tab, { easy: easyOf(tab), solo: Object.fromEntries(solo.map((b, i) => [i + 1, b])) }));
    const again = openTab(lib, bytes);
    expect(versions).toEqual(["Bass (Easy)", "Bass (Solo)"]);
    expect(replaced).toEqual({});
    expect(again.score.tracks.map((t) => t.name)).toEqual(["Guitar", "Bass", "Bass (Easy)", "Bass (Solo)"]);
    expect(again.bass).toBe(1);
    expect(again.part).toEqual(tab.part);
    expect(again.made).toEqual({ easy: ruleEasy(tab.part), solo });
  });

  it("changes a finished file, bar by bar", () => {
    const first = open(times(RIFF, 4));
    const { bytes } = writeTab(lib, first, drafts(first, { easy: easyOf(first), hard: { 1: first.part.bars[0], 2: 1, 3: 1, 4: 1 } }));
    const tab = openTab(lib, bytes);
    const second = openTab(lib, writeTab(lib, tab, drafts(tab, { easy: { 2: [[0, 1, 0, 16]] } })).bytes);
    const easy = ruleEasy(first.part);
    expect(second.score.tracks).toHaveLength(4);
    expect(second.made).toEqual({ easy: [easy[0], [[0, 1, 0, 16]], easy[2], easy[3]], hard: tab.made.hard });
  });

  it("changes a passage that repeats in both places, but keeps bars that were made to differ", () => {
    const first = open([times(RIFF, 16), times(TURN, 16), times(RIFF, 16)].join(" | "));
    const all = { ...easyOf(first), 34: [[0, 1, 3, 16]] as Bar };
    const tab = openTab(lib, writeTab(lib, first, drafts(first, { easy: all })).bytes);
    const [easy] = drafts(tab, { easy: { 1: [[0, 1, 5, 8]], 2: [[0, 1, 5, 8]] } });
    expect([easy.bars[32], easy.bars[33], easy.left]).toEqual([[[0, 1, 5, 8]], [[0, 1, 3, 16]], [33]]);
    const { text } = review(tab, [easy]);
    expect(text).toContain("Changes in easy: bars 1-2, 33. All its other bars stay as they were.");
    expect(text).toContain("  34 too: the original repeats itself there, but this version didn't.");
    expect(describeTab(tab)).toContain("Versions it already has: easy.");
  });

  it("works on a part that is not a bass by name or sound", () => {
    const tab = openTab(lib, fileOf(RIFF, { name: "Low guitar", program: 25 }), 1);
    const { bytes } = writeTab(lib, tab, drafts(tab, { easy: easyOf(tab) }));
    expect(openTab(lib, bytes, 1).made.easy).toEqual(ruleEasy(tab.part));
  });
});

describe("the command line", () => {
  const files = () => ({ "a.gp": fileOf(times(RIFF, 2)), "w/1.json": '{"easy": {"1": [[0,1,5,8],[8,1,3,8]], "2": 1}}' });

  it("goes from the tab to a finished file", () => {
    const all: Record<string, Uint8Array | string> = files();
    const sh = shell(all);
    expect(sh("read", "a.gp", "--levels", "easy").text).toContain("THE VERSION\n- easy");
    expect(sh("read", "a.gp", "--bars", "2").text).toMatch(/^2: \[\[0,1,5,2\].*\]  with E$/);
    expect(sh("check", "a.gp", "w").ok).toBe(true);
    expect(sh("write", "a.gp", "w")).toMatchObject({ ok: true, text: expect.stringContaining("Wrote a (versions).gp") });
    expect(sh("read", "a (versions).gp", "--version", "easy").text).toBe("1: [[0,1,5,8],[8,1,3,8]]  with E\n2: [[0,1,5,8],[8,1,3,8]]  with E");
  });

  it("writes a tempo once that an old file gave twice", () => {
    const score = song(":4 5.4 5.4 5.4 5.4");
    score.masterBars[0].tempoAutomations.push(score.masterBars[0].tempoAutomations[0]);
    const tab = openTab(lib, new lib.exporter.Gp7Exporter().export(score, new lib.Settings()));
    expect(tab.score.masterBars[0].tempoAutomations).toHaveLength(2);
    const { bytes } = writeTab(lib, tab, drafts(tab, { hard: { 1: [[0, 1, 5, 16]] } }));
    const again = openTab(lib, bytes);
    expect(again.score.masterBars[0].tempoAutomations.map((tempo) => tempo.value)).toEqual([120]);
  });

  it("never writes over the tab it was given", () => {
    const all: Record<string, Uint8Array | string> = { ...files(), "n/1.json": '{"easy": {"2": [[0,1,3,16]]}}' };
    const sh = shell(all);
    sh("write", "a.gp", "w");
    expect(sh("write", "a (versions).gp", "n").text).toContain("Wrote a (versions 2).gp");
    expect(sh("write", "a (versions 2).gp", "n").text).toContain("Wrote a (versions 3).gp");
    expect(sh("write", "a.gp", "w", "./a.gp")).toEqual({ ok: false, text: "That is the tab itself. Give the new file a name of its own." });
  });

  it("writes nothing that is unfinished, unless plain bars may stand in", () => {
    const all: Record<string, Uint8Array | string> = { ...files(), "w/1.json": '{"easy": {"1": [[1,1,5,2]]}}' };
    const sh = shell(all);
    expect(sh("write", "a.gp", "w", "b.gp")).toMatchObject({ ok: false, text: expect.stringContaining("Not written yet.") });
    expect(all["b.gp"]).toBeUndefined();
    expect(sh("write", "a.gp", "w", "b.gp", "--replace").text).toContain("A plain bar stands in for: easy 1-2");
    expect(all["b.gp"]).toBeInstanceOf(Uint8Array);
  });

  it("answers a wrong command with how it is used", () => {
    const sh = shell(files());
    for (const args of [[], ["read"], ["write", "a.gp"], ["sing", "a.gp"]]) expect(sh(...args)).toMatchObject({ ok: false, text: expect.stringContaining("read  <tab>") });
    expect(sh("read", "a.gp", "--levels", "simple").text).toBe(`Versions are ${LEVELS.join(", ")}.`);
    expect(sh("read", "a.gp", "--bars", "x").text).toContain("--bars takes bars like 17-32");
    expect(sh("read", "a.gp", "--version", "solo").text).toBe("This file has no solo version yet.");
  });
});

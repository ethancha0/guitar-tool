import { describe, expect, it } from "vitest";
import { oneAtATime, partKey, placeNotes, type Bar, type Grid, type Level, type SongVersions } from "./bars";
import { existingPart, fileTracks, findSongBass, partOfLevel, trackOfPart, versionsIn } from "./parts";
import { readBass } from "./readBass";
import { lib, song } from "./testSong";
import { addVersions, layOut, toBeats } from "./writeVersions";

const settings = new lib.Settings();
const NOTE = ":1 3.4";

function versionsFor(score: ReturnType<typeof song>, levels: SongVersions["levels"], track = 1): SongVersions {
  return { v: 1, madeAt: 1, track, part: partKey(readBass(score, track)!), levels, replaced: {}, usd: null };
}

/** The same bars on the timeline, whatever grid each was read on. */
const timeline = (bars: Bar[], grids: Grid[]) =>
  placeNotes(bars, grids).map(({ start, end, string, fret }) => [
    Math.round(start * 12),
    Math.round(end * 12),
    string,
    fret,
  ]);

/** Repeatable random numbers. */
function randomFrom(seed: number) {
  let x = seed;
  return (below: number) => {
    x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    return ((x >>> 0) % 1000003) % below;
  };
}

/** Random bars in which every beat is either in sixteenths or in triplets. */
function randomBars(grids: Grid[], random: (below: number) => number): Bar[] {
  const bars = grids.map((grid) => {
    const bar: Bar = [];
    const per = grid.perQuarter;
    for (let quarter = 0; quarter * per < grid.slots; quarter++) {
      const step = per === 12 ? [3, 4][random(2)] : 1;
      for (let slot = quarter * per; slot < Math.min(grid.slots, (quarter + 1) * per); slot += step) {
        if (random(5) < 2) bar.push([slot, 1 + random(4), random(15), step * (1 + random(per * 2))]);
      }
    }
    return bar;
  });
  // End every note on a place its beat can show.
  return oneAtATime(bars, grids).map((bar, i) =>
    bar.map(([slot, string, fret, length], k): Bar[number] => {
      const next = bar[k + 1]?.[0] ?? grids[i].slots;
      const per = grids[i].perQuarter;
      const end = Math.min(next, per === 12 ? Math.ceil((slot + length) / 12) * 12 : slot + length);
      return [slot, string, fret, end - slot];
    }),
  );
}

describe("addVersions", () => {
  it("adds the versions after the parts of the file, which stay as they were", () => {
    const score = song(`${NOTE} | ${NOTE}`);
    const before = JSON.stringify(readBass(score, 1));
    const bar: Bar = [[0, 1, 5, 4]];
    expect(addVersions(lib, score, versionsFor(score, { easy: [bar, bar], hard: [bar, []] }), settings)).toBe(true);
    expect(score.tracks.map((t) => t.name)).toEqual(["Guitar", "Bass", "Easy bass", "Hard bass"]);
    expect(fileTracks(score).map((t) => t.name)).toEqual(["Guitar", "Bass"]);
    expect(versionsIn(score)).toEqual(["easy", "hard"]);
    expect(JSON.stringify(readBass(score, 1))).toBe(before);
    expect(score.tracks[2].staves[0].tuning).toEqual([43, 38, 33, 28]);
  });

  it("finds versions by a number that does not depend on which exist", () => {
    const score = song(NOTE);
    addVersions(lib, score, versionsFor(score, { easy: [[]], solo: [[]] }), settings);
    expect(trackOfPart(score, 1)).toBe(1);
    expect(trackOfPart(score, partOfLevel("easy"))).toBe(2);
    expect(trackOfPart(score, partOfLevel("solo"))).toBe(3);
    // Not made: the bass itself. Not a part of the file: nothing.
    expect(trackOfPart(score, partOfLevel("hard"))).toBe(1);
    expect(trackOfPart(score, 2)).toBeNull();
    expect(["easy", "hard"].map((level) => existingPart(score, partOfLevel(level as Level)))).toEqual([1000, 1]);
    expect([existingPart(score, 0), existingPart(score, 2)]).toEqual([0, null]);
  });

  it("never takes a version for the song's own bass", () => {
    // Nothing says that this part is a bass, but its versions are called one.
    const score = song(NOTE, { name: "Track 2", program: 26 });
    addVersions(lib, score, versionsFor(score, { easy: [[]] }), settings);
    expect(findSongBass(score)?.track).toBe(1);
    expect(trackOfPart(score, partOfLevel("solo"))).toBe(1);
  });

  it("takes the versions out again", () => {
    const score = song(NOTE);
    addVersions(lib, score, versionsFor(score, { easy: [[]] }), settings);
    expect(addVersions(lib, score, null, settings)).toBe(false);
    expect(score.tracks.map((t) => t.name)).toEqual(["Guitar", "Bass"]);
    expect(versionsIn(score)).toEqual([]);
  });

  it("leaves out versions made from another tab", () => {
    const score = song(NOTE);
    const versions = versionsFor(song(":1 5.4"), { easy: [[]] });
    expect(addVersions(lib, score, versions, settings)).toBe(false);
    expect(score.tracks).toHaveLength(2);
  });

  it("replaces the versions when they are made again", () => {
    const score = song(NOTE);
    addVersions(lib, score, versionsFor(score, { easy: [[]], hard: [[]] }), settings);
    addVersions(lib, score, versionsFor(score, { easy: [[[0, 1, 5, 16]]] }), settings);
    expect(score.tracks.map((t) => t.name)).toEqual(["Guitar", "Bass", "Easy bass"]);
    expect(readBass(score, 2)!.bars).toEqual([[[0, 1, 5, 16]]]);
  });

  it("never repeats an id, even when another song was read in between", () => {
    const score = song(`${NOTE} | :8 3.4 3.4 3.4 3.4 3.4 3.4 3.4 3.4`);
    song(NOTE);
    addVersions(lib, score, versionsFor(score, { easy: [[[0, 1, 5, 4]], []], hard: [[], [[4, 2, 5, 2]]] }), settings);
    const beats = score.tracks.flatMap((t) => t.staves[0].bars.flatMap((b) => b.voices.flatMap((v) => v.beats)));
    expect(new Set(beats.map((b) => b.id)).size).toBe(beats.length);
    const notes = beats.flatMap((b) => b.notes);
    expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length);
  });

  it("writes any bar so that it reads back the same and fills its bar", () => {
    const bars = [
      ":16 3.4 3.4 3.4 3.4 :4 3.4 3.4 3.4",
      ":8 {tu 3} 3.4 3.4 3.4 3.4 3.4 3.4 3.4 3.4 3.4 3.4 3.4 3.4",
      ":16 3.4 3.4 3.4 3.4 :8 3.4{tu 3} 5.4{tu 3} 7.4{tu 3} :4 3.4 3.4",
      "\\ts 6 8 :8 3.4 3.4 3.4 5.4 5.4 5.4",
      "\\ts 3 4 :4 3.4 3.4 3.4",
      "\\ts 7 8 :8 3.4 3.4 3.4 3.4 3.4 3.4 3.4",
      "\\ts 4 4 :1 3.4",
    ];
    const text = [...bars, ...bars].join(" | ");
    for (let seed = 1; seed <= 60; seed++) {
      const score = song(text);
      const { grids } = readBass(score, 1)!;
      expect(grids.map((g) => g.perQuarter).slice(0, 7)).toEqual([4, 3, 12, 4, 4, 4, 4]);
      const made = randomBars(grids, randomFrom(seed));
      addVersions(lib, score, versionsFor(score, { solo: made }), settings);
      const back = readBass(score, 2)!;
      expect(timeline(back.bars, back.grids)).toEqual(timeline(made, grids));
      score.masterBars.forEach((master, i) => {
        expect(score.tracks[2].staves[0].bars[i].calculateDuration()).toBe(master.calculateDuration());
      });
    }
  });
});

describe("written rhythm", () => {
  const FOUR: Grid = { slots: 16, beat: 4, perQuarter: 4 };
  const show = (bar: Bar, grid = FOUR, held: Parameters<typeof layOut>[2] = null) =>
    toBeats(layOut(bar, grid, held).spans, grid).map(
      (b) => `${b.note ? b.note.fret : "r"}/${b.value}${b.dotted ? "." : ""}${b.triplet ? "t" : ""}${b.tied ? "~" : ""}`,
    );

  it("keeps long notes whole and fills gaps with rests", () => {
    expect(show([[0, 1, 3, 16]])).toEqual(["3/1"]);
    expect(show([[0, 1, 3, 8], [12, 1, 5, 4]])).toEqual(["3/2", "r/4", "5/4"]);
    expect(show([])).toEqual(["r/1"]);
  });

  it("lets a quarter cross a beat but not the middle of the bar", () => {
    expect(show([[0, 1, 3, 2], [2, 1, 5, 4], [6, 1, 7, 4]])).toEqual(["3/8", "5/4", "7/8", "7/8~", "r/8", "r/4"]);
  });

  it("writes a dotted quarter whole inside each half of the bar", () => {
    expect(show([[0, 1, 3, 6], [6, 1, 5, 2], [8, 1, 7, 8]])).toEqual(["3/4.", "5/8", "7/2"]);
    expect(show([[0, 1, 3, 2], [2, 1, 5, 6], [8, 1, 7, 8]])).toEqual(["3/8", "5/4.", "7/2"]);
    expect(show([[0, 1, 3, 4], [4, 1, 5, 6], [10, 1, 7, 6]])).toEqual(["3/4", "5/4", "5/8~", "7/4."]);
    expect(show([[4, 1, 3, 6]], { slots: 12, beat: 4, perQuarter: 4 })).toEqual(["r/4", "3/4", "3/8~", "r/8"]);
  });

  it("writes triplets as triplets", () => {
    const grid = { slots: 12, beat: 3, perQuarter: 3 };
    expect(show([[0, 1, 3, 1], [1, 1, 5, 2], [3, 1, 7, 9]], grid)).toEqual(["3/8t", "5/4t", "7/4", "7/2~"]);
  });

  it("ties a held note into the next bar", () => {
    const first = layOut([[12, 2, 3, 8]], FOUR, null);
    expect(first.held).toEqual({ string: 2, fret: 3, left: 1 });
    expect(show([[8, 1, 0, 8]], FOUR, first.held)).toEqual(["3/4~", "r/4", "0/2"]);
  });

  it("rounds a beat that mixes sixteenths and triplets instead of failing", () => {
    const grid = { slots: 48, beat: 12, perQuarter: 12 };
    expect(show([[0, 1, 1, 3], [3, 1, 2, 5], [8, 1, 3, 4]], grid)).toEqual(["1/16", "2/8", "3/16", "r/4", "r/2"]);
    // Nothing to round here: these are sixteenth triplets.
    expect(show([[0, 1, 1, 4], [4, 1, 2, 6], [10, 1, 3, 2]], grid)).toEqual(["1/8t", "2/8.t", "3/16t", "r/4", "r/2"]);
  });
});

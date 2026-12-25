import type * as AlphaTab from "@coderline/alphatab";
import { describe, expect, it, vi } from "vitest";
import { partKey, type SongVersions } from "./bars";
import { partOfLevel, trackOfPart } from "./parts";
import { changeVersions } from "./playerVersions";
import { readBass } from "./readBass";
import { lib, song } from "./testSong";

const settings = new lib.Settings();
type Lookup = AlphaTab.midi.MidiTickLookup;

/** The lookup alphaTab has once it has loaded this score. */
function lookupFor(score: AlphaTab.model.Score): Lookup {
  const { AlphaSynthMidiFileHandler, MidiFile, MidiFileGenerator } = lib.midi;
  const generator = new MidiFileGenerator(score, settings, new AlphaSynthMidiFileHandler(new MidiFile()));
  generator.generate();
  return generator.tickLookup;
}

function open() {
  const score = song(":1 3.4 | :1 5.4");
  const versions: SongVersions = {
    v: 1,
    madeAt: 1,
    track: 1,
    part: partKey(readBass(score, 1)!),
    levels: { easy: [[[0, 1, 3, 4], [4, 1, 3, 4], [8, 1, 3, 8]], [[0, 1, 5, 16]]] },
    replaced: {},
    usd: null,
  };
  return { score, versions };
}

/** The fret under the cursor when this part is shown. */
function fretAt(score: AlphaTab.model.Score, lookup: Lookup, part: number, tick: number) {
  return lookup.findBeat(new Set([trackOfPart(score, part)!]), tick)?.beat.notes[0].fret;
}

describe("changeVersions", () => {
  it("lets the cursor find the notes of a version, without loading the song again", () => {
    const { score, versions } = open();
    const range = Object.assign(new lib.synth.PlaybackRange(), { startTick: 0, endTick: 7680 });
    const api = {
      score,
      settings,
      _tickCache: lookupFor(score),
      get tickCache() {
        return this._tickCache;
      },
      loadMidiForScore: vi.fn(),
    };
    api._tickCache.playbackRange = range;
    changeVersions(lib, api, versions);
    const easy = partOfLevel("easy");
    expect(fretAt(score, api.tickCache, easy, 960)).toBe(3);
    expect(fretAt(score, api.tickCache, easy, 4 * 960)).toBe(5);
    // Bars start where they did, and the loop is kept.
    expect(api.tickCache.masterBars.map((b) => b.start)).toEqual([0, 3840]);
    expect(api.tickCache.playbackRange).toBe(range);
    expect(api.loadMidiForScore).not.toHaveBeenCalled();
  });

  it("loads the song again when the lookup can't be put in place", () => {
    const { score, versions } = open();
    const old = lookupFor(score);
    const api = { score, settings, tickCache: old, loadMidiForScore: vi.fn() };
    changeVersions(lib, api, versions);
    expect(api.loadMidiForScore).toHaveBeenCalledTimes(1);
  });

  it("does nothing more than add them before the song has loaded", () => {
    const { score, versions } = open();
    const api = { score, settings, tickCache: null, loadMidiForScore: vi.fn() };
    changeVersions(lib, api, versions);
    expect(score.tracks).toHaveLength(3);
    expect(api.loadMidiForScore).not.toHaveBeenCalled();
  });
});

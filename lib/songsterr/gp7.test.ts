/**
 * The repeat, ending and grace note cases follow songsterr-downloader's own tests
 * (MIT, see LICENSE-songsterr-downloader.txt). They are checked by reading the file
 * back with alphaTab, which is how the player and the aligner read it.
 */
import * as alphaTab from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { convertRevisionToGp7 } from "./gp7";
import type {
  SongsterrBeatPayload,
  SongsterrMeasurePayload,
  SongsterrPart,
} from "./revision";

const { GraceType } = alphaTab.model;
const QUARTER_TICKS = 960;
const BASS = 33;

function quarter(fret = 3): SongsterrBeatPayload {
  return { notes: [{ fret, string: 3 }], duration: [1, 4], type: 4 };
}

function grace(graceNote: string): SongsterrBeatPayload {
  return { notes: [{ fret: 5, string: 3 }], duration: [1, 32], type: 32, graceNote };
}

function measure(
  fields: Partial<SongsterrMeasurePayload> = {},
  beats: SongsterrBeatPayload[] = [quarter(), quarter(), quarter(), quarter()],
): SongsterrMeasurePayload {
  return { signature: [4, 4], voices: [{ beats }], ...fields };
}

function part(measures: SongsterrMeasurePayload[], partId = 0): SongsterrPart {
  return {
    trackMeta: { partId, instrumentId: BASS, name: "Bass", tuning: [43, 38, 33, 28] },
    payload: { measures },
  };
}

/** Converts, then reads the file back as the player does. */
function convert(...parts: SongsterrPart[]) {
  const { data, warnings } = convertRevisionToGp7({
    meta: {
      songId: 1,
      revisionId: 1,
      image: "image",
      title: "Song",
      artist: "Artist",
      tracks: parts.map((p) => p.trackMeta),
    },
    parts,
  });
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, settings);
  return { score, warnings };
}

/** The bars in the order they are played, counted from 0. */
function playedBars(score: alphaTab.model.Score): number[] {
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    new alphaTab.Settings(),
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  generator.generate();
  return generator.tickLookup.masterBars.map((bar) => bar.masterBar.index);
}

describe("repeats and endings", () => {
  it("plays a repeated section as often as Songsterr says", () => {
    const { score } = convert(
      part([measure(), measure({ repeatStart: true }), measure({ repeat: 3 }), measure()]),
    );

    expect(score.masterBars.map((bar) => bar.isRepeatStart)).toEqual([false, true, false, false]);
    expect(score.masterBars.map((bar) => bar.repeatCount)).toEqual([0, 0, 3, 0]);
    expect(playedBars(score)).toEqual([0, 1, 2, 1, 2, 1, 2, 3]);
  });

  it("repeats a single bar that starts and ends the repeat", () => {
    const { score } = convert(part([measure({ repeatStart: true, repeat: 2 }), measure()]));

    expect(playedBars(score)).toEqual([0, 0, 1]);
  });

  it("plays each ending on its own time round", () => {
    const { score } = convert(
      part([
        measure({ repeatStart: true }),
        measure({ alternateEnding: [1], repeat: 2 }),
        measure({ alternateEnding: [2] }),
        measure(),
      ]),
    );

    expect(score.masterBars.map((bar) => bar.alternateEndings)).toEqual([0, 0b01, 0b10, 0]);
    expect(playedBars(score)).toEqual([0, 1, 0, 2, 3]);
  });

  it("shares one ending between several times round", () => {
    const { score } = convert(
      part([
        measure({ repeatStart: true }),
        measure({ alternateEnding: [1, 2], repeat: 3 }),
        measure({ alternateEnding: [3] }),
      ]),
    );

    expect(score.masterBars[1].alternateEndings).toBe(0b011);
    expect(playedBars(score)).toEqual([0, 1, 0, 1, 0, 2]);
  });

  // alphaTab counts the times round at each closing bar by itself. It played the first
  // ending again before it got to the second.
  describe("more than one ending with a closing bar", () => {
    const start = measure({ repeatStart: true });
    const ending = (times: number[], repeat?: number) =>
      measure({ alternateEnding: times, ...(repeat && { repeat }) });
    const order = (...measures: SongsterrMeasurePayload[]) =>
      playedBars(convert(part(measures)).score).join(" ");

    it.each([
      [2, 2],
      [3, 3],
      [2, 3],
    ])("plays three endings in turn, closed with ×%d and ×%d", (a, b) => {
      expect(order(start, ending([1], a), ending([2], b), ending([3]), measure())).toBe(
        "0 1 0 2 0 3 4",
      );
    });

    it("plays four endings in turn", () => {
      const four = [ending([1], 4), ending([2], 4), ending([3], 4), ending([4])];
      expect(order(start, ...four, measure())).toBe("0 1 0 2 0 3 0 4 5");
    });

    it.each([2, 4])("goes back and forth between two endings, closed with ×%d", (times) => {
      const two = [ending([1, 3], times), ending([2, 4], times)];
      expect(order(start, ...two, measure())).toBe("0 1 0 2 0 1 0 2 3");
    });

    it("goes on after the last one when nothing is marked behind it", () => {
      expect(order(start, ending([1], 2), ending([2], 2), measure())).toBe("0 1 0 2 3");
      // Closed for a third time round, which has no ending of its own.
      expect(order(start, ending([1], 2), ending([2], 3), measure())).toBe("0 1 0 2 0 3");
    });

    it("takes endings of more than one bar, marked on each bar or only the first", () => {
      for (const rest of [undefined, "marked"]) {
        const long = (time: number, repeat?: number) => [
          measure({ alternateEnding: [time] }),
          measure({ ...(rest && { alternateEnding: [time] }), ...(repeat && { repeat }) }),
        ];
        expect(order(start, ...long(1, 2), ...long(2, 2), ...long(3), measure())).toBe(
          "0 1 2 0 3 4 0 5 6 7",
        );
      }
    });

    it("keeps one such section apart from the next", () => {
      const section = [start, ending([1], 2), ending([2], 2), ending([3])];
      expect(order(...section, ...section, measure())).toBe(
        "0 1 0 2 0 3 4 5 4 6 4 7 8",
      );
    });

    it("leaves closing bars outside endings to alphaTab", () => {
      const { score } = convert(
        part([start, measure({ repeat: 2 }), measure({ repeat: 2 }), measure()]),
      );
      expect(score.masterBars.map((bar) => bar.repeatCount)).toEqual([0, 2, 2, 0]);
    });
  });

  it("keeps a double bar line", () => {
    const { score } = convert(part([measure(), measure({ doubleBarline: true }), measure()]));

    expect(score.masterBars.map((bar) => bar.isDoubleBar)).toEqual([false, true, false]);
  });
});

describe("grace notes", () => {
  it.each([
    ["beforeBeat", GraceType.BeforeBeat],
    ["onBeat", GraceType.OnBeat],
  ])("reads %s, and gives it no time of its own in the bar", (name, type) => {
    const { score, warnings } = convert(
      part([
        measure(),
        measure({}, [grace(name), quarter(), quarter(), grace(name), quarter(), quarter()]),
      ]),
    );

    const { beats } = score.tracks[0].staves[0].bars[1].voices[0];
    expect(beats.map((beat) => beat.graceType)).toEqual([
      type,
      GraceType.None,
      GraceType.None,
      type,
      GraceType.None,
      GraceType.None,
    ]);
    const written = beats.filter((beat) => beat.graceType === GraceType.None);
    expect(written.map((beat) => beat.displayStart)).toEqual([0, 1, 2, 3].map((n) => n * QUARTER_TICKS));
    expect(warnings).toEqual([]);
  });
});

describe("bars that don't add up", () => {
  it("names the track and the bars, too long or too short", () => {
    const fine = part([measure(), measure(), measure()], 4);
    const wrong = part(
      [
        measure({}, [quarter(), quarter(), quarter(), quarter(), quarter()]),
        measure(),
        measure({}, [quarter(), quarter()]),
      ],
      6,
    );

    expect(convert(fine, wrong).warnings).toEqual([
      expect.objectContaining({ code: "bar_length", partId: 6, bars: [1, 3] }),
    ]);
  });

  it("accepts tuplets, rests, other time signatures and a track that stops early", () => {
    const eighthTriplet: SongsterrBeatPayload = {
      notes: [{ fret: 3, string: 3 }],
      duration: [1, 12],
      type: 8,
      tuplet: 3,
    };
    const septuplet: SongsterrBeatPayload = {
      notes: [{ fret: 3, string: 3 }],
      duration: [1, 28],
      type: 16,
      tuplet: 7,
    };
    const rest: SongsterrBeatPayload = { rest: true, duration: [1, 4], type: 4 };
    const long = part([
      measure({}, [eighthTriplet, eighthTriplet, eighthTriplet, rest, quarter(), quarter()]),
      measure({}, [...Array(7).fill(septuplet), quarter(), quarter(), quarter()]),
      measure({ signature: [6, 8] }, [
        { ...quarter(), dots: 1, duration: [3, 8] },
        { ...quarter(), dots: 1, duration: [3, 8] },
      ]),
      { signature: [3, 4], voices: [{ rest: true }] },
    ]);
    const short = part([measure()], 1);

    expect(convert(long, short).warnings).toEqual([]);
  });
});

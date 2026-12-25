/**
 * Songsterr's repeats, endings and grace notes on tabs nobody wrote a test for: 400 made up by
 * dice. What should be played is worked out here, from what `repeat` ("times in all") and
 * `alternateEnding` ("the times round it is played on") are said to mean. Whether Songsterr
 * means that too can't be seen from here.
 */
import * as alphaTab from "@coderline/alphatab";
import { expect, it } from "vitest";
import { convertRevisionToGp7 } from "@/lib/songsterr/gp7";
import type { SongsterrBeatPayload, SongsterrMeasurePayload } from "@/lib/songsterr/revision";

function dice(seed: number) {
  let s = seed + 1;
  return (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff), Math.floor((s / 0x80000000) * n));
}

const RHYTHMS: [[number, number], number, object?][][] = [
  [[[1, 4], 4], [[1, 4], 4], [[1, 4], 4], [[1, 4], 4]],
  [[[3, 8], 4, { dots: 1 }], [[1, 8], 8], [[1, 16], 16], [[1, 16], 16], [[1, 8], 8], [[1, 4], 4]],
  [[[1, 12], 8, { tuplet: 3 }], [[1, 12], 8, { tuplet: 3 }], [[1, 12], 8, { tuplet: 3 }], [[1, 4], 4], [[1, 2], 2]],
  [[[3, 16], 8, { dots: 1 }], [[1, 16], 16], [[1, 4], 4], [[1, 24], 16, { tuplet: 6 }], [[1, 24], 16, { tuplet: 6 }], [[1, 24], 16, { tuplet: 6 }], [[1, 24], 16, { tuplet: 6 }], [[1, 24], 16, { tuplet: 6 }], [[1, 24], 16, { tuplet: 6 }], [[1, 4], 4]],
];

function makeTab(seed: number, graces: string | null) {
  const roll = dice(seed);
  const measures: SongsterrMeasurePayload[] = [];
  const order: number[] = [];
  /** Start of every written note in whole notes from its bar's start, by bar. */
  const starts: number[][] = [];
  const bar = (more: Partial<SongsterrMeasurePayload> = {}) => {
    const beats: SongsterrBeatPayload[] = [];
    const at: number[] = [];
    let t = 0;
    for (const [duration, type, extra] of RHYTHMS[roll(RHYTHMS.length)]) {
      const fret = roll(12);
      const graced = roll(5) === 0 && t > 0;
      if (graces && graced) beats.push({ notes: [{ fret: 2, string: 2 }], duration: [1, 32], type: 32, graceNote: graces });
      beats.push({ notes: [{ fret, string: 3 }], duration, type, ...extra });
      at.push(t);
      t += duration[0] / duration[1];
    }
    starts.push(at);
    measures.push({ signature: [4, 4], voices: [{ beats }], ...more });
    return measures.length - 1;
  };
  for (let s = 0; s < 4; s++) {
    for (let i = roll(3); i > 0; i--) order.push(bar());
    const kind = roll(4);
    if (kind === 0) {
      const n = 1 + roll(3), times = 2 + roll(3);
      const at = Array.from({ length: n }, (_, i) => bar({ ...(i === 0 && { repeatStart: true }), ...(i === n - 1 && { repeat: times }) }));
      for (let k = 0; k < times; k++) order.push(...at);
    } else if (kind < 3) {
      const body = Array.from({ length: 1 + roll(3) }, (_, i) => bar({ ...(i === 0 && { repeatStart: true }) }));
      // The times round are shared out among the endings; the last one has no closing bar.
      const count = 2 + roll(3);
      const shared = kind === 2 && count > 2;
      const lists = shared ? [Array.from({ length: count - 1 }, (_, i) => i + 1), [count]] : Array.from({ length: count }, (_, i) => [i + 1]);
      const endings = lists.map((times, e) => {
        const len = 1 + roll(2);
        return Array.from({ length: len }, (_, i) => bar({ alternateEnding: times, ...(i === len - 1 && e < lists.length - 1 && { repeat: count }) }));
      });
      for (let k = 1; k <= count; k++) order.push(...body, ...endings[lists.findIndex((l) => l.includes(k))]);
      order.push(bar());
    }
  }
  if (!measures.length) order.push(bar());
  return { measures, order, starts };
}

function read(measures: SongsterrMeasurePayload[]) {
  const track = { partId: 0, instrumentId: 33, name: "Bass", tuning: [43, 38, 33, 28] };
  const { data, warnings } = convertRevisionToGp7({
    meta: { songId: 1, revisionId: 1, image: "i", title: "S", artist: "A", tracks: [track] },
    parts: [{ trackMeta: track, payload: { measures } }],
  });
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, settings);
  const midi = new alphaTab.midi.MidiFile();
  const g = new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi));
  g.generate();
  const bars = g.tickLookup.masterBars.map((b) => ({ index: b.masterBar.index, start: b.start }));
  const ons = midi.events.filter((e): e is alphaTab.midi.NoteOnEvent => e instanceof alphaTab.midi.NoteOnEvent).map((e) => e.tick);
  return { bars, ons: new Set(ons), warnings };
}

const SEEDS = Array.from({ length: 400 }, (_, i) => i);

it("plays the bars in the right order", () => {
  const wrong = SEEDS.filter((seed) => {
    const { measures, order } = makeTab(seed, null);
    return read(measures).bars.map((b) => b.index).join() !== order.join();
  });
  expect(wrong).toEqual([]);
});

it.each([null, "beforeBeat", "onBeat"])("sounds every written note where it is written (grace notes: %s)", (graces) => {
  let late = 0, notes = 0, warned = 0;
  const off: number[] = [];
  for (const seed of SEEDS.slice(0, 150)) {
    const { measures, starts } = makeTab(seed, graces);
    const { bars, ons, warnings } = read(measures);
    warned += warnings.length;
    for (const { index, start } of bars)
      for (const at of starts[index]) {
        const tick = start + at * 3840;
        notes++;
        const near = Math.min(...[...ons].map((t) => Math.abs(t - tick)));
        if (near > 2) { late++; off.push(near); }
      }
  }
  console.log(`grace ${graces}: ${notes} notes, ${late} elsewhere (ticks: ${[...new Set(off)].slice(0, 8)}), ${warned} warnings`);
  expect(late).toBe(0);
});

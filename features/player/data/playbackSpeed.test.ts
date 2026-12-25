import * as alphaTab from "@coderline/alphatab";
import { expect, it } from "vitest";
import { tabTimeSec } from "./playbackSpeed";

/** alphaTab's own player, with bars of four beats at 60 bpm. */
function player(bars: number) {
  const settings = new alphaTab.Settings();
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(`\\tempo 60 . ${"3.3.4*4 | ".repeat(bars)}`, settings);
  const midi = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi);
  new alphaTab.midi.MidiFileGenerator(importer.readScore(), settings, handler).generate();
  const event = { on: () => () => {}, off: () => {}, trigger: () => {} };
  const output = {
    sampleRate: 44100,
    open: () => {},
    play: () => {},
    pause: () => {},
    destroy: () => {},
    addSamples: () => {},
    resetSamples: () => {},
    activate: () => {},
    enumerateOutputDevices: async () => [],
    setOutputDevice: async () => {},
    getOutputDevice: async () => null,
    ready: event,
    samplesPlayed: event,
    sampleRequest: event,
  };
  const synth = new alphaTab.synth.AlphaSynth(output as never, 500);
  synth.loadMidiFile(midi);
  return synth;
}

// The count-in took alphaTab's position for the tab's, and counted a slowed song in off the beat.
it.each([1, 0.75, 0.5])("knows the place in the tab at speed %f", (speed) => {
  const synth = player(6);
  synth.playbackSpeed = speed;
  synth.tickPosition = 5 * 4 * 960;
  expect(synth.timePosition / 1000).toBeCloseTo(20 / speed, 3);
  expect(tabTimeSec(synth)).toBeCloseTo(20, 3);
});

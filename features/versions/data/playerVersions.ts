/** Versions in a tab that is already open in the player. */

import type * as AlphaTab from "@coderline/alphatab";
import type { SongVersions } from "./bars";
import { addVersions, type AlphaTabLib } from "./writeVersions";

/**
 * Changes which versions an open player has, without disturbing the song.
 *
 * The cursor finds its beat through a lookup alphaTab builds along with the
 * MIDI, so new parts need a new lookup. `api.loadMidiForScore()` would build
 * it, but it also stops playback and goes back to the start.
 */
export function changeVersions(
  lib: AlphaTabLib,
  api: Pick<AlphaTab.AlphaTabApi, "score" | "settings" | "tickCache" | "loadMidiForScore">,
  versions: SongVersions | null,
): void {
  const { score, settings } = api;
  if (!score) return;
  addVersions(lib, score, versions, settings);
  const before = api.tickCache;
  if (!before) return;

  const { AlphaSynthMidiFileHandler, MidiFile, MidiFileGenerator } = lib.midi;
  const generator = new MidiFileGenerator(score, settings, new AlphaSynthMidiFileHandler(new MidiFile()));
  // As `loadMidiForScore` sets it up.
  generator.applyTranspositionPitches = false;
  generator.generate();
  const lookup = generator.tickLookup;
  lookup.multiBarRestInfo = before.multiBarRestInfo;
  lookup.playbackRange = before.playbackRange;
  (api as unknown as { _tickCache: unknown })._tickCache = lookup;
  // The field is private: if an update of alphaTab moves it, take the slow way.
  if (api.tickCache !== lookup) api.loadMidiForScore();
}

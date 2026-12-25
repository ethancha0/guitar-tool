/**
 * Which part of a song is which.
 *
 * The rest of the app names a part by its index in the file: recordings are
 * kept by it, and so is the part last looked at. Versions are not in the file,
 * so they get numbers of their own, far above any real part. Easy is always
 * 1000, whichever other versions the song has.
 */

import type * as AlphaTab from "@coderline/alphatab";
import { LEVELS, LEVEL_NAMES, type BassPart, type Level } from "./bars";
import { findBassPart, readBass } from "./readBass";

type Score = AlphaTab.model.Score;
type Track = AlphaTab.model.Track;

const FIRST = 1000;

export const partOfLevel = (level: Level): number => FIRST + LEVELS.indexOf(level);

/** The version a part number stands for, or null for a part of the file. */
export const levelOfPart = (part: number): Level | null => LEVELS[part - FIRST] ?? null;

/** What a version is called among the parts of a song. */
export const PART_NAMES: Record<Level, string> = {
  easy: "Easy bass",
  medium: "Medium bass",
  hard: "Hard bass",
  solo: "Bass solo",
};

/** The song's title, saying which version of it is played. */
export const versionTitle = (title: string, level: Level | null | undefined): string =>
  level ? `${title} (${LEVEL_NAMES[level]})` : title;

/** Where the versions sit among the tracks of a loaded score. Kept by `addVersions`. */
export const versionTracks = new WeakMap<Score, ReadonlyMap<Level, number>>();

/** The versions a loaded score has. */
export const versionsIn = (score: Score): Level[] => [...(versionTracks.get(score)?.keys() ?? [])];

/** The tracks that come from the file, without the versions. */
export const fileTracks = (score: Score): Track[] =>
  score.tracks.slice(0, score.tracks.length - versionsIn(score).length);

/**
 * The index in `score.tracks` of a part number, or null when there is no such
 * part. A version that is gone gives the bass it would have been made from.
 */
export function trackOfPart(score: Score, part: number): number | null {
  const level = levelOfPart(part);
  if (level) return versionTracks.get(score)?.get(level) ?? findBassPart(fileTracks(score));
  return part >= 0 && part < fileTracks(score).length ? part : null;
}

/** The part number that stands for what {@link trackOfPart} finds. */
export function existingPart(score: Score, part: number): number | null {
  const level = levelOfPart(part);
  return level && versionsIn(score).includes(level) ? part : trackOfPart(score, part);
}

/** A song's bass part, and which part of the file it is. */
export interface SongBass {
  track: number;
  part: BassPart;
}

/** The bass that versions are made from: the part on screen when it is one. */
export function findSongBass(score: Score, shown?: number): SongBass | null {
  const track = findBassPart(fileTracks(score), shown);
  const part = track === null ? null : readBass(score, track);
  return track === null || !part ? null : { track, part };
}

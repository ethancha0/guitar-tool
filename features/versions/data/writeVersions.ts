/**
 * Adds versions to a loaded score as parts of their own, after the parts of the
 * file. Only the score in memory changes: the song's Guitar Pro file stays as
 * it was imported.
 */

import type * as AlphaTab from "@coderline/alphatab";
import {
  LEVELS,
  partKey,
  quartersIn,
  type Bar,
  type Grid,
  type Level,
  type SongVersions,
} from "./bars";
import { PART_NAMES, versionTracks, versionsIn } from "./parts";
import { readBass } from "./readBass";

export type AlphaTabLib = typeof AlphaTab;
type Score = AlphaTab.model.Score;

/** A song's tab as the loading functions take it: the file, or the file and its versions. */
export type TabSource = Uint8Array | { bytes: Uint8Array; versions: SongVersions | null };

/** Loads a tab, with its versions as extra tracks when it has any that fit. */
export function loadTab(lib: AlphaTabLib, source: TabSource, settings: AlphaTab.Settings): Score {
  const { bytes, versions } = source instanceof Uint8Array ? { bytes: source, versions: null } : source;
  const score = lib.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  addVersions(lib, score, versions, settings);
  return score;
}

/**
 * Puts the versions into a loaded score, in place of any it already has. False
 * when there are none, or they were made from another tab than this one.
 */
export function addVersions(
  lib: AlphaTabLib,
  score: Score,
  versions: SongVersions | null,
  settings: AlphaTab.Settings,
): boolean {
  score.tracks.splice(score.tracks.length - versionsIn(score).length);
  versionTracks.delete(score);
  if (!versions) return false;
  const part = readBass(score, versions.track);
  if (!part || partKey(part) !== versions.part) return false;
  const source = score.tracks[versions.track];
  const added = new Map<Level, number>();
  for (const level of LEVELS) {
    const bars = versions.levels[level];
    if (bars?.length !== part.bars.length) continue;
    const track = buildTrack(lib, source, bars, part.grids);
    track.name = PART_NAMES[level];
    track.shortName = PART_NAMES[level];
    score.addTrack(track);
    added.set(level, track.index);
  }
  versionTracks.set(score, added);
  const first = score.tracks.length - added.size;
  numberFrom(score.tracks.slice(0, first), score.tracks.slice(first));
  for (const track of score.tracks.slice(first)) track.finish(settings, new Map());
  return true;
}

/**
 * Gives the new tracks ids no other track uses. alphaTab hands ids out from
 * counters that start over with every file it reads, so another song loaded in
 * between would make two beats share one, and the cursor follow the wrong one.
 */
function numberFrom(existing: AlphaTab.model.Track[], added: AlphaTab.model.Track[]): void {
  const bars = (tracks: AlphaTab.model.Track[]) => tracks.flatMap((t) => t.staves.flatMap((s) => s.bars));
  const next = { bar: 0, voice: 0, beat: 0, note: 0 };
  for (const bar of bars(existing)) {
    next.bar = Math.max(next.bar, bar.id + 1);
    for (const voice of bar.voices) {
      next.voice = Math.max(next.voice, voice.id + 1);
      for (const beat of voice.beats) {
        next.beat = Math.max(next.beat, beat.id + 1);
        for (const note of beat.notes) next.note = Math.max(next.note, note.id + 1);
      }
    }
  }
  for (const bar of bars(added)) {
    bar.id = next.bar++;
    for (const voice of bar.voices) {
      voice.id = next.voice++;
      for (const beat of voice.beats) {
        beat.id = next.beat++;
        for (const note of beat.notes) note.id = next.note++;
      }
    }
  }
}

function buildTrack(
  lib: AlphaTabLib,
  source: AlphaTab.model.Track,
  bars: Bar[],
  grids: Grid[],
): AlphaTab.model.Track {
  const { model } = lib;
  const from = source.staves.find((s) => !s.isPercussion && s.tuning.length > 0)!;
  const track = new model.Track();
  track.color = source.color;
  track.defaultSystemsLayout = source.defaultSystemsLayout;
  track.systemsLayout = [...source.systemsLayout];
  Object.assign(track.playbackInfo, source.playbackInfo, { isMute: false, isSolo: false });

  const staff = new model.Staff();
  staff.stringTuning = new model.Tuning(from.stringTuning.name, [...from.tuning], from.stringTuning.isStandard);
  staff.capo = from.capo;
  staff.transpositionPitch = from.transpositionPitch;
  staff.displayTranspositionPitch = from.displayTranspositionPitch;
  staff.showTablature = true;
  staff.showStandardNotation = from.showStandardNotation;
  staff.showSlash = from.showSlash;
  staff.showNumbered = from.showNumbered;
  track.addStaff(staff);

  let held: Held | null = null;
  bars.forEach((notes, i) => {
    const old = from.bars[i];
    const bar = new model.Bar();
    const { clef, clefOttava, keySignature, keySignatureType } = old;
    Object.assign(bar, { clef, clefOttava, keySignature, keySignatureType });
    // One voice in every bar: alphaTab needs the same number throughout a staff.
    const voice = new model.Voice();
    bar.addVoice(voice);
    staff.addBar(bar);
    const grid = grids[i];
    if (grid.slots) {
      const laid = layOut(notes, grid, held);
      held = laid.held;
      for (const beat of toBeats(laid.spans, grid)) voice.addBeat(makeBeat(lib, beat));
    } else {
      held = null;
      copyBeats(lib, old.voices[0], voice);
    }
  });
  return track;
}

// --- rhythm ------------------------------------------------------------------

/** A stretch of a bar in twelfths of a quarter note: a note, or a rest. */
interface Span {
  from: number;
  to: number;
  note: { string: number; fret: number } | null;
  /** The note goes on sounding from before. */
  tied: boolean;
}

/** What is left of a note held over the bar line, in quarter notes. */
interface Held {
  string: number;
  fret: number;
  left: number;
}

const TWELFTHS = 12;

/** A bar as notes and rests that fill it exactly, and what is held into the next. */
export function layOut(notes: Bar, grid: Grid, held: Held | null): { spans: Span[]; held: Held | null } {
  const per = TWELFTHS / grid.perQuarter;
  const end = quartersIn(grid) * TWELFTHS;
  const spans: Span[] = [];
  let at = 0;
  let next: Held | null = null;
  const add = (to: number, note: Span["note"], tied: boolean) => {
    if (to > at) spans.push({ from: at, to, note, tied });
    at = Math.max(at, to);
  };
  const hold = (string: number, fret: number, until: number, limit: number, tied: boolean) => {
    add(Math.min(until, limit), { string, fret }, tied);
    if (until > end && limit === end) next = { string, fret, left: (until - end) / TWELFTHS };
  };
  if (held) hold(held.string, held.fret, Math.round(held.left * TWELFTHS), notes.length ? notes[0][0] * per : end, true);
  notes.forEach(([slot, string, fret, length], i) => {
    add(slot * per, null, false);
    hold(string, fret, (slot + length) * per, i + 1 < notes.length ? notes[i + 1][0] * per : end, false);
  });
  add(end, null, false);
  return { spans, held: next };
}

/** One written beat: how long it looks, and what it plays. */
export interface WrittenBeat {
  /** 1 = whole, 2 = half, 4 = quarter, 8 = eighth, 16 = sixteenth. */
  value: number;
  dotted: boolean;
  triplet: boolean;
  note: Span["note"];
  tied: boolean;
}

/** Twelfths of a quarter note to a written value: [value, dotted]. */
const PLAIN: Record<number, [number, boolean]> = {
  3: [16, false],
  6: [8, false],
  9: [8, true],
  12: [4, false],
  18: [4, true],
  24: [2, false],
  36: [2, true],
  48: [1, false],
  72: [1, true],
};
const TRIPLET: Record<number, [number, boolean]> = {
  2: [16, false],
  4: [8, false],
  6: [8, true],
  8: [4, false],
};

/**
 * Cuts the spans of a bar into beats a player can read: split at the beats of
 * the bar and tied, except where a longer note reads better whole.
 */
export function toBeats(spans: Span[], grid: Grid): WrittenBeat[] {
  // alphaTab stretches a whole rest to the length of its bar, whatever that is.
  if (spans.every((s) => !s.note)) return [{ value: 1, dotted: false, triplet: false, note: null, tied: false }];
  const beat = (grid.beat / grid.perQuarter) * TWELFTHS;
  const end = quartersIn(grid) * TWELFTHS;
  const count = Math.ceil(end / beat);

  // How each beat divides: in sixteenths, in triplets, or in sixteenth triplets.
  const edges = spans.slice(1).map((s) => s.from);
  const units = Array.from({ length: count }, (_, i) => {
    const from = i * beat;
    const inside = edges.filter((x) => x > from && x < Math.min(end, from + beat)).map((x) => x - from);
    const whole = Math.min(end - from, beat);
    const options = beat === TWELFTHS ? [3, 4, 2].filter((unit) => whole % unit === 0) : [3];
    const miss = (unit: number) => inside.reduce((sum, x) => sum + Math.abs(x - Math.round(x / unit) * unit), 0);
    return options.reduce((best, unit) => (miss(unit) < miss(best) ? unit : best));
  });
  // A beat that mixes sixteenths and triplets can't be written: round it.
  const snap = (x: number) => {
    const i = Math.min(count - 1, Math.floor(x / beat));
    return i * beat + Math.round((x - i * beat) / units[i]) * units[i];
  };

  const beats: WrittenBeat[] = [];
  for (const span of spans) {
    let from = span.from === 0 ? 0 : snap(span.from);
    const to = span.to === end ? end : snap(span.to);
    let tied = span.tied;
    while (from < to) {
      const [length, unit] = nextPiece(from, to, end, beat, units, span.note !== null);
      const [value, dotted] = unit === 3 ? PLAIN[length] : TRIPLET[length];
      beats.push({ value, dotted, triplet: unit !== 3, note: span.note, tied });
      from += length;
      tied = span.note !== null;
    }
  }
  return beats;
}

/** The first piece of a note or rest that lasts from `from` to `to`. */
function nextPiece(
  from: number,
  to: number,
  end: number,
  beat: number,
  units: number[],
  sounds: boolean,
): [number, number] {
  const i = Math.floor(from / beat);
  const inBeat = from - i * beat;
  const beatEnd = Math.min(end, (i + 1) * beat);
  // Notes may cross the beat inside a half of the bar, but not its middle.
  const middle = (i + 2) * beat;
  const pairs = sounds && beat === TWELFTHS && i % 2 === 0;
  // A dotted quarter and an eighth, or the other way round.
  if (pairs && inBeat === 0 && units[i + 1] === 3 && to >= from + 18 && to < middle) return [18, 3];
  if (pairs && inBeat === 6 && units[i] === 3 && to >= middle && middle <= end) return [18, 3];
  if (inBeat === 0 && to >= from + beat) {
    // Whole beats: the longest value that starts on a beat strong enough for it.
    const whole = Math.floor((to - from) / beat);
    const fits = [4, 3, 2, 1].find(
      (n) => n <= whole && PLAIN[n * beat] && (n < 3 || i === 0) && (n !== 2 || i % 2 === 0),
    )!;
    return [fits * beat, 3];
  }
  // An eighth, a quarter and an eighth.
  if (pairs && inBeat === 6 && units[i] === 3 && units[i + 1] === 3 && to >= from + 12) return [12, 3];
  const unit = units[i];
  const length = Math.min(to, beatEnd) - from;
  const sizes = Object.keys(unit === 3 ? PLAIN : TRIPLET).map(Number);
  return [Math.max(...sizes.filter((size) => size <= length && size % unit === 0)), unit];
}

function makeBeat({ model }: AlphaTabLib, { value, dotted, triplet, note, tied }: WrittenBeat): AlphaTab.model.Beat {
  const beat = new model.Beat();
  beat.duration = value as AlphaTab.model.Duration;
  beat.dots = dotted ? 1 : 0;
  if (triplet) {
    beat.tupletNumerator = 3;
    beat.tupletDenominator = 2;
  }
  if (note) {
    const written = new model.Note();
    written.string = note.string;
    written.fret = note.fret;
    written.isTieDestination = tied;
    beat.addNote(written);
  }
  return beat;
}

/** A bar whose length fits no grid is copied, so that it lasts exactly as long. */
function copyBeats({ model }: AlphaTabLib, from: AlphaTab.model.Voice, to: AlphaTab.model.Voice): void {
  for (const old of from.beats) {
    const beat = new model.Beat();
    beat.isEmpty = old.isEmpty;
    beat.graceType = old.graceType;
    beat.duration = old.duration;
    beat.dots = old.dots;
    beat.tupletNumerator = old.tupletNumerator;
    beat.tupletDenominator = old.tupletDenominator;
    for (const { string, fret, isTieDestination, isDead } of old.notes) {
      beat.addNote(Object.assign(new model.Note(), { string, fret, isTieDestination, isDead }));
    }
    to.addBeat(beat);
  }
}

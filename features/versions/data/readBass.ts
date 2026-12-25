/**
 * Reads a part of a loaded alphaTab score into bars of slots.
 *
 * One note at a time, the way a bass line is thought of: the lowest note where
 * several sound together, ties joined into one long note, grace notes, muted
 * notes and harmonics left out. Rhythms are rounded to the bar's grid.
 */

import type * as alphaTab from "@coderline/alphatab";
import {
  PER_QUARTER,
  oneAtATime,
  type Bar,
  type BassPart,
  type Grid,
} from "./bars";

/** alphaTab's ticks in a quarter note. */
const QUARTER = 960;

const GM_BASS_MIN = 32;
const GM_BASS_MAX = 39;

/** The pitched, stringed staff of a track, or null for drums and vocals. */
function stringedStaff(track: alphaTab.model.Track | undefined): alphaTab.model.Staff | null {
  return track?.staves.find((s) => !s.isPercussion && s.tuning.length > 0) ?? null;
}

/**
 * How much a part looks like the bass, or null when it can't be: a bass has 4
 * to 6 strings, and a 5- or 6-string part has to say so, since most of those
 * are guitars.
 */
function bassScore(track: alphaTab.model.Track): number | null {
  const strings = stringedStaff(track)?.tuning.length ?? 0;
  if (strings < 4 || strings > 6) return null;
  const { program } = track.playbackInfo;
  const named = `${track.name} ${track.shortName}`.toLowerCase().includes("bass") ? 2 : 0;
  const sounds = program >= GM_BASS_MIN && program <= GM_BASS_MAX ? 3 : 0;
  if (strings > 4 && !named && !sounds) return null;
  return named + sounds + (strings === 4 ? 1 : 0);
}

/**
 * The part to make versions of: the one on screen when that is a bass, else the
 * part that looks most like one. Null when the song has no bass part.
 */
export function findBassPart(score: alphaTab.model.Score, shown?: number | null): number | null {
  if (shown != null && score.tracks[shown] && (bassScore(score.tracks[shown]) ?? 0) >= 2) return shown;
  let best: number | null = null;
  let bestScore = -1;
  // The first of equals wins, so versions, which sit after the bass, never do.
  score.tracks.forEach((track, i) => {
    const points = bassScore(track);
    if (points !== null && points > bestScore) {
      best = i;
      bestScore = points;
    }
  });
  return best;
}

/** A note in ticks from the first bar, before rounding. */
interface RawNote {
  start: number;
  end: number;
  string: number;
  fret: number;
  pitch: number;
}

function rawNotes(staff: alphaTab.model.Staff, starts: number[], tuning: number[]): RawNote[] {
  const notes: RawNote[] = [];
  /** The last note on each string of each voice, for ties to carry on. */
  const last = new Map<string, RawNote>();
  staff.bars.forEach((bar, i) => {
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        // 0 = GraceType.None. The enum is not imported: this module takes the
        // score as data, so tests and the server need not load alphaTab.
        if (beat.isRest || (beat.graceType as number) !== 0) continue;
        const start = starts[i] + beat.playbackStart;
        const end = start + beat.playbackDuration;
        for (const note of beat.notes) {
          if (!note.isStringed || note.isDead || note.isHarmonic) continue;
          const line = `${voice.index}:${note.string}`;
          const held = note.isTieDestination ? last.get(line) : undefined;
          if (held && held.fret === note.fret && held.end >= start - 1) {
            held.end = Math.max(held.end, end);
            continue;
          }
          const raw = {
            start,
            end,
            string: note.string,
            fret: note.fret,
            pitch: tuning[note.string - 1] + note.fret,
          };
          notes.push(raw);
          last.set(line, raw);
        }
      }
    }
  });
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/**
 * The first grid the bar's rhythm fits, else the closest one. Starts matter
 * most; where a note ends only decides between grids that fit equally well.
 */
function pickGrid(ticks: number, compound: boolean, inBar: RawNote[], barStart: number): Grid {
  let best: Grid | null = null;
  let bestMiss = Infinity;
  for (const perQuarter of PER_QUARTER) {
    const beat = compound ? perQuarter * 1.5 : perQuarter;
    const slots = (ticks * perQuarter) / QUARTER;
    if (!Number.isInteger(beat) || Math.abs(slots - Math.round(slots)) > 0.01 || slots < 0.5) continue;
    const miss = (tick: number) => {
      const exact = ((tick - barStart) * perQuarter) / QUARTER;
      return Math.abs(exact - Math.round(exact)) / perQuarter;
    };
    const total = inBar.reduce((sum, n) => sum + miss(n.start) + miss(n.end) * 0.1, 0);
    // A finer grid has to be clearly better: 32nd notes round to sixteenths.
    if (total < bestMiss - 0.03) {
      best = { slots: Math.round(slots), beat, perQuarter };
      bestMiss = total;
    }
  }
  return best ?? { slots: 0, beat: 4, perQuarter: 4 };
}

/** The fastest tempo inside each bar; a bar without a change keeps the last one. */
function tempos(score: alphaTab.model.Score): number[] {
  let current = score.tempo || 120;
  return score.masterBars.map((bar) => {
    const changes = bar.tempoAutomations;
    if (!changes.length) return current;
    const inside = changes.map((a) => a.value);
    const fastest = Math.max(...inside, ...(changes[0].ratioPosition > 0 ? [current] : []));
    current = inside[inside.length - 1];
    return fastest;
  });
}

export function readBass(score: alphaTab.model.Score, trackIndex: number): BassPart | null {
  const staff = stringedStaff(score.tracks[trackIndex]);
  if (!staff) return null;
  const tuning = [...staff.tuning].reverse();

  const lengths = score.masterBars.map((bar) => bar.calculateDuration());
  const starts = lengths.reduce<number[]>((all, ticks) => [...all, all[all.length - 1] + ticks], [0]);
  const raw = rawNotes(staff, starts, tuning);

  const grids: Grid[] = [];
  const bars: Bar[] = [];
  let at = 0;
  score.masterBars.forEach((master, i) => {
    const inBar: RawNote[] = [];
    // A grace note can pull the next bar's first note a little ahead of its bar line.
    while (at < raw.length && raw[at].start < starts[i + 1] - 1) inBar.push(raw[at++]);
    const compound = master.timeSignatureDenominator === 8 && master.timeSignatureNumerator % 3 === 0;
    const grid = pickGrid(lengths[i], compound, inBar, starts[i]);
    grids.push(grid);
    if (!grid.slots) {
      bars.push([]);
      return;
    }
    const slot = (tick: number) => Math.round(((tick - starts[i]) * grid.perQuarter) / QUARTER);
    bars.push(
      inBar.map((n) => {
        const start = Math.min(grid.slots - 1, Math.max(0, slot(n.start)));
        return [start, n.string, n.fret, Math.max(1, slot(n.end) - start)];
      }),
    );
  });

  return {
    tuning,
    bars: oneAtATime(bars, grids),
    grids,
    bpm: tempos(score),
    sections: score.masterBars.map((bar) => (bar.section?.text || bar.section?.marker || "").trim() || null),
  };
}

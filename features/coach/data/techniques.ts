/**
 * Technique detectors, from the take's audio. Pure.
 *
 *  - Hammer-on / pull-off: a change of pitch with no new pluck (the live
 *    detector reports these as `kind: "change"`). Up = hammer, down = pull.
 *    Also the second note's level against the first: too quiet = a weak hammer.
 *  - Slide: the pitch passes through the frets in between, rather than jumping.
 *  - Slap / pop: the trained model (`noteModel.ts`) when this copy has it. Without
 *    it a sharp, bright attack still counts as one, but that misses 96% of real
 *    slaps, so anything else is left unjudged. Timing and evenness between hits.
 */

import { isRightNote, type NoteMatch } from "./match";
import type { NoteStyle } from "./noteModel";
import { pitchAt, type NoteSoundStats } from "./soundDescriptors";
import type { Technique } from "./exercise";

export const TECH = {
  /** Second note of a hammer or pull this far under the first = weak. */
  weakLegatoDb: -9,
  /** Pitch readings across a legato change, for telling a slide from a hammer. */
  glideSteps: 6,
  /** A slap's attack brightness (share of energy above ~1.8 kHz, first 25 ms). */
  slapBrightness: 0.12,
  /** The model is this sure it was a slap or a pop. */
  slapSure: 0.5,
} as const;

export type HeardTechnique = "pluck" | "hammer" | "pull" | "slide" | "slap";

export interface TechniqueCheck {
  expectedId: number;
  expected: Technique;
  heard: HeardTechnique | null;
  ok: boolean;
  /** For hammers and pulls: level of this note against the one before, dB. */
  levelDb: number | null;
  /** One short reason, in plain words, when not ok. */
  problem: string | null;
}

export interface TechniqueSummary {
  checks: TechniqueCheck[];
  /** By expected technique: how many asked, how many came out right. */
  counts: Partial<Record<Technique, { asked: number; ok: number; plucked: number; weak: number }>>;
  /** Slap and pop notes: spread of attack level and of timing, for evenness. */
  slap: { hits: number; levelSpreadDb: number | null; timingSpreadMs: number | null } | null;
}

/**
 * Was a legato note reached by sliding? Reads the pitch at a few points
 * between the first note and the change: a slide passes the frets between, a
 * hammer jumps straight from one pitch to the other.
 */
export function isGlide(
  samples: Float32Array,
  sr: number,
  fromSec: number,
  toSec: number,
  fromMidi: number,
  toMidi: number,
): boolean {
  if (Math.abs(toMidi - fromMidi) < 2 || toSec - fromSec < 0.06) return false;
  const lo = Math.min(fromMidi, toMidi) + 0.5;
  const hi = Math.max(fromMidi, toMidi) - 0.5;
  const win = 0.05;
  let between = 0;
  for (let k = 0; k < TECH.glideSteps; k++) {
    const t = fromSec + ((toSec + 0.03 - fromSec) * (k + 0.5)) / TECH.glideSteps;
    // Search only near the two notes' range, so a short window still holds a few periods.
    const p = pitchAt(samples, sr, t - win / 2, t + win / 2, 440 * 2 ** ((Math.min(fromMidi, toMidi) - 72) / 12));
    if (!p) continue;
    const m = 69 + 12 * Math.log2(p.freq / 440);
    if (m > lo && m < hi) between++;
  }
  return between >= 1;
}

export interface TechniqueInput {
  matches: readonly NoteMatch[];
  /** Sound of each played note, by played note id. */
  sound: ReadonlyMap<number, NoteSoundStats>;
  /** What the trained model heard, by played note id. Missing: a slap can be recognised, never faulted. */
  style?: ReadonlyMap<number, NoteStyle>;
  /** For slides: the take's samples, with played times as seconds from its start. */
  samples?: Float32Array;
  sampleRate?: number;
  /** ms on the match clock → seconds into `samples`. */
  toSampleSec?: (ms: number) => number;
}

function heardOf(m: NoteMatch, prev: NoteMatch | null, input: TechniqueInput): HeardTechnique | null {
  const p = m.played;
  if (!p) return null;
  const s = input.sound.get(p.id);
  const style = input.style?.get(p.id);
  if (p.kind === "pluck" && style) return style.slap + style.pop >= TECH.slapSure ? "slap" : "pluck";
  if (p.kind === "pluck") return s && s.brightness >= TECH.slapBrightness ? "slap" : "pluck";
  const prevMidi = prev?.played?.midi ?? prev?.expected.midi ?? null;
  const midi = p.midi ?? m.expected.midi;
  if (prevMidi === null) return "hammer";
  if (input.samples && input.sampleRate && input.toSampleSec && prev?.played) {
    const glide = isGlide(
      input.samples,
      input.sampleRate,
      input.toSampleSec(prev.played.timeMs) + 0.04,
      input.toSampleSec(p.timeMs),
      prevMidi,
      midi,
    );
    if (glide) return "slide";
  }
  return midi >= prevMidi ? "hammer" : "pull";
}

export function checkTechniques(input: TechniqueInput): TechniqueSummary {
  const checks: TechniqueCheck[] = [];
  const counts: TechniqueSummary["counts"] = {};
  const ordered = [...input.matches].sort((a, b) => a.expected.timeMs - b.expected.timeMs);
  const slapLevels: number[] = [];
  const slapOffsets: number[] = [];

  ordered.forEach((m, i) => {
    const want = m.expected.technique;
    const prev = i > 0 ? ordered[i - 1] : null;
    const heard = isRightNote(m) ? heardOf(m, prev, input) : null;
    const sound = m.played ? input.sound.get(m.played.id) : undefined;
    const prevSound = prev?.played ? input.sound.get(prev.played.id) : undefined;

    if (want === "slap" || want === "pop") {
      if (sound) slapLevels.push(sound.attackDb);
      if (m.offsetMs !== null && m.verdict === "hit") slapOffsets.push(m.offsetMs);
    }
    if (want === "pluck") return;
    // Without the model nobody can say it wasn't a slap: most good ones look like plucks here.
    if ((want === "slap" || want === "pop") && heard === "pluck" && !input.style?.has(m.played!.id)) return;

    const c = (counts[want] ??= { asked: 0, ok: 0, plucked: 0, weak: 0 });
    c.asked++;
    let ok = false;
    let problem: string | null = null;
    let levelDb: number | null = null;

    if (heard === null) {
      problem = m.verdict === "wrong" ? "wrong note" : "not heard";
    } else if (want === "hammer" || want === "pull" || want === "slide") {
      if (sound && prevSound) levelDb = Math.round((sound.attackDb - prevSound.attackDb) * 10) / 10;
      if (heard === "pluck" || heard === "slap") {
        c.plucked++;
        problem = "plucked again instead of " + (want === "slide" ? "sliding" : want === "pull" ? "pulling off" : "hammering on");
      } else if (want === "slide" && heard !== "slide") {
        problem = "jumped to the note instead of sliding";
      } else if (want !== "slide" && heard === "slide") {
        problem = "slid instead of " + (want === "pull" ? "pulling off" : "hammering on");
      } else if (levelDb !== null && levelDb < TECH.weakLegatoDb && want !== "slide") {
        c.weak++;
        problem = want === "pull" ? "pull-off too quiet" : "hammer too soft";
      } else {
        ok = true;
      }
    } else {
      // slap or pop: a bright, percussive attack
      ok = heard === "slap";
      if (!ok) problem = want === "pop" ? "pop not snappy enough" : "slap not percussive enough";
    }
    if (ok) c.ok++;
    checks.push({ expectedId: m.expected.id, expected: want, heard, ok, levelDb, problem });
  });

  const sd = (xs: number[]) => {
    if (xs.length < 3) return null;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.round(Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length) * 10) / 10;
  };
  const slapCount = ordered.filter((m) => m.expected.technique === "slap" || m.expected.technique === "pop").length;
  return {
    checks,
    counts,
    slap: slapCount
      ? { hits: slapCount, levelSpreadDb: sd(slapLevels), timingSpreadMs: sd(slapOffsets) }
      : null,
  };
}

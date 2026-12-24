/**
 * Tab mode: a section of a Fretly tab becomes an exercise, so it is scored,
 * clicked and coached exactly like one the coach wrote. Pure.
 *
 * Times come from the extracted tab (`extractTrackTab`), which already follows
 * repeats and swing. The section plays at one tempo, the written tempo where
 * it starts times the chosen speed; a tempo change inside the section is not
 * followed (rare in the short sections the coach picks).
 */

import type { SynthNote, TrackTab } from "@/features/player/data/trackSynth";
import { MAX_BPM, MIN_BPM, type Exercise, type ExerciseNote, type Technique } from "./exercise";
import type { TabContext } from "./protocol";

export interface Section {
  fromBar: number;
  toBar: number;
  speedPercent: number;
}

/** 1-based bar of a note, in the score (repeats share a bar number). */
const barOf = (n: SynthNote) => (n.pos?.bar ?? 0) + 1;

export function clampSection(s: Section, barCount: number): Section {
  const from = Math.max(1, Math.min(barCount, Math.round(s.fromBar)));
  const to = Math.max(from, Math.min(barCount, Math.round(s.toBar), from + 15));
  return { fromBar: from, toBar: to, speedPercent: Math.max(40, Math.min(120, Math.round(s.speedPercent))) };
}

/**
 * The section's notes, first time through only (a repeat would otherwise put
 * the same bars in twice).
 */
function sectionNotes(tab: TrackTab, s: Section): SynthNote[] {
  const firstPass = tab.notes.filter((n) => n.meta.occurrence === 1 && n.string !== undefined && (n.dead || n.fret !== undefined));
  return firstPass.filter((n) => barOf(n) >= s.fromBar && barOf(n) <= s.toBar);
}

export interface SectionExercise {
  exercise: Exercise;
  /** Bar number of the exercise's first bar, for labels. */
  barOffset: number;
  /** The song's own tempo here, so a take's speed is a share of it. */
  writtenBpm: number;
  /** Where its first bar starts on the score's clock, seconds: finds the same place in the recording. */
  startSec: number;
}

export function sectionExercise(tab: TrackTab, s: Section, title: string): SectionExercise | null {
  const all = sectionNotes(tab, s);
  const notes = all.filter((n) => !n.dead);
  if (!notes.length) return null;
  const first = notes[0];
  const writtenBpm = first.meta.bpm || 120;
  const [num, den] = first.meta.timeSig;
  const beatsPerBar = Math.max(1, Math.round((num * 4) / den));
  // Where the section's first bar starts, on the score clock.
  const firstBar = barOf(first);
  const barStart = first.scoreTime - (first.meta.beatInBar * 60) / writtenBpm - (firstBar - s.fromBar) * beatsPerBar * (60 / writtenBpm);
  const secPerBeat = 60 / writtenBpm;
  const beatOf = (n: SynthNote) => Math.max(0, Math.round(((n.scoreTime - barStart) / secPerBeat) * 48) / 48);
  // Ghost notes have no pitch to grade, but a player who plays them must not be marked down.
  const ghosts = all.filter((n) => n.dead).map((n) => ({ string: n.string!, beat: beatOf(n) }));
  const out: ExerciseNote[] = notes.map((n) => ({
    string: n.string!,
    fret: n.fret!,
    beat: beatOf(n),
    beats: Math.max(1 / 16, n.scoreDuration / secPerBeat),
    technique: (n.technique ?? "pluck") as Technique,
  }));
  const bpm = Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round((writtenBpm * s.speedPercent) / 100)));
  return {
    exercise: {
      label: `${title}, bars ${s.fromBar}–${s.toBar}`,
      notes: out,
      bpm,
      reps: 1,
      beatsPerBar,
      ...(ghosts.length ? { ghosts } : null),
    },
    barOffset: s.fromBar - 1,
    writtenBpm,
    startSec: barStart,
  };
}

/** What Claude is told about the song: a line per bar, so it can pick a section. */
export function tabContext(tab: TrackTab, title: string, section: Section | null): TabContext {
  const byBar = new Map<number, SynthNote[]>();
  for (const n of tab.notes) {
    if (n.meta.occurrence !== 1) continue;
    const b = barOf(n);
    (byBar.get(b) ?? byBar.set(b, []).get(b)!).push(n);
  }
  const bars: TabContext["bars"] = [];
  for (let b = 1; b <= Math.min(tab.barCount, 96); b++) {
    const ns = byBar.get(b) ?? [];
    const frets = [...new Set(ns.filter((n) => n.fret !== undefined && !n.dead).map((n) => `${n.string}:${n.fret}`))].slice(0, 10).join(" ");
    const tech = [...new Set(ns.map((n) => n.technique).filter(Boolean))].join(",");
    bars.push({ bar: b, notes: ns.length, frets, ...(tech ? { techniques: tech } : null) });
  }
  return { title: title.slice(0, 300), barCount: tab.barCount, bars, section };
}

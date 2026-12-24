/**
 * Showing instead of telling, the way a teacher does it with a bass in hand:
 *
 *  - an example: the exercise played on a simple bass sound, with a quiet click;
 *  - a replay: the player's own sound from the last take, cut to the spot that
 *    went wrong, then the same notes played right.
 *
 * Pure: it only builds samples and says which notes they hold. The session hook
 * plays them. The player's sound comes from the buffer in memory and stays there.
 */

import { CLICK } from "@/features/drills/data/drills";
import type { RawNote } from "./analyzeTake";
import { expandExercise, repBeats, LEGATO, type Exercise, type ExpectedNote } from "./exercise";
import { rhythmSlip, type MatchResult, type NoteMatch } from "./match";

export interface Demo {
  samples: Float32Array;
  sampleRate: number;
  /** Seconds in the sound where the first beat is. */
  firstBeatSec: number;
}

/** An example longer than this is a wait, not a help: only its first bars are played. */
export const EXAMPLE_MAX_SEC = 12;
const LEAD_SEC = 0.15;

/** Notes with the same places and rhythm, whatever the tempo: shown once, not every take. */
export function exerciseKey(ex: Exercise): string {
  return ex.notes.map((n) => `${n.string}.${n.fret}@${n.beat}+${n.beats}${n.technique}`).join(" ");
}

/** The first time through, cut at a whole bar when it's long. */
export function exampleNotes(ex: Exercise, barOffset = 0): ExpectedNote[] {
  const beatSec = 60 / ex.bpm;
  const barSec = ex.beatsPerBar * beatSec;
  const bars = Math.max(1, Math.min(repBeats(ex) / ex.beatsPerBar, Math.floor(EXAMPLE_MAX_SEC / barSec)));
  return expandExercise({ ...ex, reps: 1 }, 4, barOffset).filter((n) => n.timeMs < bars * barSec * 1000 - 1);
}

/** One plucked bass note: overtones that fade faster the higher they are. */
function addNote(out: Float32Array, sr: number, at: number, midi: number, lengthSec: number, opts: { legato: boolean; bright: boolean; gain: number }): void {
  const f0 = 440 * 2 ** ((midi - 69) / 12);
  const start = Math.round(at * sr);
  const release = 0.03;
  const n = Math.min(out.length - start, Math.round((lengthSec + release) * sr));
  const attack = opts.legato ? 0.012 : 0.004;
  for (let h = 1; h <= 14; h++) {
    const f = f0 * h * Math.sqrt(1 + 0.00012 * h * h);
    if (f > sr * 0.4) break;
    // Plucked about a fifth of the way along the string.
    const amp = (Math.abs(Math.sin(Math.PI * h * 0.21)) / h ** (opts.bright ? 1.05 : 1.45)) * opts.gain;
    const decay = 1.1 + 0.42 * h * (opts.bright ? 0.8 : 1.3);
    const w = (2 * Math.PI * f) / sr;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.min(1, t / attack) * Math.exp(-decay * t) * Math.min(1, Math.max(0, (lengthSec + release - t) / release));
      out[start + i] += amp * env * Math.sin(w * i);
    }
  }
}

/** Those notes as sound. `clickBeats` adds a quiet click on every beat, so the timing can be heard. */
export function renderNotes(notes: readonly ExpectedNote[], opts: { bpm: number; beatsPerBar?: number; click?: boolean; sampleRate?: number }): Demo {
  const sr = opts.sampleRate ?? 44100;
  const t0 = opts.click || !notes.length ? 0 : notes[0].timeMs;
  const end = notes.reduce((m, n) => Math.max(m, n.timeMs + n.lengthMs - t0), 0) / 1000;
  const out = new Float32Array(Math.round((LEAD_SEC + end + 0.2) * sr));
  for (const n of notes) {
    // A hair short, so repeated notes are heard as separate ones.
    const len = Math.max(0.06, (n.lengthMs / 1000) * 0.94);
    addNote(out, sr, LEAD_SEC + (n.timeMs - t0) / 1000, n.midi, len, {
      legato: LEGATO.has(n.technique),
      bright: n.technique === "slap" || n.technique === "pop",
      gain: LEGATO.has(n.technique) ? 0.75 : 1,
    });
  }
  level(out, 0.6);
  if (opts.click) {
    const beat = 60 / opts.bpm;
    const len = Math.round(0.02 * sr);
    for (let b = 0; b * beat < end - 0.01; b++) {
      const s = Math.round((LEAD_SEC + b * beat) * sr);
      const f = b % (opts.beatsPerBar ?? 4) === 0 ? CLICK.accent.freq : CLICK.beat.freq;
      for (let i = 0; i < len && s + i < out.length; i++) out[s + i] += 0.12 * Math.exp((-6 * i) / len) * Math.sin((2 * Math.PI * f * i) / sr);
    }
  }
  return { samples: out, sampleRate: sr, firstBeatSec: LEAD_SEC };
}

/** Same loudness whatever the input gain was, so a quiet recording isn't followed by a loud example. */
function level(x: Float32Array, peak: number): void {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 1e-4) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
}

/** What's kept of the last take so it can be played back. */
export interface TakeAudio {
  samples: Float32Array;
  sampleRate: number;
  /** Context time of the first sample. */
  startTime: number;
  notes: readonly RawNote[];
}

/** The note worth hearing again: the one asked for, else wrong, else missed, else where the rhythm slipped, else the furthest off the beat. */
export function noteToReplay(match: MatchResult, wanted: number | null): NoteMatch | null {
  const asked = wanted === null ? undefined : match.notes.find((n) => n.expected.id === wanted);
  if (asked) return asked;
  const worst = [...match.notes].filter((n) => n.verdict === "hit" && n.offsetMs !== null).sort((a, b) => Math.abs(b.offsetMs!) - Math.abs(a.offsetMs!))[0];
  return match.notes.find((n) => n.verdict === "wrong") ?? match.notes.find((n) => n.verdict === "missed") ?? rhythmSlip(match.notes)?.at ?? worst ?? null;
}

export interface Replay {
  /** The player's own sound. */
  mine: Demo;
  /** The same notes, played right. */
  right: ExpectedNote[];
  focusId: number;
}

/**
 * The player's sound around one note: from the note before it to two after, so
 * the ear has something to hold on to. Null when there's nothing to play back.
 * `scale` is how much slower than written they played, when there was no click.
 */
export function cutReplay(audio: TakeAudio, match: MatchResult, wanted: number | null, scale = 1): Replay | null {
  const focus = noteToReplay(match, wanted);
  if (!focus) return null;
  const at = match.notes.indexOf(focus);
  const around = match.notes.slice(Math.max(0, at - 1), at + 3);
  const ctx = new Map(audio.notes.map((n) => [n.id, n.ctx]));
  const anchor = around.find((n) => n.played && ctx.has(n.played.id));
  if (!anchor) return null;
  // One note that was heard places all of them, the missed ones included.
  const toCtx = (n: ExpectedNote) => ctx.get(anchor.played!.id)! + (scale * (n.timeMs - anchor.expected.timeMs - (anchor.offsetMs ?? 0))) / 1000;
  const last = around[around.length - 1].expected;
  const heard = around.flatMap((n) => (n.played && ctx.has(n.played.id) ? [ctx.get(n.played.id)!] : []));
  const from = Math.min(toCtx(around[0].expected), ...heard) - 0.1;
  const to = Math.min(from + 6, toCtx(last) + Math.min(1.2, (scale * last.lengthMs) / 1000) + 0.1);
  const sr = audio.sampleRate;
  const a = Math.max(0, Math.round((from - audio.startTime) * sr));
  const b = Math.min(audio.samples.length, Math.round((to - audio.startTime) * sr));
  if (b - a < 0.2 * sr) return null;
  const samples = audio.samples.slice(a, b);
  const fade = Math.round(0.02 * sr);
  for (let i = 0; i < fade; i++) {
    samples[i] *= i / fade;
    samples[samples.length - 1 - i] *= i / fade;
  }
  level(samples, 0.6);
  return { mine: { samples, sampleRate: sr, firstBeatSec: 0.1 }, right: around.map((n) => n.expected), focusId: focus.expected.id };
}

/** The spot in words, for before the replay. */
export function replayIntro(n: NoteMatch | null): string {
  if (n?.verdict === "wrong") return "Listen to this note.";
  if (n?.verdict === "missed") return "Listen for the gap.";
  return "Listen to your timing here.";
}

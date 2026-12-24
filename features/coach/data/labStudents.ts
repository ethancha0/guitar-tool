/**
 * Made-up students for the lab (`/coach/lab` and `scripts/coach-lab`): each has one known
 * mistake, so it can be checked whether the coach tells them the truth. No sound is made or
 * heard here; they are lists of notes, given to the coach's own grading. Pure.
 */

import type { TakeInput } from "./analyzeTake";
import type { Exercise, ExpectedNote } from "./exercise";
import type { FixKind } from "./takeSummary";

/** A note in the lab. `string` is only for drawing it; the coach never sees it. */
export interface LabNote {
  timeMs: number;
  /** Null: heard, but no clear pitch. */
  midi: number | null;
  string?: number;
}

export interface Student {
  name: string;
  /** Verdicts that tell this student the truth. Our choice, not a measurement. */
  want: readonly FixKind[];
  /** Every note was the right one: being told otherwise is unfair. */
  right?: boolean;
  /** How unsteady their hands are: spread of each note around where they meant it, ms. */
  jitter: number;
  play: (written: LabNote[], beatMs: number, rnd: () => number) => LabNote[];
}

/** Random numbers that are the same every run. */
export function dice(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
const bell = (rnd: () => number) => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());

const tune = (label: string, beats: number, spots: Array<[string: number, fret: number]>): Exercise => ({
  label,
  bpm: 80,
  beatsPerBar: 4,
  reps: 1,
  notes: spots.map(([string, fret], i) => ({ string, fret, beat: i * beats, beats, technique: "pluck" })),
});
export const TUNES: readonly Exercise[] = [
  tune("Walk, quarter notes", 1, [[1, 0], [1, 3], [2, 0], [2, 2], [2, 3], [3, 0], [3, 2], [2, 2]]),
  tune("Riff, eighth notes", 0.5, [[1, 0], [1, 3], [2, 0], [2, 2], [2, 3], [3, 0], [3, 2], [1, 5]]),
  tune("Same note, eighth notes", 0.5, [[2, 3], [2, 3], [2, 3], [2, 3], [1, 3], [1, 3], [1, 3], [1, 3]]),
];
/** Never tune the coach on these: they show whether a change only fits the ones above. */
export const FINAL_TUNES: readonly Exercise[] = [
  tune("One string, quarter notes", 1, [[3, 2], [3, 3], [3, 5], [3, 3], [3, 2], [3, 0], [3, 2], [3, 5]]),
  tune("Octaves, eighth notes", 0.5, [[1, 3], [3, 5], [1, 3], [3, 5], [2, 3], [4, 5], [2, 3], [4, 5], [1, 1], [3, 3], [1, 1], [3, 3]]),
];

const later = (from: number, ms: number) => (n: LabNote, i: number) => ({ ...n, timeMs: n.timeMs + (i > from ? ms : 0) });
/** A note somewhere in the middle. */
const mid = (ns: readonly LabNote[], rnd: () => number) => 2 + Math.floor(rnd() * (ns.length - 4));
const higher = (n: LabNote, by: number): LabNote => ({ ...n, midi: n.midi === null ? null : n.midi + by });

export const STUDENTS: readonly Student[] = [
  { name: "Steady player (15 ms)", want: ["clean"], right: true, jitter: 15, play: (n) => n },
  { name: "Ordinary beginner (30 ms)", want: ["clean"], right: true, jitter: 30, play: (n) => n },
  { name: "Shaky beginner (45 ms)", want: ["clean", "uneven_timing"], right: true, jitter: 45, play: (n) => n },
  { name: "Always a bit late (80 ms)", want: ["dragging", "rhythm"], right: true, jitter: 15, play: (n) => n.map(later(-1, 80)) },
  { name: "Always a bit early (60 ms)", want: ["rushing", "rhythm"], right: true, jitter: 15, play: (n) => n.map(later(-1, -60)) },
  { name: "Holds a note half a beat too long", want: ["rhythm"], right: true, jitter: 20, play: (n, b, r) => n.map(later(mid(n, r), b / 2)) },
  { name: "Holds a note a beat too long", want: ["rhythm"], right: true, jitter: 20, play: (n, b, r) => n.map(later(mid(n, r), b)) },
  { name: "Comes in a beat late", want: ["rhythm"], right: true, jitter: 20, play: (n, b) => n.map(later(-1, b)) },
  { name: "Slows down (12%)", want: ["rhythm", "dragging"], right: true, jitter: 20, play: (n) => n.map((x) => ({ ...x, timeMs: x.timeMs * 1.12 })) },
  { name: "Plays one wrong note", want: ["wrong_notes"], jitter: 20, play: (n, _b, r) => { const k = mid(n, r); return n.map((x, i) => (i === k ? higher(x, 1) : x)); } },
  { name: "Leaves one note out", want: ["missed"], jitter: 20, play: (n, _b, r) => { const k = mid(n, r); return n.filter((_, i) => i !== k); } },
  { name: "Last two notes too quiet", want: ["missed"], jitter: 20, play: (n) => n.slice(0, -2) },
  { name: "Stops halfway", want: ["stopped"], jitter: 20, play: (n) => n.slice(0, n.length / 2) },
  { name: "Adds notes that aren't written", want: ["extra_notes"], jitter: 20, play: (n, b) => [...n, ...[1, 3, 4].map((k) => higher({ ...n[k], timeMs: n[k].timeMs + b * 0.25 }, 5))] },
  {
    name: "Hits a string twice, then runs a note behind",
    want: ["rhythm", "extra_notes"],
    jitter: 20,
    play: (n, _b, r) => {
      const k = mid(n, r);
      const gap = n[1].timeMs - n[0].timeMs;
      return [...n.map(later(k, gap)), { ...n[k], timeMs: n[k].timeMs + gap }];
    },
  },
];

/**
 * Real hands and a real detector: about two noises in 52 careful notes sounded like notes
 * (`ai-coach.md`). One note in 50 can't be named, which is a guess.
 */
const NOISE = 2 / 52;
const UNNAMED = 1 / 50;

/** When the app stops listening, ms from the first beat. */
export function listensUntil(expected: readonly ExpectedNote[], tailSec: number): number {
  const last = expected[expected.length - 1];
  return last.timeMs + Math.min(last.lengthMs, 1500) + tailSec * 1000;
}

/** One go at the exercise by this student, unsteady hands and stray noises included. */
export function playAs(student: Student, expected: readonly ExpectedNote[], bpm: number, rnd: () => number): LabNote[] {
  const beatMs = 60000 / bpm;
  const played = student
    .play(expected.map((e) => ({ timeMs: e.timeMs, midi: e.midi, string: e.string })), beatMs, rnd)
    .map((n) => ({ ...n, timeMs: n.timeMs + bell(rnd) * student.jitter, midi: rnd() < UNNAMED ? null : n.midi }));
  for (const n of [...played]) if (rnd() < NOISE) played.push({ timeMs: n.timeMs + rnd() * beatMs, midi: 28 + Math.floor(rnd() * 20), string: undefined });
  return played;
}

/** What the coach would be given for these notes. Notes after it stopped listening are gone. */
export function labTake(exercise: Exercise, expected: ExpectedNote[], played: readonly LabNote[], tailSec: number): TakeInput {
  const until = listensUntil(expected, tailSec);
  const notes = played
    .map((n, id) => ({ id, ctx: 10 + n.timeMs / 1000, timeMs: n.timeMs, midi: n.midi, cents: 0, kind: "pluck" as const }))
    .filter((n) => n.timeMs < until)
    .sort((a, b) => a.timeMs - b.timeMs);
  return {
    mode: "coach", exercise, expected, section: null, notes, samples: new Float32Array(0), sampleRate: 48000, samplesStart: 9.8,
    durationSec: until / 1000, reference: {}, neck: null, cameraOn: false, hands: [], candidates: [], complete: true,
  };
}

const RIGHT_NOTES: readonly FixKind[] = ["clean", "uneven_timing", "rhythm", "dragging", "rushing"];
export const isFair = (s: Student, fix: FixKind): boolean => s.want.includes(fix);
/** Told their notes were wrong, missing or extra when every one was right. */
export const isBlamed = (s: Student, fix: FixKind): boolean => s.right === true && !RIGHT_NOTES.includes(fix);

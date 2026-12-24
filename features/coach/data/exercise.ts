/**
 * Exercises as data. When the coach sets an exercise it returns
 * `{ notes: [{ string, fret, beat, beats, technique }], bpm, reps }`, and this
 * file turns it into the expected notes the measurement engine scores against.
 * A tab section becomes an exercise too (see `tabSection.ts`), so both modes
 * share one scoring path. Pure.
 *
 * Strings count from the lowest, as alphaTab does: on a 4-string bass 1 = E,
 * 2 = A, 3 = D, 4 = G.
 */

export type Technique = "pluck" | "hammer" | "pull" | "slide" | "slap" | "pop";
export const TECHNIQUES: readonly Technique[] = ["pluck", "hammer", "pull", "slide", "slap", "pop"];

/** Played without a new pluck: the note is reached from the one before it. */
export const LEGATO: ReadonlySet<Technique> = new Set(["hammer", "pull", "slide"]);

export interface ExerciseNote {
  /** 1 = lowest string. */
  string: number;
  fret: number;
  /** From the first beat of a repetition, in beats. */
  beat: number;
  /** Written length, in beats. */
  beats: number;
  technique: Technique;
}

export interface Exercise {
  /** Short name the coach gives it, e.g. "Hammer A to C". */
  label: string;
  notes: ExerciseNote[];
  bpm: number;
  reps: number;
  beatsPerBar: number;
  /** Ghost (dead) notes written in the tab: may be played, are never graded. */
  ghosts?: GhostNote[];
}

export interface GhostNote {
  string: number;
  /** From the first beat of a repetition, in beats. */
  beat: number;
}

export interface ExpectedGhost {
  string: number;
  /** Same clock as `ExpectedNote.timeMs`. */
  timeMs: number;
}

export interface ExpectedNote {
  id: number;
  /** From the first beat of the exercise (after the count-in), ms. */
  timeMs: number;
  lengthMs: number;
  string: number;
  fret: number;
  midi: number;
  technique: Technique;
  /** 0-based repetition. */
  rep: number;
  /** 0-based index of the note within its repetition. */
  index: number;
  /** 1-based bar, counting from the exercise start (or the tab bar in tab mode). */
  bar: number;
  /** Beat within the bar, 1-based ("beat 2"), fractional for offbeats. */
  beatInBar: number;
}

export const MIN_BPM = 30;
export const MAX_BPM = 220;
export const MAX_REPS = 16;
export const MAX_NOTES = 64;
export const MAX_FRET = 24;

/** Standard tuning, string 1 = lowest. Index 0 is a low B on a 5-string. */
export const OPEN_MIDI_4 = [28, 33, 38, 43];
export const OPEN_MIDI_5 = [23, 28, 33, 38, 43];

export function openMidi(string: number, stringCount = 4): number {
  const table = stringCount >= 5 ? OPEN_MIDI_5 : OPEN_MIDI_4;
  return table[Math.max(0, Math.min(table.length - 1, string - 1))];
}

const STRING_NAMES_4 = ["E", "A", "D", "G"];
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const noteName = (midi: number) => NOTE_NAMES[((midi % 12) + 12) % 12];
export const stringName = (string: number) => STRING_NAMES_4[string - 1] ?? `string ${string}`;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * An exercise from untrusted JSON (a model's tool call), cleaned up, or null
 * when it can't be played. Out-of-range numbers are clamped rather than
 * rejected, so a slightly odd reply still gives a usable exercise.
 */
export function parseExercise(x: unknown, stringCount = 4): Exercise | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (!Array.isArray(o.notes) || !isNum(o.bpm)) return null;
  const notes: ExerciseNote[] = [];
  for (const raw of o.notes.slice(0, MAX_NOTES)) {
    if (!raw || typeof raw !== "object") return null;
    const n = raw as Record<string, unknown>;
    if (!isNum(n.string) || !isNum(n.fret) || !isNum(n.beat)) return null;
    const technique = TECHNIQUES.includes(n.technique as Technique) ? (n.technique as Technique) : "pluck";
    notes.push({
      string: clamp(Math.round(n.string), 1, stringCount),
      fret: clamp(Math.round(n.fret), 0, MAX_FRET),
      beat: Math.max(0, Math.round(n.beat * 48) / 48),
      beats: isNum(n.beats) && n.beats > 0 ? clamp(n.beats, 1 / 16, 16) : 1,
      technique,
    });
  }
  if (!notes.length) return null;
  notes.sort((a, b) => a.beat - b.beat || a.string - b.string);
  // A legato note needs a note before it to come from.
  if (LEGATO.has(notes[0].technique)) notes[0] = { ...notes[0], technique: "pluck" };
  const beatsPerBar = isNum(o.beatsPerBar) ? clamp(Math.round(o.beatsPerBar), 2, 12) : 4;
  return {
    label: typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 60) : "Exercise",
    notes,
    bpm: clamp(Math.round(o.bpm), MIN_BPM, MAX_BPM),
    reps: isNum(o.reps) ? clamp(Math.round(o.reps), 1, MAX_REPS) : 4,
    beatsPerBar,
  };
}

/** Beats one repetition takes: whole bars, so each rep starts on beat 1. */
export function repBeats(ex: Exercise): number {
  const end = Math.max(...ex.notes.map((n) => n.beat + n.beats));
  return Math.max(1, Math.ceil(end / ex.beatsPerBar - 1e-6)) * ex.beatsPerBar;
}

export function totalBars(ex: Exercise): number {
  return (repBeats(ex) / ex.beatsPerBar) * ex.reps;
}

export const beatMs = (bpm: number) => 60000 / bpm;

/** Every note of every repetition, in time order. */
export function expandExercise(ex: Exercise, stringCount = 4, barOffset = 0): ExpectedNote[] {
  const per = repBeats(ex);
  const b = beatMs(ex.bpm);
  const out: ExpectedNote[] = [];
  for (let rep = 0; rep < ex.reps; rep++) {
    ex.notes.forEach((n, index) => {
      const beat = rep * per + n.beat;
      const barIdx = Math.floor(beat / ex.beatsPerBar + 1e-9);
      out.push({
        id: out.length,
        timeMs: beat * b,
        lengthMs: n.beats * b,
        string: n.string,
        fret: n.fret,
        midi: openMidi(n.string, stringCount) + n.fret,
        technique: n.technique,
        rep,
        index,
        bar: barOffset + barIdx + 1,
        beatInBar: Math.round((beat - barIdx * ex.beatsPerBar + 1) * 1000) / 1000,
      });
    });
  }
  return out;
}

/** Every ghost note of every repetition. */
export function expandGhosts(ex: Exercise | null): ExpectedGhost[] {
  if (!ex?.ghosts?.length) return [];
  const per = repBeats(ex);
  const b = beatMs(ex.bpm);
  return Array.from({ length: ex.reps }, (_, rep) => ex.ghosts!.map((g) => ({ string: g.string, timeMs: (rep * per + g.beat) * b }))).flat();
}

/** The same exercise at another speed. */
export function withBpm(ex: Exercise, bpm: number): Exercise {
  return { ...ex, bpm: clamp(Math.round(bpm), MIN_BPM, MAX_BPM) };
}

/** "A to C on the G string, 70 bpm, 4 times": what the screen shows. */
export function describeExercise(ex: Exercise): string {
  return `${ex.label} · ${ex.bpm} bpm · ${ex.reps}×`;
}

/** The JSON schema the coach's `set_exercise` tool takes (strict tool use). */
export const EXERCISE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["label", "notes", "bpm", "reps", "beatsPerBar"],
  properties: {
    label: { type: "string", description: "A short name, at most 40 characters, e.g. 'Hammer A to C'." },
    bpm: { type: "integer", description: "Click tempo, quarter notes per minute, 40-200." },
    reps: { type: "integer", description: "How many times the notes repeat, 1-16." },
    beatsPerBar: { type: "integer", description: "Usually 4." },
    notes: {
      type: "array",
      description: "One repetition, in time order. At most 32 notes.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["string", "fret", "beat", "beats", "technique"],
        properties: {
          string: { type: "integer", description: "1 = low E, 2 = A, 3 = D, 4 = G." },
          fret: { type: "integer", description: "0 = open string." },
          beat: { type: "number", description: "Start, in beats from the start of the repetition (0, 0.5, 1 ...)." },
          beats: { type: "number", description: "Length in beats." },
          technique: {
            type: "string",
            enum: TECHNIQUES,
            description: "How this note is played. hammer, pull and slide mean it is reached from the previous note without plucking.",
          },
        },
      },
    },
  },
} as const;

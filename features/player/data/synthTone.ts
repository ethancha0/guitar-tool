/**
 * What the synth should sound like: the sound picked for a song, the sliders,
 * and how each note of the tab is struck. Pure apart from the thin load/save.
 */

import type { Stroke } from "./bassString";

/**
 * `auto` follows the tab: its instrument ("Slap Bass"), else fingers. `plain` is
 * the simple oscillator tone the app had before.
 */
export type SynthSound = "auto" | "finger" | "pick" | "muted" | "slap" | "plain";
/** A sound once `auto` has been settled. */
export type SettledSound = Exclude<SynthSound, "auto">;

export const SYNTH_SOUNDS: ReadonlyArray<{ value: SynthSound; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "finger", label: "Fingers" },
  { value: "pick", label: "Pick" },
  { value: "slap", label: "Slap and pop" },
  { value: "muted", label: "Palm muted" },
  { value: "plain", label: "Simple synth" },
];

export const SOUND_NAME: Record<SettledSound, string> = {
  finger: "fingers",
  pick: "pick",
  slap: "slap and pop",
  muted: "palm muted",
  plain: "simple synth",
};

/** Every slider runs 0..1. The first three sit in the middle; grit starts off. */
export interface SynthTone {
  brightness: number;
  low: number;
  /** The click at the front of each note: the thumb and the snap, on slap. */
  attack: number;
  grit: number;
}

export const DEFAULT_SYNTH_TONE: SynthTone = { brightness: 0.5, low: 0.5, attack: 0.5, grit: 0 };

export function sanitizeSynthTone(value: unknown): SynthTone {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const at = (key: keyof SynthTone) => {
    const n = v[key];
    return typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : DEFAULT_SYNTH_TONE[key];
  };
  return { brightness: at("brightness"), low: at("low"), attack: at("attack"), grit: at("grit") };
}

export function sanitizeSynthSound(value: unknown): SynthSound {
  return SYNTH_SOUNDS.some((s) => s.value === value) ? (value as SynthSound) : "auto";
}

/** General MIDI: 34 is a picked bass, 36 and 37 are the slap basses, 38 and 39 synths. */
export function settleSound(sound: SynthSound, program: number | undefined): SettledSound {
  if (sound !== "auto") return sound;
  if (program === 36 || program === 37) return "slap";
  if (program === 34) return "pick";
  return "finger";
}

/** The parts of a note that decide how it is struck. */
export interface Struck {
  midi: number;
  string?: number;
  dead?: boolean;
  palmMute?: boolean;
  technique?: "hammer" | "pull" | "slide" | "slap" | "pop";
}

/**
 * How a note is struck. What the tab writes wins. With the slap sound and no
 * marks, the thumb takes the low strings and the finger pops the top two, as
 * most slap lines are played.
 */
export function strokeFor(note: Struck, sound: Exclude<SettledSound, "plain">, stringCount = 4): Stroke {
  if (note.dead) return "dead";
  if (note.technique === "hammer" || note.technique === "pull" || note.technique === "slide") return "legato";
  if (note.technique === "slap" || note.technique === "pop") return note.technique;
  if (sound === "slap") {
    // Strings count from the lowest. Without one, go by where the D string starts.
    const high = note.string !== undefined ? note.string > stringCount - 2 : note.midi >= 38;
    return high ? "pop" : "slap";
  }
  return note.palmMute ? "muted" : sound;
}

/** A few notes that show the sound off, in seconds from the first. */
export function sampleLick(sound: SettledSound): Array<Struck & { at: number; length: number; velocity: number }> {
  const E = 28;
  if (sound === "slap") {
    return [
      { at: 0, length: 0.32, velocity: 1, midi: E, string: 1 },
      { at: 0.35, length: 0.1, velocity: 0.7, midi: E, string: 1, dead: true },
      { at: 0.52, length: 0.16, velocity: 0.95, midi: E + 12, string: 3 },
      { at: 0.7, length: 0.3, velocity: 0.95, midi: E + 3, string: 1 },
      { at: 1.05, length: 0.16, velocity: 0.8, midi: E + 5, string: 1 },
      { at: 1.22, length: 0.16, velocity: 1, midi: E + 17, string: 3 },
      { at: 1.4, length: 0.8, velocity: 1, midi: E, string: 1 },
    ];
  }
  return [
    { at: 0, length: 0.33, velocity: 0.9, midi: E, string: 1 },
    { at: 0.35, length: 0.33, velocity: 0.8, midi: E + 3, string: 1 },
    { at: 0.7, length: 0.33, velocity: 0.85, midi: E + 5, string: 2 },
    { at: 1.05, length: 0.33, velocity: 0.8, midi: E + 12, string: 3 },
    { at: 1.4, length: 0.8, velocity: 0.9, midi: E, string: 1 },
  ];
}

// --- storage ------------------------------------------------------------------

const TONE_KEY = "learn-bass.synth-tone";

/** The sliders are a taste, so every song shares them. */
export function loadSynthTone(): SynthTone {
  try {
    return sanitizeSynthTone(JSON.parse(window.localStorage.getItem(TONE_KEY) ?? "null"));
  } catch {
    return DEFAULT_SYNTH_TONE;
  }
}

export function saveSynthTone(tone: SynthTone): void {
  try {
    window.localStorage.setItem(TONE_KEY, JSON.stringify(sanitizeSynthTone(tone)));
  } catch {
    /* storage full or blocked: the sound still changes for now */
  }
}

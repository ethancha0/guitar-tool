/** Wording and note names for play-along feedback. Pure. */

import type { NoteResult, Verdict } from "./playAlongSession";

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** "F♯1" for MIDI 30. */
export function midiName(midi: number): string {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** Name without the octave, for the small label under a mark. */
export function pitchClassName(midi: number): string {
  return NAMES[((midi % 12) + 12) % 12];
}

export function signedMs(ms: number): string {
  const sign = ms > 0 ? "+" : ms < 0 ? "−" : "";
  return `${sign}${Math.abs(Math.round(ms))}`;
}

export const VERDICT_WORD: Record<Verdict, string> = {
  perfect: "On time",
  good: "Close",
  early: "Early",
  late: "Late",
  wrong: "Wrong note",
  miss: "Missed",
};

/** The line beside the verdict: "+47 ms", "Played F♯1, written G1". */
export function verdictDetail(r: {
  verdict: Verdict;
  offsetMs: number | null;
  playedMidi: number | null;
  wantedMidi: number;
  muted?: boolean;
}): string {
  if (r.verdict === "wrong") {
    return r.playedMidi === null
      ? ""
      : `Played ${midiName(r.playedMidi)}, written ${midiName(r.wantedMidi)}`;
  }
  if (r.verdict === "miss") return r.muted ? "Muted note" : `Written ${midiName(r.wantedMidi)}`;
  return r.offsetMs === null ? "" : `${signedMs(r.offsetMs)} ms`;
}

/** Short label drawn under a mark: ms for early/late, the heard note for wrong. */
export function markLabel(r: Pick<NoteResult, "verdict" | "offsetMs" | "playedMidi">): string {
  if (r.verdict === "early" || r.verdict === "late") {
    return r.offsetMs === null ? "" : signedMs(r.offsetMs);
  }
  if (r.verdict === "wrong" && r.playedMidi !== null) return pitchClassName(r.playedMidi);
  return "";
}

/** How a cents deviation reads: "in tune", "9 cents flat". */
export function centsText(cents: number): string {
  if (Math.abs(cents) <= 3) return "in tune";
  const n = Math.abs(cents);
  return `${n} cent${n === 1 ? "" : "s"} ${cents < 0 ? "flat" : "sharp"}`;
}

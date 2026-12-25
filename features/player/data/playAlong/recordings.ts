/**
 * Takes made with the Record button: what the Recordings panel lists and plays.
 * Pure. See docs/recorder-plan.md.
 *
 * A recording is a `Take`, so everything that plays or saves takes works on it.
 * Unlike Play Along's own takes it is kept even when no note was scored:
 * recording with Play Along off, or playing a stretch with no bass part, is
 * normal here.
 */

import { takeCovers, takeRate, type TakeAudio, type TakeMarker } from "./takeRecorder";
import type { Take } from "./takes";
import type { ScoredNote } from "./usePlayAlong";
import type { RecordingVideo } from "./videoTake";

export interface Recording extends Take {
  /** Which pass of one press of Record this is: a loop makes one take a pass. */
  pass: number;
  /** Counted from 1 per song part, in the order they were made. */
  number: number;
  /** Notes were scored, so the take can be reviewed note by note. */
  scored: boolean;
  /** Bars the take covers, or null when it covers no written note. */
  barRange: { from: number; to: number } | null;
  /** The camera's clip, when Record video was on. */
  video?: RecordingVideo;
  /** A name the player gave it, in place of "Take 4". */
  name?: string;
  /** Pinned takes are never dropped to make room, and don't count toward the limits. */
  pinned?: boolean;
  /** Epoch ms when it was made. Missing on a take not loaded or saved yet. */
  recordedAt?: number;
}

/** Longest name a take can be given. */
export const MAX_NAME_LENGTH = 60;

/** A typed name, tidied; empty gives back the "Take 4" name. */
export function cleanRecordingName(name: string): string | undefined {
  const t = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  return t || undefined;
}

/** Most recordings kept, and most minutes of them, before the oldest go. */
export const MAX_RECORDINGS = 10;
export const MAX_RECORDING_MIN = 20;

/**
 * A recording from a finished stretch of sound. `scored` is Play Along's take of
 * the same stretch, when it made one; its notes and results are kept.
 */
export function makeRecording(
  id: number,
  number: number,
  pass: number,
  audio: TakeAudio,
  notes: readonly ScoredNote[],
  scored: Take | null,
): Recording {
  if (scored && scored.notes.length) {
    return { ...scored, id, number, pass, scored: true, barRange: scored.bars };
  }
  const bars = notes
    .filter((n) => n.bar !== undefined && takeCovers(audio, n.audioTime))
    .map((n) => n.bar!);
  const barRange = bars.length ? { from: Math.min(...bars), to: Math.max(...bars) } : null;
  return {
    ...audio,
    id,
    number,
    pass,
    notes: [],
    accuracyPct: 0,
    bars: barRange ?? { from: 1, to: 1 },
    scored: false,
    barRange,
  };
}

export function recordingSec(r: Pick<TakeAudio, "samples" | "sampleRate">): number {
  return r.samples.length / r.sampleRate;
}

/**
 * Adds a recording to the front of the list, then drops the oldest unpinned
 * ones until the unpinned ones fit. Pinned takes never go and don't count.
 * `dropped` counts the ones that went.
 */
export function addRecording(
  list: readonly Recording[],
  next: Recording,
  max = MAX_RECORDINGS,
  maxSec = MAX_RECORDING_MIN * 60,
): { list: Recording[]; dropped: number } {
  const out = [next, ...list];
  const loose = out.filter((r) => !r.pinned);
  let total = loose.reduce((s, r) => s + recordingSec(r), 0);
  let count = loose.length;
  let dropped = 0;
  // The newest is always kept, however long.
  for (let i = out.length - 1; i > 0 && (count > max || total > maxSec); i--) {
    if (out[i].pinned) continue;
    total -= recordingSec(out[i]);
    count -= 1;
    dropped += 1;
    out.splice(i, 1);
  }
  return { list: out, dropped };
}

/** The given name, or "Take 4", with "pass 2" when one press of Record made several. */
export function recordingName(r: Pick<Recording, "number" | "pass" | "name">): string {
  if (r.name) return r.name;
  return r.pass > 1 ? `Take ${r.number} · pass ${r.pass}` : `Take ${r.number}`;
}

/** "Bars 5–8 · 70%", the speed only when it was slowed or changed. */
export function recordingDetail(r: Recording): string {
  const bars = r.barRange
    ? r.barRange.from === r.barRange.to
      ? `Bar ${r.barRange.from}`
      : `Bars ${r.barRange.from}–${r.barRange.to}`
    : "No written notes";
  const rate = takeRate(r);
  const speed = rate === null ? " · speed changed" : rate === 1 ? "" : ` · ${Math.round(rate * 100)}%`;
  return bars + speed;
}

/** "0:42" */
export function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Where the song was when the take's sample at `takeSec` was heard, by the
 * marker in force then, and the speed it ran at.
 */
export function songAt(take: TakeAudio, takeSec: number): { mediaTime: number; rate: number } | null {
  const running = take.markers.filter((m) => m.running);
  if (!running.length) return null;
  // The sample heard at `takeSec` was played one input delay earlier.
  const ctxTime = take.startCtx + takeSec - take.latencySec;
  let m: TakeMarker = running[0];
  for (const c of running) if (c.ctxTime <= ctxTime) m = c;
  return { mediaTime: m.mediaTime + (ctxTime - m.ctxTime) * m.rate, rate: m.rate };
}

/** The whole recording from `fromSec` to its end, for playback with or without the song. */
export function recordingClip(
  take: TakeAudio,
  fromSec: number,
): { from: number; duration: number; mediaFrom: number; rate: number } | null {
  const length = recordingSec(take);
  const from = Math.max(0, Math.min(fromSec, length));
  if (length - from < 0.05) return null;
  const at = songAt(take, from);
  // A clip from a session can be all between songs.
  if (!at) return take.jumps ? { from, duration: length - from, mediaFrom: 0, rate: 1 } : null;
  return { from, duration: length - from, mediaFrom: at.mediaTime, rate: at.rate };
}

export type RecordState = "idle" | "starting" | "counting" | "recording" | "error";

/** What the Record button shows. */
export function recordState(s: {
  armed: boolean;
  inputStatus: "off" | "starting" | "live" | "error";
  countingIn: boolean;
  playing: boolean;
}): RecordState {
  if (!s.armed) return s.inputStatus === "error" ? "error" : "idle";
  if (s.inputStatus === "error") return "error";
  if (s.inputStatus !== "live") return "starting";
  if (s.countingIn) return "counting";
  return s.playing ? "recording" : "starting";
}

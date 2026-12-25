/**
 * A session: everything played from Start to Stop, however long, through pauses,
 * loops and jumps. The player picks clips out of it afterwards; a clip is a normal
 * recording of its own. Pure. See docs/sessions.md.
 *
 * Times are seconds from the session's first sample, unless they say context time.
 */

import { markersOnSong, type SongPlace } from "@/features/player/data/playAlong/songPlaces";
import type { TakeAudio, TakeMarker } from "@/features/player/data/playAlong/takeRecorder";

/** Loudest sample in each 20 ms, kept beside the sound so an hour is drawn without reading it. */
export const PEAKS_PER_SEC = 50;
/** Nobody plays this long: Stop was forgotten, and the disk is filling up. */
export const MAX_SESSION_SEC = 3 * 60 * 60;
/** A clip is held in memory, as a take is. */
export const MAX_CLIP_SEC = 10 * 60;
export const MIN_CLIP_SEC = 1;

/**
 * The computer's clock when the sound's clock said `ctx`. The interface keeps its own
 * time, a little fast or slow, which over an hour is enough to see against the picture.
 */
export interface ClockPair {
  ctx: number;
  /** `performance.now()` */
  ms: number;
}

/** One run of the camera. Turning it off and on again makes another. */
export interface SessionVideo {
  /** Which pieces are its own; the sound is 0. */
  stream: number;
  mimeType: string;
  /** Its first frame. */
  startMs: number;
  /** When its last saved piece came. */
  endMs: number;
}

export interface SavedClip {
  from: number;
  to: number;
  /** With the song and part, which recording it became. */
  recordedAt: number;
  number: number;
  name: string;
}

export interface Session {
  id: string;
  songId: string;
  songTitle: string;
  track: number;
  /** Epoch ms. */
  startedAt: number;
  /** Missing while it runs, and after a crash: what was saved until then still plays. */
  endedAt?: number;
  sampleRate: number;
  /** Saved so far. */
  sampleCount: number;
  /** Context time of the first sample. */
  startCtx: number;
  /** Round-trip delay of the input. */
  latencySec: number;
  /** Where the song was, one for every play, pause, jump and change of speed. */
  markers: TakeMarker[];
  /** It was played over a cut, and `markers` are in the cut's time. */
  places?: readonly SongPlace[];
  /** Moments marked as good while playing. */
  marks: number[];
  clocks: ClockPair[];
  videos: SessionVideo[];
  /** Room it takes on this device. */
  bytes: number;
  clips: SavedClip[];
}

export interface Span {
  from: number;
  to: number;
}

export const sessionSec = (s: Pick<Session, "sampleCount" | "sampleRate">) => s.sampleCount / s.sampleRate;

type Timed = Pick<Session, "startCtx" | "latencySec" | "markers" | "places">;

/** The part of a session from `from` to `to` as a take, to play, or to keep as a clip. */
export function takeOf(
  s: Timed & Pick<Session, "sampleRate">,
  samples: Float32Array,
  from: number,
  to = from + samples.length / s.sampleRate,
): TakeAudio {
  const secOf = (m: TakeMarker) => m.ctxTime - s.startCtx + s.latencySec;
  const markers = s.places ? markersOnSong(s.markers, s.places) : s.markers;
  /** What the song was doing as it begins. */
  let first = 0;
  while (first + 1 < markers.length && secOf(markers[first + 1]) <= from) first += 1;
  return {
    sampleRate: s.sampleRate,
    samples,
    startCtx: s.startCtx + from,
    endCtx: s.startCtx + to,
    markers: markers.slice(first).filter((m, i) => secOf(m) < to && (i > 0 || m.running)),
    latencySec: s.latencySec,
    exactSong: true,
    jumps: true,
  };
}

// --- sound against picture ---------------------------------------------------

/** The computer's clock at a context time, between the pairs around it. */
export function msAt(clocks: readonly ClockPair[], ctx: number): number | null {
  if (!clocks.length) return null;
  let i = clocks.findIndex((c) => c.ctx > ctx);
  if (i < 0) i = clocks.length;
  const a = clocks[i - 1];
  const b = clocks[i];
  if (a && b) return a.ms + ((ctx - a.ctx) / (b.ctx - a.ctx)) * (b.ms - a.ms);
  const near = a ?? b;
  return near.ms + (ctx - near.ctx) * 1000;
}

/**
 * Seconds into the camera's film at a moment of the session; negative before it. What
 * is heard at `sec` was played one input delay earlier.
 */
export function videoSecAt(s: Pick<Session, "clocks" | "startCtx" | "latencySec">, v: SessionVideo, sec: number): number {
  const ms = msAt(s.clocks, s.startCtx + sec - s.latencySec);
  return ms === null ? 0 : (ms - v.startMs) / 1000;
}

/** The film that shows most of a stretch, or null when the camera was off for all of it. */
export function videoFor(s: Pick<Session, "clocks" | "startCtx" | "latencySec" | "videos">, span: Span): SessionVideo | null {
  let best: SessionVideo | null = null;
  let most = 0;
  for (const v of s.videos) {
    const shown = Math.min(videoSecAt(s, v, span.to), (v.endMs - v.startMs) / 1000) - Math.max(0, videoSecAt(s, v, span.from));
    if (shown > most) {
      most = shown;
      best = v;
    }
  }
  return best;
}

// --- finding the good parts --------------------------------------------------

const WINDOW_SEC = 0.1;
/** A rest or a breath doesn't end a stretch; putting the bass down does. */
const JOIN_SEC = 4;
const MIN_STRETCH_SEC = 2;
const EDGE_SEC = 0.5;
/** About -50 dBFS: under it is hum, whatever the rest is like. */
const QUIET = 0.003;

/** Where they were playing, judged by how loud it is next to the quiet parts and the loud ones. */
export function playedStretches(peaks: Float32Array, perSec = PEAKS_PER_SEC): Span[] {
  const step = Math.max(1, Math.round(WINDOW_SEC * perSec));
  const loud: number[] = [];
  for (let i = 0; i < peaks.length; i += step) {
    let v = 0;
    for (let k = i; k < Math.min(peaks.length, i + step); k++) if (peaks[k] > v) v = peaks[k];
    loud.push(v);
  }
  if (!loud.length) return [];
  const sorted = [...loud].sort((a, b) => a - b);
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
  // Someone who never stops has no quiet part to compare with, so the loud ones set a limit.
  const over = Math.max(QUIET, Math.min(at(0.1) * 3, at(0.95) * 0.15));
  const length = peaks.length / perSec;
  const out: Span[] = [];
  loud.forEach((v, i) => {
    if (v <= over) return;
    const from = (i * step) / perSec;
    const to = from + step / perSec;
    const last = out[out.length - 1];
    if (last && from - last.to < JOIN_SEC) last.to = to;
    else out.push({ from, to });
  });
  return out
    .filter((s) => s.to - s.from >= MIN_STRETCH_SEC)
    .map((s) => ({ from: Math.max(0, s.from - EDGE_SEC), to: Math.min(length, s.to + EDGE_SEC) }));
}

const MARK_LOOKS_BACK_SEC = 30;
/** Started this shortly before a mark, it is the next thing being played, not what was good. */
const MARK_NOT_SEC = 3;

/** What a mark was about: the playing just before it, since it is pressed afterwards. */
export function spanOfMark(mark: number, stretches: readonly Span[], length: number): Span {
  const s = [...stretches].reverse().find((x) => x.from <= mark - MARK_NOT_SEC);
  const to = Math.min(length, s ? Math.min(s.to, mark) : mark);
  return clipSpan(Math.max(s?.from ?? 0, to - MARK_LOOKS_BACK_SEC), to, length);
}

/** Two ends in either order, inside the session, no shorter or longer than a clip can be. */
export function clipSpan(a: number, b: number, length: number): Span {
  const from = Math.max(0, Math.min(a, b, length - MIN_CLIP_SEC));
  return { from, to: Math.min(length, Math.max(from + MIN_CLIP_SEC, Math.min(from + MAX_CLIP_SEC, Math.max(a, b)))) };
}

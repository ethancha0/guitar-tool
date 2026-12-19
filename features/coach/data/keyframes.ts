/**
 * Keyframes: a few camera frames from notable moments of a take (a wrong
 * finger, a curled pinky, a flying finger), for Claude to look at. Pure apart
 * from the frames themselves, which the caller captures as small JPEGs.
 */

export interface KeyframeCandidate {
  /** Context time it was taken, seconds. */
  time: number;
  /** What made it notable, e.g. "curled pinky", "ring finger on fret 7". */
  reason: string;
  /** How clear the hand was, 0..1: the clearest frame of each event wins. */
  score: number;
  /** Expected note it was taken at, when there was one. */
  noteId: number | null;
  /** JPEG, as a data URL. */
  dataUrl: string;
}

export const MAX_KEYFRAMES = 4;
/** At most this many candidates are kept per take while playing. */
export const MAX_CANDIDATES = 12;

/** Keep the best frame per reason; drop the weakest when full. */
export function addCandidate(list: KeyframeCandidate[], c: KeyframeCandidate): KeyframeCandidate[] {
  const same = list.findIndex((x) => x.reason === c.reason);
  if (same >= 0) {
    if (list[same].score >= c.score) return list;
    const next = [...list];
    next[same] = c;
    return next;
  }
  const next = [...list, c];
  if (next.length <= MAX_CANDIDATES) return next;
  next.sort((a, b) => b.score - a.score);
  return next.slice(0, MAX_CANDIDATES);
}

/**
 * The 2-4 to send: reasons tied to a habit first (they're what the coach will
 * talk about), then the clearest of the rest, in time order.
 */
export function pickKeyframes(
  list: readonly KeyframeCandidate[],
  important: (reason: string) => boolean,
  max = MAX_KEYFRAMES,
): KeyframeCandidate[] {
  const ranked = [...list].sort(
    (a, b) => Number(important(b.reason)) - Number(important(a.reason)) || b.score - a.score,
  );
  return ranked.slice(0, max).sort((a, b) => a.time - b.time);
}

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The part of the picture the hands are in, with room around them, so fingertips
 * are more than a few pixels. The whole picture when no hand was found.
 */
export function handCrop(hands: ReadonlyArray<{ points: ReadonlyArray<{ x: number; y: number }> }>, width: number, height: number): Crop {
  const pts = hands.flatMap((h) => h.points);
  if (!pts.length) return { x: 0, y: 0, w: width, h: height };
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 0.35 * Math.max(x1 - x0, y1 - y0);
  const w = Math.min(width, Math.max(x1 - x0 + 2 * pad, width * 0.35));
  const h = Math.min(height, Math.max(y1 - y0 + 2 * pad, height * 0.35));
  const at = (mid: number, size: number, full: number) => Math.round(Math.max(0, Math.min(full - size, mid - size / 2)));
  return { x: at((x0 + x1) / 2, w, width), y: at((y0 + y1) / 2, h, height), w: Math.round(w), h: Math.round(h) };
}

/** A picture from the middle of playing, not of anything in particular. */
export interface Still {
  time: number;
  dataUrl: string;
}

export const MAX_STILLS = 8;

/** Keeps stills spread over the whole take: when full, the most crowded one goes. */
export function addStill(list: Still[], s: Still): Still[] {
  const next = [...list, s];
  if (next.length <= MAX_STILLS) return next;
  let drop = 1;
  for (let i = 2; i < next.length - 1; i++) {
    if (next[i + 1].time - next[i - 1].time < next[drop + 1].time - next[drop - 1].time) drop = i;
  }
  return next.filter((_, i) => i !== drop);
}

/** `n` of them, spread evenly, skipping the very start when there's a choice. */
export function spreadStills(list: readonly Still[], n: number): Still[] {
  if (list.length <= n) return [...list];
  return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);
}

/** Bytes a base64 data URL decodes to, roughly. */
export function dataUrlBytes(url: string): number {
  const comma = url.indexOf(",");
  return Math.floor(((url.length - comma - 1) * 3) / 4);
}

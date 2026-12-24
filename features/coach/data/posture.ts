/**
 * The fretting hand, from MediaPipe's 21 hand points. Pure geometry.
 *
 * Fret calibration: the player taps the nut and the 12th fret on the camera
 * view, both on the middle of the neck. The 12th fret is half the scale length,
 * so every fret's place follows from equal temperament:
 * distance from the nut to fret n = L · (1 − 2^(−n/12)), with L twice the tap
 * distance. Positions are in pixels of the video frame (x right, y down).
 *
 * The camera sees the face of the neck. The palm and knuckles are below it, the
 * fingertips come up over its lower edge, and the thumb is behind, near the top
 * edge. The low string is the top one. A reading only counts when the hand is
 * clearly in frame (`HAND.minScore`); otherwise the answer is "unknown", never a guess.
 */

/**
 * Off until proven on a real hand (docs/ai-coach-audit.md, items 22 and 45). The
 * first version had the hand upside down, and the frets are two fixed points on
 * the screen while the bass moves. While it's off nothing measured about fingers or
 * the thumb is shown, said or sent; Claude still gets a few stills to look at.
 */
export const HAND_CHECKS: boolean = false;

export interface Point {
  x: number;
  y: number;
  /** MediaPipe's depth, relative to the wrist, roughly in x's scale. */
  z?: number;
}

export interface FretCalibration {
  nut: Point;
  twelfth: Point;
  /** The video size the taps were made on. */
  width: number;
  height: number;
}

export const HAND = {
  minScore: 0.6,
  /** Half the neck's width as a share of the scale length, at the nut and the 12th fret. */
  neckHalfNut: 0.022,
  neckHalf12: 0.032,
  /** A free finger further than this beyond the neck edge (share of scale) is flying. */
  flyingBeyond: 0.05,
  /** Bend at the middle and end joints together, degrees, above which a free finger is curled up. */
  curledDeg: 150,
  /** A fingertip on a note is within this many fret spacings of it. */
  onFretSpacings: 0.75,
  /** A flag becomes a habit once it happens on this many notes in a take. */
  habitNotes: 3,
} as const;

export type FingerName = "index" | "middle" | "ring" | "pinky";
export const FINGERS: readonly FingerName[] = ["index", "middle", "ring", "pinky"];
/** MediaPipe indices: [MCP, PIP, DIP, TIP] for each finger. */
export const FINGER_JOINTS: Record<FingerName, [number, number, number, number]> = {
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};
export const THUMB_TIP = 4;
export const WRIST = 0;

export interface NeckFrame {
  origin: Point;
  /** Unit vector from the nut toward the body. */
  along: Point;
  /** Unit vector across the neck. */
  across: Point;
  /** Scale length, px. */
  scale: number;
}

export function neckFrame(cal: FretCalibration): NeckFrame | null {
  const dx = cal.twelfth.x - cal.nut.x;
  const dy = cal.twelfth.y - cal.nut.y;
  const d = Math.hypot(dx, dy);
  if (d < 20) return null;
  const along = { x: dx / d, y: dy / d };
  return { origin: cal.nut, along, across: { x: -along.y, y: along.x }, scale: 2 * d };
}

/** Which way across the neck (+1 or -1) is up in the picture: the low string's side, whichever way the neck points. */
export const topSide = (frame: NeckFrame): 1 | -1 => (frame.across.y <= 0 ? 1 : -1);

/** Distance from the nut to fret wire `n`, px. */
export const fretDistance = (frame: NeckFrame, n: number) => frame.scale * (1 - 2 ** (-n / 12));

/** Where a point sits: `s` along the neck from the nut, `t` across it (signed), px. */
export function project(frame: NeckFrame, p: Point): { s: number; t: number } {
  const vx = p.x - frame.origin.x;
  const vy = p.y - frame.origin.y;
  return { s: vx * frame.along.x + vy * frame.along.y, t: vx * frame.across.x + vy * frame.across.y };
}

export function neckHalfWidth(frame: NeckFrame, s: number): number {
  const k = Math.max(0, Math.min(1.4, s / (frame.scale / 2)));
  return frame.scale * (HAND.neckHalfNut + (HAND.neckHalf12 - HAND.neckHalfNut) * k);
}

/**
 * The fret a point along the neck is behind, and how far behind the fret wire
 * it is: 0 = right at the wire (good), 1 = at the wire before (too far back,
 * which buzzes).
 */
export function fretAt(frame: NeckFrame, s: number): { fret: number; gap: number } {
  if (s <= 0) return { fret: 0, gap: 0 };
  const ratio = Math.min(0.95, s / frame.scale);
  const fret = Math.max(1, Math.ceil(-12 * Math.log2(1 - ratio) - 1e-9));
  const wire = fretDistance(frame, fret);
  const prev = fretDistance(frame, fret - 1);
  return { fret, gap: Math.max(0, Math.min(1, (wire - s) / (wire - prev))) };
}

/** Where to fret a note: just behind the wire, on its string. Strings run 1 (low) to `count`. */
export function noteTarget(frame: NeckFrame, string: number, fret: number, count = 4): Point {
  const s = fret <= 0 ? -frame.scale * 0.01 : fretDistance(frame, fret) - 0.3 * (fretDistance(frame, fret) - fretDistance(frame, fret - 1));
  const half = neckHalfWidth(frame, s) * 0.75;
  // The lowest string is the top one, nearest the player's head.
  const k = count > 1 ? (string - 1) / (count - 1) : 0.5;
  const t = topSide(frame) * half * (1 - 2 * k);
  return {
    x: frame.origin.x + frame.along.x * s + frame.across.x * t,
    y: frame.origin.y + frame.along.y * s + frame.across.y * t,
  };
}

/** Bend of a joint, degrees: 0 = straight. */
export function bendDeg(a: Point, b: Point, c: Point): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
  const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z ?? 0) - (b.z ?? 0) };
  const dot = v1.x * v2.x + v1.y * v2.y + v1.z * v2.z;
  const n = Math.hypot(v1.x, v1.y, v1.z) * Math.hypot(v2.x, v2.y, v2.z);
  if (n < 1e-9) return 0;
  return 180 - (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
}

export interface Hand {
  /** 21 points, px. */
  points: Point[];
  /** MediaPipe's confidence for this hand, 0..1. */
  score: number;
}

/** Of the hands in view, the one on the neck between the nut and about fret 15. */
export function pickFrettingHand(frame: NeckFrame, hands: readonly Hand[]): Hand | null {
  let best: Hand | null = null;
  let bestD = Infinity;
  for (const h of hands) {
    const knuckle = project(frame, h.points[9]);
    if (knuckle.s < -frame.scale * 0.08 || knuckle.s > frame.scale * 0.62) continue;
    const d = Math.abs(knuckle.t);
    if (d < bestD) {
      best = h;
      bestD = d;
    }
  }
  return best;
}

export type PostureFlag = "curled" | "flying" | "thumb_over";

export interface FingerReading {
  finger: FingerName;
  /** Along the neck from the nut, px. */
  s: number;
  fret: number;
  gap: number;
  /** Across the neck, signed, px; positive toward the low string. */
  t: number;
  onNeck: boolean;
  /** Beyond the neck edge, share of scale length (0 when on it). */
  lift: number;
  bendDeg: number;
}

export interface HandReading {
  ok: boolean;
  score: number;
  fingers: FingerReading[];
  /** The low string's side of the neck: +1 or −1 across it (see `topSide`). */
  topSign: number;
  thumbOver: boolean;
  /** Flags on free fingers (and the thumb) in this frame. */
  flags: Array<{ flag: PostureFlag; finger: FingerName | "thumb" }>;
}

export function readHand(frame: NeckFrame, hand: Hand | null): HandReading {
  if (!hand || hand.score < HAND.minScore) {
    return { ok: false, score: hand?.score ?? 0, fingers: [], topSign: topSide(frame), thumbOver: false, flags: [] };
  }
  const p = hand.points;
  const topSign = topSide(frame);
  const fingers: FingerReading[] = FINGERS.map((finger) => {
    const [mcp, pip, dip, tip] = FINGER_JOINTS[finger];
    const pos = project(frame, p[tip]);
    const half = neckHalfWidth(frame, pos.s);
    const outside = Math.max(0, Math.abs(pos.t) - half);
    const { fret, gap } = fretAt(frame, pos.s);
    return {
      finger,
      s: pos.s,
      fret,
      gap,
      t: pos.t * topSign,
      onNeck: Math.abs(pos.t) <= half * 1.15 && pos.s > -frame.scale * 0.02,
      lift: outside / frame.scale,
      bendDeg: Math.round(bendDeg(p[mcp], p[pip], p[dip]) + bendDeg(p[pip], p[dip], p[tip])),
    };
  });
  const thumb = project(frame, p[THUMB_TIP]);
  // The thumb tip over the low string's side, above the neck's middle.
  const thumbOver = thumb.t * topSign > neckHalfWidth(frame, thumb.s) * 0.5;

  const flags: HandReading["flags"] = [];
  for (const f of fingers) {
    if (f.onNeck) continue;
    if (f.bendDeg >= HAND.curledDeg) flags.push({ flag: "curled", finger: f.finger });
    else if (f.lift >= HAND.flyingBeyond) flags.push({ flag: "flying", finger: f.finger });
  }
  if (thumbOver) flags.push({ flag: "thumb_over", finger: "thumb" });
  return { ok: true, score: hand.score, fingers, topSign, thumbOver, flags };
}

/** Which finger is on a note's fret, when clear enough to say. */
export function fingerOnNote(
  frame: NeckFrame,
  reading: HandReading,
  string: number,
  fret: number,
  stringCount = 4,
): { finger: FingerName | "unknown"; gap: number | null } {
  if (!reading.ok || fret <= 0) return { finger: "unknown", gap: null };
  const target = project(frame, noteTarget(frame, string, fret, stringCount));
  const spacing = fretDistance(frame, fret) - fretDistance(frame, fret - 1);
  let best: FingerReading | null = null;
  let bestD = Infinity;
  for (const f of reading.fingers) {
    if (!f.onNeck) continue;
    // Along the neck is what tells frets apart; across matters less (strings are close).
    const along = Math.abs(f.s - target.s);
    if (along < bestD) {
      best = f;
      bestD = along;
    }
  }
  if (!best || bestD > spacing * HAND.onFretSpacings || best.fret !== fret) return { finger: "unknown", gap: null };
  return { finger: best.finger, gap: Math.round(best.gap * 100) / 100 };
}

export interface Habit {
  flag: PostureFlag;
  finger: FingerName | "thumb";
  /** On how many notes of the take. */
  notes: number;
  /** Which expected notes it happened on (ids), at most 8. */
  noteIds: number[];
}

/**
 * Flags seen on single notes become habits once they repeat across several
 * notes of the take. One stray frame never makes a habit.
 */
export function habitsOf(perNote: ReadonlyArray<{ noteId: number; flags: HandReading["flags"] }>): Habit[] {
  const by = new Map<string, Habit>();
  for (const { noteId, flags } of perNote) {
    const seen = new Set<string>();
    for (const f of flags) {
      const key = `${f.flag}:${f.finger}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const h = by.get(key) ?? { flag: f.flag, finger: f.finger, notes: 0, noteIds: [] };
      h.notes++;
      if (h.noteIds.length < 8) h.noteIds.push(noteId);
      by.set(key, h);
    }
  }
  return [...by.values()].filter((h) => h.notes >= HAND.habitNotes).sort((a, b) => b.notes - a.notes);
}

/** Fingertip targets for a hand shape at a fret: one finger per fret, for the ghost guide. */
export function ghostTargets(frame: NeckFrame, string: number, fret: number, stringCount = 4): Array<{ finger: FingerName; at: Point }> {
  const base = Math.max(1, fret);
  return FINGERS.map((finger, i) => ({ finger, at: noteTarget(frame, string, base + i, stringCount) }));
}

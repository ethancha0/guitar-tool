/**
 * An edit: which parts of a take or file to save, and how they should sound and
 * look. A small set of numbers beside the recording, which is never changed.
 * Pure. See docs/recording-studio-plan.md, step 3.
 *
 * All times are seconds in the recording ("source time"). Cutting the middle out
 * takes the same stretch from the picture, the bass and the song, so the bass
 * stays in time with the song on both sides.
 */

export interface Span {
  from: number;
  to: number;
}

/** One stretch that becomes a file of its own. */
export interface EditPart extends Span {
  id: number;
  /** "" for its number. */
  name: string;
  /** Left out of the middle. In order; ones outside the part are kept but do nothing. */
  cuts: Span[];
}

export interface Edit {
  version: 1;
  /** At least one. */
  parts: EditPart[];
  bassDb: number;
  songDb: number;
  bassOn: boolean;
  songOn: boolean;
  clean: boolean;
  /** How much later the bass sits against the song than it was recorded. */
  nudgeMs: number;
  /** Seconds, for every part. */
  fadeIn: number;
  fadeOut: number;
  /** Cropped to 9:16. */
  tall: boolean;
  /** Which part of a wide picture the crop shows: 0 its left, 1 its right. */
  cropX: number;
}

/** The shortest part, and the shortest piece between two cuts. */
export const MIN_PART = 0.5;
export const MIN_PIECE = 0.1;
export const MIN_CUT = 0.05;
export const MAX_FADE = 3;
export const MAX_NUDGE_MS = 300;
export const DB_RANGE = { min: -30, max: 6 } as const;
export const MAX_PARTS = 50;
const MAX_NAME = 60;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** `range`: what to start from, such as only the stretch that was filmed. */
export function newEdit(range: Span): Edit {
  return {
    version: 1,
    parts: [{ id: 1, name: "", from: range.from, to: range.to, cuts: [] }],
    bassDb: 0,
    // What the player and the library play the song at.
    songDb: -5,
    bassOn: true,
    songOn: true,
    clean: true,
    nudgeMs: 0,
    fadeIn: 0,
    fadeOut: 0,
    tall: false,
    cropX: 0.5,
  };
}

const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A saved edit, checked and brought within `length`; null when it isn't one. */
export function readEdit(x: unknown, length: number): Edit | null {
  if (!x || typeof x !== "object") return null;
  const e = x as Partial<Edit>;
  if (e.version !== 1 || !Array.isArray(e.parts)) return null;
  const span = (s: Partial<Span> | null): s is Span => !!s && isNumber(s.from) && isNumber(s.to) && s.to > s.from;
  const parts = e.parts
    .filter((p) => span(p) && isNumber(p.id) && p.from < length - MIN_PART)
    .map((p) => ({
      id: p.id,
      name: typeof p.name === "string" ? p.name.slice(0, MAX_NAME) : "",
      from: Math.max(0, p.from),
      to: Math.min(length, p.to),
      cuts: (Array.isArray(p.cuts) ? p.cuts : []).filter(span).map(({ from, to }) => ({ from, to })),
    }))
    .slice(0, MAX_PARTS);
  if (!parts.length) return null;
  const d = newEdit({ from: 0, to: length });
  const num = (v: unknown, or: number, lo: number, hi: number) => (isNumber(v) ? clamp(v, lo, hi) : or);
  const on = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
  return {
    version: 1,
    parts,
    bassDb: num(e.bassDb, d.bassDb, DB_RANGE.min, DB_RANGE.max),
    songDb: num(e.songDb, d.songDb, DB_RANGE.min, DB_RANGE.max),
    bassOn: on(e.bassOn, true),
    songOn: on(e.songOn, true),
    clean: on(e.clean, true),
    nudgeMs: num(e.nudgeMs, 0, -MAX_NUDGE_MS, MAX_NUDGE_MS),
    fadeIn: num(e.fadeIn, 0, 0, MAX_FADE),
    fadeOut: num(e.fadeOut, 0, 0, MAX_FADE),
    tall: on(e.tall, false),
    cropX: num(e.cropX, 0.5, 0, 1),
  };
}

// --- time ------------------------------------------------------------------

/** What is left of a part once its cuts are out. Never empty. */
export function keptSpans(part: Pick<EditPart, "from" | "to" | "cuts">): Span[] {
  const out: Span[] = [];
  let at = part.from;
  for (const c of [...part.cuts].sort((a, b) => a.from - b.from)) {
    if (c.to <= at || c.from >= part.to) continue;
    if (c.from - at >= MIN_PIECE) out.push({ from: at, to: c.from });
    at = Math.max(at, c.to);
  }
  if (part.to - at >= MIN_PIECE) out.push({ from: at, to: part.to });
  return out.length ? out : [{ from: part.from, to: part.to }];
}

export const spansLength = (spans: readonly Span[]) => spans.reduce((s, x) => s + x.to - x.from, 0);
export const partLength = (part: EditPart) => spansLength(keptSpans(part));

/** Seconds into the finished file, for a moment in the recording. One that was cut gives where the cut is. */
export function toFileTime(spans: readonly Span[], sec: number): number {
  let out = 0;
  for (const s of spans) {
    if (sec < s.from) return out;
    if (sec < s.to) return out + sec - s.from;
    out += s.to - s.from;
  }
  return out;
}

/** The moment in the recording, for seconds into the finished file. */
export function toSourceTime(spans: readonly Span[], fileSec: number): number {
  let left = Math.max(0, fileSec);
  for (const s of spans) {
    const length = s.to - s.from;
    if (left < length) return s.from + left;
    left -= length;
  }
  return spans[spans.length - 1].to;
}

/** How loud and bright a moment of the finished file is, 0 to 1. */
export function fadeAt(fileSec: number, length: number, fades: Pick<Edit, "fadeIn" | "fadeOut">): number {
  // Both must fit in a short part.
  const scale = Math.min(1, length / Math.max(1e-6, fades.fadeIn + fades.fadeOut));
  const up = fades.fadeIn * scale;
  const down = fades.fadeOut * scale;
  return clamp(Math.min(up > 0 ? fileSec / up : 1, down > 0 ? (length - fileSec) / down : 1), 0, 1);
}

// --- changing ----------------------------------------------------------------

export const withPart = (edit: Edit, id: number, change: (p: EditPart) => EditPart): Edit => ({
  ...edit,
  parts: edit.parts.map((p) => (p.id === id ? change(p) : p)),
});

export function moveEdge(part: EditPart, edge: "from" | "to", sec: number, length: number): EditPart {
  return edge === "from"
    ? { ...part, from: clamp(sec, 0, part.to - MIN_PART) }
    : { ...part, to: clamp(sec, part.from + MIN_PART, length) };
}

/** Cuts that do something, in order, with where each sits in `part.cuts`. */
export function activeCuts(part: EditPart): Array<Span & { index: number }> {
  return part.cuts
    .map((c, index) => ({ ...c, index }))
    .filter((c) => c.to > part.from && c.from < part.to)
    .sort((a, b) => a.from - b.from);
}

/** Takes `sec` seconds out from `at`. Null when there is no room for it there. */
export function addCut(part: EditPart, at: number, sec: number): EditPart | null {
  const others = activeCuts(part);
  if (others.some((c) => at >= c.from && at < c.to)) return null;
  const before = others.filter((c) => c.to <= at).pop()?.to ?? part.from;
  const after = others.find((c) => c.from > at)?.from ?? part.to;
  const from = Math.max(at, before + MIN_PIECE);
  const to = Math.min(from + sec, after - MIN_PIECE);
  return to - from >= MIN_CUT ? { ...part, cuts: [...part.cuts, { from, to }] } : null;
}

export function moveCut(part: EditPart, index: number, edge: "from" | "to", sec: number): EditPart {
  const cut = part.cuts[index];
  const others = activeCuts(part).filter((c) => c.index !== index);
  const lo = (others.filter((c) => c.to <= cut.from).pop()?.to ?? part.from) + MIN_PIECE;
  const hi = (others.find((c) => c.from >= cut.to)?.from ?? part.to) - MIN_PIECE;
  const next =
    edge === "from" ? { ...cut, from: clamp(sec, lo, cut.to - MIN_CUT) } : { ...cut, to: clamp(sec, cut.from + MIN_CUT, hi) };
  return { ...part, cuts: part.cuts.map((c, i) => (i === index ? next : c)) };
}

export const removeCut = (part: EditPart, index: number): EditPart => ({
  ...part,
  cuts: part.cuts.filter((_, i) => i !== index),
});

/** Nothing has been picked out yet: the one part is the whole recording. */
export function isWhole(edit: Edit, range: Span): boolean {
  const [p] = edit.parts;
  return edit.parts.length === 1 && !p.cuts.length && !p.name && Math.abs(p.from - range.from) < 0.01 && Math.abs(p.to - range.to) < 0.01;
}

/**
 * A new part from `at`. The first one picked takes the place of "the whole
 * recording"; later ones are added. Null at the very end, or when there are too many.
 */
export function addPart(edit: Edit, at: number, sec: number, range: Span): { edit: Edit; id: number } | null {
  const from = clamp(at, 0, range.to);
  const to = Math.min(range.to, from + sec);
  if (to - from < MIN_PART) return null;
  const first = isWhole(edit, range);
  if (!first && edit.parts.length >= MAX_PARTS) return null;
  const id = Math.max(...edit.parts.map((p) => p.id)) + 1;
  const part: EditPart = { id, name: "", from, to, cuts: [] };
  const parts = (first ? [part] : [...edit.parts, part]).sort((a, b) => a.from - b.from);
  return { edit: { ...edit, parts }, id };
}

/** The last one can't go: it becomes the whole recording again. */
export function removePart(edit: Edit, id: number, range: Span): Edit {
  const parts = edit.parts.filter((p) => p.id !== id);
  return { ...edit, parts: parts.length ? parts : newEdit(range).parts };
}

export const partName = (edit: Edit, part: EditPart): string => {
  if (part.name) return part.name;
  return edit.parts.length === 1 ? "" : `Part ${edit.parts.indexOf(part) + 1}`;
};

/** The nearest of `lines` within `within` seconds, else `sec` itself. */
export function snapTo(sec: number, lines: readonly number[], within: number): number {
  let best = sec;
  let gap = within;
  for (const l of lines) {
    const d = Math.abs(l - sec);
    if (d <= gap) {
      gap = d;
      best = l;
    }
  }
  return best;
}

/**
 * How well one part of a cut follows another: key, tempo, loudness and harmony, each judged
 * on its own from what the tab and the recording say. Where they say nothing the answer is
 * "unknown", never a guess. Pure.
 *
 * It can't hear a word cut in half or a cymbal chopped off. That is for the ears.
 */

import type { CutTimeline } from "./cutTimeline";
import type { SongGrid } from "./songGrid";
import { findKey, fitsScale, similarity, sumChroma, type BarHarmony } from "./songHarmony";

/** What is known about a song, for judging joins and suggesting cuts. */
export interface SongFacts {
  /** One for each written bar. */
  harmony: readonly BarHarmony[];
  /** Loudness of each played bar in the recording, dB. Null where it has none. */
  loudness: ReadonlyArray<number | null>;
}

export type Rating = "good" | "ok" | "rough" | "unknown";

export interface Judgement {
  rating: Rating;
  /** In plain words, for the player. */
  reason: string;
}

export interface JoinScore {
  key: Judgement;
  tempo: Judgement;
  loudness: Judgement;
  harmony: Judgement;
  /** The worst of the four that are known. */
  overall: Rating;
  /** Why it is rough, when it is. */
  problem: string | null;
  /** 0 is nothing against it. For comparing joins. */
  cost: number;
}

/** Bars each side that settle the key. */
const KEY_BARS = 8;
/** Bars each side that settle the tempo. */
const TEMPO_BARS = 2;
/** A key has to beat the others by this much to be called one. */
const KEY_MARGIN = 0.03;
/** This much of the notes belong to the other side's key: then it's the same key. */
const SAME_KEY_FIT = 0.93;

/** From the end of bars `[.., endBar)` to the start of bars `[startBar, ..)`. */
export function scoreJoin(
  before: { startBar: number; endBar: number },
  after: { startBar: number; endBar: number },
  grid: SongGrid,
  facts: SongFacts,
): JoinScore {
  const chromaOf = (from: number, to: number) =>
    sumChroma(grid.bars.slice(Math.max(0, from), to).map((b) => facts.harmony[b.barIndex]));
  const left = chromaOf(Math.max(before.startBar, before.endBar - KEY_BARS), before.endBar);
  const right = chromaOf(after.startBar, Math.min(after.endBar, after.startBar + KEY_BARS));
  const parts = {
    key: judgeKey(left, right),
    tempo: judgeTempo(before, after, grid),
    loudness: judgeLoudness(facts.loudness[before.endBar - 1], facts.loudness[after.startBar]),
    harmony: judgeHarmony(
      left,
      grid.bars[before.endBar] ? chromaOf(before.endBar, before.endBar + 1) : null,
      chromaOf(after.startBar, after.startBar + 1),
    ),
  };
  const all = [parts.key, parts.tempo, parts.harmony, parts.loudness];
  const rough = all.filter((j) => j.rating === "rough");
  const overall: Rating = rough.length
    ? "rough"
    : all.some((j) => j.rating === "ok")
      ? "ok"
      : all.every((j) => j.rating === "unknown")
        ? "unknown"
        : "good";
  const COST: Record<Rating, number> = { good: 0, unknown: 0.4, ok: 0.4, rough: 2 };
  return {
    ...parts,
    overall,
    problem: rough[0]?.reason ?? null,
    cost: all.reduce((sum, j) => sum + COST[j.rating], 0),
  };
}

/** Every join of a cut that is one, by entry id. */
export function scoreJoins(tl: CutTimeline, grid: SongGrid, facts: SongFacts): Map<string, JoinScore> {
  const barsOf = (entry: number) => {
    const bars = tl.bars.filter((b) => b.entry === entry);
    return { startBar: bars[0].songBar, endBar: bars[bars.length - 1].songBar + 1 };
  };
  return new Map(
    tl.joins
      .filter((j) => !j.seamless)
      .map((j) => [tl.parts[j.entry].entry.id, scoreJoin(barsOf(j.entry - 1), barsOf(j.entry), grid, facts)]),
  );
}

function judgeKey(left: number[], right: number[]): Judgement {
  const a = findKey(left);
  const b = findKey(right);
  if (!a || !b) return { rating: "unknown", reason: "too few notes in the tab to tell the key" };
  const same =
    a.scale === b.scale ||
    (fitsScale(right, a.scale) >= SAME_KEY_FIT && fitsScale(left, b.scale) >= SAME_KEY_FIT);
  if (same) return { rating: "good", reason: "same key" };
  if (Math.min(a.margin, b.margin) < KEY_MARGIN) {
    return { rating: "unknown", reason: "the notes fit more than one key" };
  }
  const up = (((b.scale - a.scale) % 12) + 12) % 12;
  // One note apart, like C and G: songs drift between those all the time.
  if (up === 5 || up === 7) return { rating: "ok", reason: "moves to a closely related key" };
  const by = up > 6 ? 12 - up : up;
  const steps = by === 6 ? "" : ` by ${by} ${by === 1 ? "semitone" : "semitones"}`;
  if (by === 6) return { rating: "rough", reason: "key changes completely here" };
  return { rating: "rough", reason: `key goes ${up > 6 ? "down" : "up"} here${steps}` };
}

function judgeTempo(
  before: { startBar: number; endBar: number },
  after: { startBar: number; endBar: number },
  grid: SongGrid,
): Judgement {
  if (!grid.synced) return { rating: "unknown", reason: "the song isn’t lined up with its recording" };
  const bpm = (from: number, to: number) => {
    const bars = grid.bars.slice(from, to);
    const quarters = bars.reduce((n, b) => n + (b.beats * 4) / b.denominator, 0);
    const seconds = bars.reduce((n, b) => n + b.audioEnd - b.audioStart, 0);
    return seconds > 0 ? (quarters * 60) / seconds : 0;
  };
  const a = bpm(Math.max(before.startBar, before.endBar - TEMPO_BARS), before.endBar);
  const b = bpm(after.startBar, Math.min(after.endBar, after.startBar + TEMPO_BARS));
  if (!a || !b) return { rating: "unknown", reason: "no timing for these bars" };
  const change = b / a - 1;
  const way = change > 0 ? "faster" : "slower";
  if (Math.abs(change) < 0.025) return { rating: "good", reason: "same tempo" };
  if (Math.abs(change) < 0.06) return { rating: "ok", reason: `a touch ${way}` };
  return { rating: "rough", reason: `gets ${way} here, ${Math.round(a)} to ${Math.round(b)} bpm` };
}

function judgeLoudness(a: number | null | undefined, b: number | null | undefined): Judgement {
  if (a == null || b == null) return { rating: "unknown", reason: "no sound to compare" };
  const change = b - a;
  const way = change > 0 ? "louder" : "quieter";
  if (Math.abs(change) < 4) return { rating: "good", reason: "same loudness" };
  if (Math.abs(change) < 9) return { rating: "ok", reason: `gets ${way}` };
  return { rating: "rough", reason: `gets much ${way} here` };
}

/** `natural` is the bar the song itself plays next. The closer `next` is to it, the better. */
function judgeHarmony(left: number[], natural: number[] | null, next: number[]): Judgement {
  const sounds = (x: number[]) => x.some((v) => v > 0);
  if (!sounds(left) || !sounds(next)) return { rating: "unknown", reason: "no notes in the tab here" };
  if (natural && sounds(natural) && similarity(natural, next) >= 0.85) {
    return { rating: "good", reason: "same chord as the song plays next" };
  }
  const key = findKey(left);
  if (!key) return { rating: "unknown", reason: "too few notes in the tab to tell" };
  const fit = fitsScale(next, key.scale);
  if (fit >= 0.9) return { rating: "good", reason: "the next chord fits the key" };
  if (fit >= 0.65) return { rating: "ok", reason: "the next chord is a little outside the key" };
  return { rating: "rough", reason: "the next chord clashes with what came before" };
}

/** Loudness of each played bar, dB. */
export function barLoudness(grid: SongGrid, channels: readonly Float32Array[], sampleRate: number): Array<number | null> {
  return grid.bars.map((b) => {
    if (!b.recorded) return null;
    const from = Math.round(b.audioStart * sampleRate);
    const to = Math.min(channels[0]?.length ?? 0, Math.round(b.audioEnd * sampleRate));
    let sum = 0;
    for (const x of channels) for (let i = from; i < to; i++) sum += x[i] * x[i];
    const power = sum / Math.max(1, (to - from) * channels.length);
    // Below this it is silence, and how silent doesn't matter.
    return Math.max(-70, 10 * Math.log10(power + 1e-12));
  });
}

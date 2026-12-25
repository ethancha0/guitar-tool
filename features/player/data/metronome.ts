"use client";

/**
 * A metronome that plays along with the song: a click on every beat, beat 1
 * accented, and optionally a softer click on the "and" between beats.
 *
 * The beats come from the score and are mapped through the sync map, so the
 * clicks follow the recording's real tempo, the same way the cursor and the
 * synth do. Clicks are scheduled ahead on the Web Audio clock, not fired from
 * a timer, so they never drift; the timer only tops up the queue.
 *
 * Position comes from a settled `AudioClock`, the one scoring and the synth use.
 * A position read the moment playback starts runs about 50 ms ahead (see
 * `take-recording-plan.md`).
 */

import { AudioClock, type Anchor } from "./audioClock";
import { scheduleClick } from "./clickTrack";
import { meterOf } from "./counting";

export { andAtFromTripletFeel } from "./counting";
import type { SyncMap } from "./syncMap";

export interface MetronomeClick {
  /** Score time, seconds. */
  scoreTime: number;
  /** Beat 1 of a bar. */
  accent: boolean;
  /** The "and" between two beats. */
  offbeat: boolean;
}

const EPS = 1e-3;

/** A bar, as far as the clicks care. */
export interface ClickBar {
  /** Score time of the bar's first beat, seconds. */
  startSec: number;
  /** Time signature. Without it, 4/4. */
  beats?: number;
  denominator?: number;
  /**
   * Where the "and" falls, as a fraction of the click: 0.5 straight, 2/3 in a
   * swing or shuffle. From the score's triplet feel.
   */
  andAt?: number;
}

/**
 * Every click in the song, in order. `beatSec` is every beat (downbeats
 * included), one per time-signature unit; `bars` says where each bar starts
 * and how it is counted (`meterOf`, the same rule as the counting line).
 *
 * - Simple time: a click per beat, the "and" between them when `eighths`.
 * - 6/8, 9/8, 12/8: a click every third 8th, the two between them when
 *   `eighths`, so 6/8 is "1 & a 2 & a", not six equal clicks.
 * - Swing: the "and" falls at `andAt`, not halfway.
 */
export function buildClickGrid(
  beatSec: readonly number[],
  bars: readonly ClickBar[],
  opts: { eighths?: boolean } = {},
): MetronomeClick[] {
  const sorted = [...bars].sort((a, b) => a.startSec - b.startSec);
  let bar = -1;
  let inBar = 0;
  const out: MetronomeClick[] = [];
  for (let i = 0; i < beatSec.length; i++) {
    const t = beatSec[i];
    let moved = false;
    while (bar + 1 < sorted.length && sorted[bar + 1].startSec <= t + EPS) {
      bar++;
      moved = true;
    }
    inBar = moved ? 0 : inBar + 1;
    const b = bar >= 0 ? sorted[bar] : undefined;
    const accent = b !== undefined && Math.abs(b.startSec - t) <= EPS;
    const meter = meterOf(b?.beats ?? 4, b?.denominator ?? 4);

    if (meter.compound) {
      // The beats here are 8ths: every third one is the click.
      const main = inBar % 3 === 0;
      if (main) out.push({ scoreTime: t, accent, offbeat: false });
      else if (opts.eighths) out.push({ scoreTime: t, accent: false, offbeat: true });
      continue;
    }

    out.push({ scoreTime: t, accent, offbeat: false });
    if (!opts.eighths) continue;
    const next = beatSec[i + 1] ?? (i > 0 ? t + (t - beatSec[i - 1]) : null);
    if (next !== null && next - t > EPS) {
      const at = b?.andAt ?? 0.5;
      out.push({ scoreTime: t + (next - t) * at, accent: false, offbeat: true });
    }
  }
  return out;
}

/**
 * The beat rate the player hears at `scoreSec`, in beats per minute: the
 * recording's own tempo there (through the sync map), times the playback
 * speed. Null without at least two beats.
 */
export function heardBpm(
  beatSec: readonly number[],
  scoreSec: number,
  toAudioTime: (scoreSec: number) => number,
  rate = 1,
): number | null {
  if (beatSec.length < 2) return null;
  let i = 0;
  while (i < beatSec.length - 1 && beatSec[i + 1] <= scoreSec + EPS) i++;
  // A few beats either side, so one odd anchor doesn't jump the readout.
  const from = Math.max(0, Math.min(i - 2, beatSec.length - 2));
  const to = Math.min(beatSec.length - 1, from + 4);
  const gaps: number[] = [];
  for (let k = from; k < to; k++) {
    const gap = toAudioTime(beatSec[k + 1]) - toAudioTime(beatSec[k]);
    if (gap > EPS) gaps.push(gap);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const gap = gaps[gaps.length >> 1];
  const bpm = (60 / gap) * (rate > 0 ? rate : 1);
  return Number.isFinite(bpm) ? bpm : null;
}

/** First index in sorted `times` at or after `t`. */
export function firstAtOrAfter(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// --- scheduler -------------------------------------------------------------

/**
 * Long enough to ride out a throttled timer in a background tab. Clicks already
 * queued are cancelled at every seek, pause or speed change, so a long queue
 * costs nothing.
 */
const LOOKAHEAD_SEC = 1;
const TICK_MS = 50;
/**
 * A click due again this soon is the one that just sounded: the position was measured
 * again, and came out a hair before it.
 */
const REPEAT_SEC = 0.1;
/** A click this late still sounds. A better reading of the position can put one still to come up to 90 ms behind it. */
const LATE_SEC = 0.09;

export class SongMetronome {
  private readonly out: GainNode;
  private clicks: MetronomeClick[] = [];
  /** The clicks that the recording has music for, and when each falls in it. */
  private mapped: MetronomeClick[] = [];
  private audioTimes: number[] = [];
  private map: SyncMap | null = null;
  private anchor: Anchor | null = null;
  private next = 0;
  private stopAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private queued: Array<{ node: OscillatorNode; click: MetronomeClick; when: number }> = [];
  private sounded: { click: MetronomeClick; when: number } | null = null;
  private clock: AudioClock | null = null;
  private enabled = false;

  constructor(private readonly ctx: AudioContext) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(ctx.destination);
  }

  setClicks(clicks: MetronomeClick[]): void {
    this.clicks = clicks;
    this.remap();
  }

  setSyncMap(map: SyncMap | null): void {
    this.map = map;
    this.remap();
  }

  setVolume(v: number): void {
    const g = this.out.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setTargetAtTime(Math.max(0, Math.min(1, v)), this.ctx.currentTime, 0.015);
  }

  /** Off, nothing is queued at all, so it costs nothing while silent. */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    this.reschedule();
  }

  /** Recording time past which nothing clicks: the end of a loop. */
  setStopAt(audioTime: number | null): void {
    if (audioTime === this.stopAt) return;
    this.stopAt = audioTime;
    this.reschedule();
  }

  /** Follow `audio`. Returns a function that lets go of it. */
  attach(audio: HTMLAudioElement): () => void {
    this.detach();
    const clock = new AudioClock(audio, {
      context: this.ctx,
      settle: true,
      onAnchor: (a) => {
        this.anchor = clock.forSounds(a);
        this.reschedule();
      },
    });
    this.clock = clock;
    this.anchor = clock.forSounds();
    this.reschedule();
    return () => {
      if (this.clock === clock) this.detach();
    };
  }

  dispose(): void {
    this.detach();
    try {
      this.out.disconnect();
    } catch {
      /* noop */
    }
  }

  private detach(): void {
    this.clock?.dispose();
    this.clock = null;
    this.anchor = null;
    this.reschedule();
  }

  private remap(): void {
    const map = this.map;
    // Clicks the recording has no music for would all sound at once at its end.
    this.mapped = map ? this.clicks.filter((c) => map.holds(c.scoreTime)) : this.clicks;
    this.audioTimes = this.mapped.map((c) =>
      map ? map.scoreTimeToAudioTime(c.scoreTime) : c.scoreTime,
    );
    this.reschedule();
  }

  private cancelQueued(): void {
    const now = this.ctx.currentTime;
    for (const q of this.queued) {
      if (q.when <= now + 0.002) {
        this.sounded = q;
        continue;
      }
      try {
        q.node.stop();
      } catch {
        /* already stopped */
      }
    }
    this.queued = [];
  }

  private reschedule(): void {
    this.cancelQueued();
    const a = this.anchor;
    if (!this.enabled || !a || !a.running) {
      if (this.timer !== null) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    const now = a.mediaTime + Math.max(0, this.ctx.currentTime - a.ctxTime) * a.rate;
    const from = Math.max(now - LATE_SEC * a.rate, this.clock?.startedAt ?? 0);
    this.next = firstAtOrAfter(this.audioTimes, from - 0.005);
    if (this.timer === null) this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  private pump(): void {
    const a = this.anchor;
    if (!a || !a.running) return;
    const ctxNow = this.ctx.currentTime;
    const horizon = a.mediaTime + (ctxNow - a.ctxTime + LOOKAHEAD_SEC) * a.rate;
    this.queued = this.queued.filter((q) => q.when > ctxNow - 0.1);
    while (this.next < this.audioTimes.length) {
      const t = this.audioTimes[this.next];
      if (t > horizon) break;
      const click = this.mapped[this.next];
      this.next++;
      if (this.stopAt !== null && t > this.stopAt - 0.01) continue;
      const when = a.ctxTime + (t - a.mediaTime) / a.rate;
      if (when < ctxNow - LATE_SEC) continue; // missed it
      const last = this.sounded;
      if (last?.click === click && when - last.when < REPEAT_SEC) continue;
      const node = scheduleClick(
        this.ctx,
        Math.max(when, ctxNow),
        click.offbeat ? "offbeat" : click.accent,
        this.out,
      );
      this.queued.push({ node, click, when });
    }
  }
}

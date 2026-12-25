"use client";

/**
 * High-resolution audio position clock for gameplay timing.
 *
 * alphaTab's cursor updates on an animation-frame cadence and its reported
 * position is fine for the *visual* tab. Note scoring needs a tighter,
 * monotically-advancing musical clock, so this reads `AudioContext.currentTime`
 * (sample-accurate) and only uses `<audio>.currentTime` as the anchor that gets
 * re-synced on seek / rate change / play / pause.
 *
 * It is intentionally decoupled from `useBackingSync`: give it the same
 * `<audio>` element and a `SyncMap`, and it answers "what score time are we at,
 * right now, to the millisecond" without going through alphaTab at all.
 */

import type { SyncMap } from "./syncMap";

export interface Anchor {
  /** `<audio>.currentTime` (seconds) captured at `ctxTime`. */
  mediaTime: number;
  /** `AudioContext.currentTime` (seconds) at capture. */
  ctxTime: number;
  rate: number;
  running: boolean;
}

/** Pure: project the anchored media time forward by the elapsed context time. */
export function projectMediaTime(
  anchor: Anchor,
  ctxNow: number,
): number {
  if (!anchor.running) return anchor.mediaTime;
  const elapsed = Math.max(0, ctxNow - anchor.ctxTime);
  return anchor.mediaTime + elapsed * anchor.rate;
}

/**
 * Pure: recording position at an arbitrary `AudioContext` time, for stamping
 * events (a detected pluck) that happened a moment ago. Unlike
 * {@link projectMediaTime} this may look slightly *before* the anchor, so a note
 * struck just ahead of the first beat after a count-in still maps to a real
 * position instead of being clamped to the anchor.
 */
export function mediaTimeAtCtx(
  anchor: Anchor,
  ctxTime: number,
  maxLookbackSec = 0.2,
): number {
  if (!anchor.running) return anchor.mediaTime;
  const elapsed = Math.max(-maxLookbackSec, ctxTime - anchor.ctxTime);
  return anchor.mediaTime + elapsed * anchor.rate;
}

/**
 * When the element says it is playing, its sound is not moving yet: the position
 * stands still for about 50 ms (30 to 80 measured in Chromium), so a reading
 * taken then runs that far ahead for the rest of the play. It is steady within
 * 150 ms. These bound when the position is measured again, seconds after the event.
 */
const SETTLE_FROM_SEC = 0.15;
const SETTLE_TO_SEC = 0.35;
const SETTLE_POLL_MS = 12;
/** A start delay past this is a stall, not a delay to expect next time. */
const MAX_START_LAG_SEC = 0.15;

/** Pure: the middle reading, which a late or early one cannot drag along. */
export function settledOffset(readings: readonly number[]): number | null {
  if (!readings.length) return null;
  return [...readings].sort((a, b) => a - b)[readings.length >> 1];
}

export class AudioClock {
  private ctx: AudioContext;
  private el: HTMLAudioElement;
  private anchor: Anchor;
  private readonly onAnchor?: (anchor: Readonly<Anchor>, refined: boolean) => void;
  private readonly settles: boolean;
  private settleTimer: ReturnType<typeof setInterval> | null = null;
  /** The last start delay seen, expected of the next start until it is measured. */
  private startLag = 0;
  private gain: GainNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private readonly onSync = (e: Event) => {
    const starting = e.type === "playing" || e.type === "seeked";
    this.resync(this.settles && starting && !this.el.paused ? this.startLag : 0);
    if (this.settles) this.settle(starting);
  };

  constructor(
    el: HTMLAudioElement,
    opts: {
      webAudio?: boolean;
      context?: AudioContext;
      /**
       * Measure the position again once the sound is moving. On unless turned
       * off: without it the clock runs 50 ms or more ahead, by a different
       * amount after every play and seek.
       */
      settle?: boolean;
      /**
       * Told of every measured position, for callers that keep a history.
       * `refined` means a better reading of the one before, not a move.
       */
      onAnchor?: (anchor: Readonly<Anchor>, refined: boolean) => void;
    } = {},
  ) {
    this.el = el;
    this.onAnchor = opts.onAnchor;
    this.settles = opts.settle ?? true;
    this.ctx =
      opts.context ??
      new (window.AudioContext ??
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (window as any).webkitAudioContext)();

    if (opts.webAudio) {
      // Routing the element through the graph makes the clock rock-solid and
      // gives future scoring a place to hang analysers. Volume then belongs on
      // `this.gain` rather than `el.volume`.
      try {
        this.source = this.ctx.createMediaElementSource(el);
        this.gain = this.ctx.createGain();
        this.source.connect(this.gain).connect(this.ctx.destination);
      } catch {
        this.source = null;
        this.gain = null;
      }
    }

    this.anchor = {
      mediaTime: el.currentTime,
      ctxTime: this.ctx.currentTime,
      rate: el.playbackRate,
      running: !el.paused,
    };

    for (const ev of ["seeked", "ratechange", "play", "playing", "pause"]) {
      el.addEventListener(ev, this.onSync);
    }
  }

  /** Re-anchor to the element's authoritative state. Called on transport events. */
  resync(lagSec = 0): void {
    void this.ctx.resume();
    this.anchor = {
      mediaTime: this.el.currentTime - lagSec * this.el.playbackRate,
      ctxTime: this.ctx.currentTime,
      rate: this.el.playbackRate,
      running: !this.el.paused,
    };
    this.onAnchor?.(this.anchor, false);
  }

  /** For a caller that sees the clock and the sound disagree: anchor now, then measure properly. */
  remeasure(): void {
    this.resync();
    this.settle(false);
  }

  private settle(starting: boolean): void {
    if (this.settleTimer !== null) clearInterval(this.settleTimer);
    this.settleTimer = null;
    if (this.el.paused) return;
    const from = this.ctx.currentTime;
    const rate = this.el.playbackRate;
    /** What the position would have read at `from`, had it been moving. */
    const before = projectMediaTime(this.anchor, from) + (starting ? this.startLag * rate : 0);
    const readings: number[] = [];
    this.settleTimer = setInterval(() => {
      const elapsed = this.ctx.currentTime - from;
      if (elapsed >= SETTLE_FROM_SEC) readings.push(this.el.currentTime - elapsed * rate);
      if (elapsed < SETTLE_TO_SEC) return;
      clearInterval(this.settleTimer!);
      this.settleTimer = null;
      const at = settledOffset(readings)!;
      if (starting) {
        const lag = (before - at) / rate;
        this.startLag = lag > 0 && lag < MAX_START_LAG_SEC ? lag : 0;
      }
      this.anchor = { mediaTime: at + elapsed * rate, ctxTime: from + elapsed, rate, running: true };
      this.onAnchor?.(this.anchor, true);
    }, SETTLE_POLL_MS);
  }

  /** The position measurement in force. */
  get position(): Readonly<Anchor> {
    return this.anchor;
  }

  /** Best estimate of the recording position right now, in seconds. */
  now(): number {
    const projected = projectMediaTime(this.anchor, this.ctx.currentTime);
    // Never run past what the element reports it has actually played, and never
    // move backward between resyncs.
    const cap = this.el.currentTime + 0.05 * this.anchor.rate + 0.25;
    return Math.max(this.anchor.mediaTime, Math.min(projected, cap));
  }

  /**
   * Recording position at a given `AudioContext.currentTime`, which may be a
   * little in the past (e.g. when a pluck was heard). See {@link mediaTimeAtCtx}.
   */
  mediaTimeAt(ctxTime: number): number {
    return mediaTimeAtCtx(this.anchor, ctxTime);
  }

  /** `AudioContext` the clock reads, so callers can stamp events on the same clock. */
  get currentCtxTime(): number {
    return this.ctx.currentTime;
  }

  /** Score time right now, via the mapping. Monotone as long as `map` is. */
  scoreNow(map: SyncMap): number {
    return map.audioTimeToScoreTime(this.now());
  }

  /** When (recording seconds) a given score position is expected to sound. */
  expectedAudioTime(scoreTime: number, map: SyncMap): number {
    return map.scoreTimeToAudioTime(scoreTime);
  }

  get gainNode(): GainNode | null {
    return this.gain;
  }
  get audioContext(): AudioContext {
    return this.ctx;
  }

  dispose(): void {
    if (this.settleTimer !== null) clearInterval(this.settleTimer);
    for (const ev of ["seeked", "ratechange", "play", "playing", "pause"]) {
      this.el.removeEventListener(ev, this.onSync);
    }
    try {
      this.source?.disconnect();
      this.gain?.disconnect();
    } catch {
      /* noop */
    }
  }
}

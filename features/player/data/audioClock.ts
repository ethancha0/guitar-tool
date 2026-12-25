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

import { playsThroughContext } from "./audioEngine";
import type { SyncMap } from "./syncMap";

export interface Anchor {
  /** Where in the recording (seconds) what is heard at `ctxTime` comes from. */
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
 * How much further on in the song the sound is than the element says, in seconds of
 * the song. Chromium, slowing a song down with its pitch kept, plays 15 to 34 ms past
 * `currentTime` (seven songs and noise, 50% to 99%, Chromium 159), which is 50 ms of
 * waiting at half speed. At full speed, faster, or with the pitch let go, it is right.
 * Other browsers haven't been measured.
 */
const SLOWED_AHEAD_SEC = 0.024;

export function heardAheadSec(audio: HTMLMediaElement, rate = audio.playbackRate): number {
  const chromium = typeof navigator !== "undefined" && /Chrom(e|ium)\//.test(navigator.userAgent);
  return chromium && rate < 1 && audio.preservesPitch !== false ? SLOWED_AHEAD_SEC : 0;
}

/**
 * When the element says it is playing, its sound is not moving yet: the position
 * stands still for about 50 ms (30 to 80 measured in Chromium, and as much longer as
 * the output takes, like Bluetooth's), so a reading taken then runs that far ahead for
 * the rest of the play. It is measured again over `SETTLE_SEC`, `SETTLE_FROM_SEC` after
 * the event or once it has moved at the recording's pace for that long.
 */
const SETTLE_FROM_SEC = 0.15;
const SETTLE_SEC = 0.2;
const SETTLE_POLL_MS = 12;
/** Then the earlier and the later readings agree this well. One of them scatters by 5 ms. */
const STEADY_SEC = 0.012;
/** A position that is never steady is taken as it is after this long. */
const SETTLE_LIMIT_SEC = 2;
/** From "play" to the first sound, on top of the output's delay, until a play has been timed. */
const START_LAG_GUESS_SEC = 0.02;
/** A start that takes longer than this to be heard is a stall, not what to expect next time. */
const MAX_START_LAG_SEC = 0.3;
/** How many starts back to look for what to expect of the next one. */
const LAGS_KEPT = 5;
/**
 * Until its sound moves, the element's position creeps this far at most (23 ms
 * measured). Past it, what the element says is where the sound is.
 */
const CREEP_SEC = 0.03;

const EVENTS = ["seeking", "seeked", "ratechange", "play", "playing", "pause"];

/** Pure: the middle reading, which a late or early one cannot drag along. */
function middle(readings: readonly number[]): number | null {
  if (!readings.length) return null;
  return [...readings].sort((a, b) => a - b)[readings.length >> 1];
}

/** Playback starting or jumping, until the position has been measured. */
interface Start {
  /** Recording time it starts from. */
  from: number;
  /** Context time it was asked for: a jump's "seeked" can come much later on a busy page. */
  at: number;
  /** Finding the place takes time of its own, so jumps are timed apart. */
  jump: boolean;
}

export class AudioClock {
  private ctx: AudioContext;
  private el: HTMLAudioElement;
  private anchor: Anchor;
  private readonly onAnchor?: (anchor: Readonly<Anchor>, refined: boolean) => void;
  private readonly settles: boolean;
  private settleTimer: ReturnType<typeof setInterval> | null = null;
  private start: Start | null = null;
  private startedFrom: number;
  /** From asking to hearing, for the last few plays and jumps. */
  private readonly lags = { play: [] as number[], jump: [] as number[] };
  private gain: GainNode | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private readonly onSync = (e: Event) => {
    const asked = e.type === "seeking" || e.type === "play";
    const unannounced = !this.start && (e.type === "seeked" || e.type === "playing");
    if (e.type === "pause") this.start = null;
    if (asked || unannounced) {
      this.startedFrom = this.el.currentTime;
      this.start = {
        from: this.startedFrom,
        at: this.ctx.currentTime,
        jump: e.type === "seeking",
      };
    }
    if (e.type === "seeking") return; // still sounding from the old place
    this.resync();
    if (this.settles) this.settle();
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

    this.startedFrom = el.currentTime;
    this.anchor = {
      mediaTime: el.currentTime,
      ctxTime: this.ctx.currentTime,
      rate: el.playbackRate,
      running: !el.paused,
    };

    for (const ev of EVENTS) el.addEventListener(ev, this.onSync);
  }

  /** Anchor to the element's position, or on a start, to where its sound should be. */
  private resync(): void {
    void this.ctx.resume();
    const { el, start } = this;
    const now = this.ctx.currentTime;
    const rate = el.playbackRate;
    let mediaTime = el.currentTime;
    if (this.settles && start && !el.paused && mediaTime < start.from + CREEP_SEC * rate) {
      const { play, jump } = this.lags;
      const lag = (start.jump ? middle(jump) : null) ?? middle(play) ?? START_LAG_GUESS_SEC + this.soundDelaySec;
      mediaTime = Math.min(mediaTime, start.from + (now - start.at - lag) * rate);
    } else if (!start && !el.paused) mediaTime += heardAheadSec(el);
    this.anchor = { mediaTime, ctxTime: now, rate, running: !el.paused };
    this.onAnchor?.(this.anchor, false);
  }

  /** For a caller that sees the clock and the sound disagree: anchor now, then measure properly. */
  remeasure(): void {
    this.start = null;
    this.resync();
    this.settle();
  }

  private settle(): void {
    if (this.settleTimer !== null) clearInterval(this.settleTimer);
    this.settleTimer = null;
    if (this.el.paused) return;
    const from = this.ctx.currentTime;
    const rate = this.el.playbackRate;
    let readings: Array<{ at: number; value: number }> = [];
    this.settleTimer = setInterval(() => {
      const elapsed = this.ctx.currentTime - from;
      if (elapsed < SETTLE_FROM_SEC) return;
      readings = readings.filter((r) => r.at >= elapsed - SETTLE_SEC);
      readings.push({ at: elapsed, value: this.el.currentTime - elapsed * rate });
      if (elapsed < SETTLE_FROM_SEC + SETTLE_SEC) return;
      const values = readings.map((r) => r.value);
      const half = values.length >> 1;
      const drift = half ? middle(values.slice(-half))! - middle(values.slice(0, half))! : 0;
      if (Math.abs(drift) > STEADY_SEC && elapsed < SETTLE_LIMIT_SEC) return;
      clearInterval(this.settleTimer!);
      this.settleTimer = null;
      const at = middle(values)!;
      const { start } = this;
      this.start = null;
      if (start) {
        const lag = from + (start.from - at) / rate - start.at;
        const lags = start.jump ? this.lags.jump : this.lags.play;
        if (lag > -0.01 && lag < MAX_START_LAG_SEC + (this.ctx.outputLatency || 0)) lags.push(Math.max(0, lag));
        if (lags.length > LAGS_KEPT) lags.shift();
      }
      const mediaTime = at + elapsed * rate + heardAheadSec(this.el, rate);
      this.anchor = { mediaTime, ctxTime: from + elapsed, rate, running: true };
      this.onAnchor?.(this.anchor, true);
    }, SETTLE_POLL_MS);
  }

  /** The position measurement in force. */
  get position(): Readonly<Anchor> {
    return this.anchor;
  }

  /**
   * How much later than the recording a sound started on the context is heard. The
   * element says what the speakers play now, and a sound takes the output's delay to get
   * there: 30 to 40 ms in Chromium, far more over Bluetooth. When both go through the
   * context they are held up alike.
   */
  get soundDelaySec(): number {
    if (this.source !== null || playsThroughContext(this.el)) return 0;
    return this.ctx.outputLatency || 0;
  }

  /** The position for scheduling sounds that are to be heard with the recording. */
  forSounds(at: Readonly<Anchor> = this.anchor): Anchor {
    return { ...at, ctxTime: at.ctxTime - this.soundDelaySec };
  }

  /** Recording time this play started from, or last jumped to. Nothing before it is heard. */
  get startedAt(): number {
    return this.startedFrom;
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
    for (const ev of EVENTS) this.el.removeEventListener(ev, this.onSync);
    try {
      this.source?.disconnect();
      this.gain?.disconnect();
    } catch {
      /* noop */
    }
  }
}

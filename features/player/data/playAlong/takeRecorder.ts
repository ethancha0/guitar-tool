/**
 * Keeps the player's own bass while they play along, and remembers where each
 * moment of it sits in the song, so any note can be heard back afterwards.
 * Pure: samples and times go in, finished takes come out.
 *
 * Two clocks meet here. Samples arrive stamped with the audio context's time.
 * The song's position is known from markers: "at context time T the recording
 * was at M, running at rate R", one per play, seek or speed change, taken from
 * the same clock that scores the notes. What the player does at recording
 * position M reaches the samples one round-trip delay later, so that delay is
 * added when looking a moment up.
 */

/** "At context time `ctxTime` the recording was at `mediaTime`." */
export interface TakeMarker {
  ctxTime: number;
  mediaTime: number;
  rate: number;
  running: boolean;
}

/** One stretch of playing, as sound. */
export interface TakeAudio {
  sampleRate: number;
  /** As the browser delivered them: rounding to 16 bits would only add noise. */
  samples: Float32Array;
  /** Context time of the first sample. */
  startCtx: number;
  /** Context time the playing stopped; the samples run a little past it. */
  endCtx: number;
  /** Oldest first. */
  markers: TakeMarker[];
  /** Round-trip delay the notes were scored with, seconds. */
  latencySec: number;
  /**
   * The song came through `toPlaybackAudio`, so `markers` say where it really was.
   * Before December 2026 an mp3 was played as it is, and its jumps land up to 1.1 s
   * from where they say. Those takes are only in time with the file itself.
   */
  exactSong?: true;
  /**
   * A clip from a session, or a take over a cut: the song may stop, jump or loop inside
   * it, and is silent where it was paused. Any other take made with Record never spans a jump.
   */
  jumps?: true;
}

/** Kept from before playback starts, for a first note struck early. */
export const PRE_ROLL_SEC = 0.5;
/** Kept after playback stops: the delay, plus the last note ringing out. */
export const TAIL_SEC = 1;
export const MAX_TAKE_SEC = 10 * 60;
/** Anything shorter is a slip of the finger on the play button. */
export const MIN_TAKE_SEC = 1;

/** Block times land on the sample grid only to within rounding. */
const JITTER_SAMPLES = 2;

/** An append-only run of samples on the context clock. */
class SampleLog {
  private blocks: Float32Array[] = [];
  /** Context time of the first sample still held. */
  start = 0;
  length = 0;

  constructor(private readonly sr: number) {}

  get end(): number {
    return this.start + this.length / this.sr;
  }

  reset(start: number): void {
    this.blocks = [];
    this.start = start;
    this.length = 0;
  }

  private put(n: number, at: (i: number) => number): void {
    for (let i = 0; i < n; ) {
      const offset = this.length % this.sr;
      if (offset === 0) this.blocks.push(new Float32Array(this.sr));
      const block = this.blocks[this.blocks.length - 1];
      const take = Math.min(n - i, this.sr - offset);
      for (let k = 0; k < take; k++) block[offset + k] = at(i + k);
      i += take;
      this.length += take;
    }
  }

  append(samples: Float32Array): void {
    this.put(samples.length, (i) => samples[i]);
  }

  appendSilence(n: number): void {
    this.put(n, () => 0);
  }

  /** Forget whole seconds that end before `time`. */
  trimBefore(time: number): void {
    while (this.blocks.length > 1 && this.start + 1 <= time) {
      this.blocks.shift();
      this.start += 1;
      this.length -= this.sr;
    }
  }

  slice(from: number, to: number): { samples: Float32Array; start: number } {
    const a = Math.max(0, Math.min(this.length, Math.round((from - this.start) * this.sr)));
    const b = Math.max(a, Math.min(this.length, Math.round((to - this.start) * this.sr)));
    const out = new Float32Array(b - a);
    for (let i = a; i < b; ) {
      const block = this.blocks[Math.floor(i / this.sr)];
      const offset = i % this.sr;
      const take = Math.min(b - i, this.sr - offset);
      out.set(block.subarray(offset, offset + take), i - a);
      i += take;
    }
    return { samples: out, start: this.start + a / this.sr };
  }
}

/** Adds a measured position, or with `refined` corrects the last one back to where it began. */
export function addMarker(markers: TakeMarker[], marker: TakeMarker, refined: boolean): void {
  const last = markers[markers.length - 1];
  if (refined && last?.running) {
    const back = (marker.ctxTime - last.ctxTime) * marker.rate;
    markers[markers.length - 1] = { ...last, mediaTime: marker.mediaTime - back, rate: marker.rate };
  } else markers.push(marker);
}

interface Open {
  from: number;
  /** Set once the playing has stopped and only the tail is awaited. */
  endCtx: number | null;
  markers: TakeMarker[];
  latencySec: number;
  done: ((take: TakeAudio) => void) | null;
}

export class TakeRecorder {
  private readonly log: SampleLog;
  private active: Open | null = null;
  /** Stopped, waiting for their tails. */
  private closing: Open[] = [];

  constructor(private readonly sampleRate: number) {
    this.log = new SampleLog(sampleRate);
  }

  get recording(): boolean {
    return this.active !== null;
  }

  /** Input samples whose first one was heard at context time `time`. */
  push(samples: Float32Array, time: number): void {
    const log = this.log;
    this.settle(false);
    if (this.active && time - this.active.from >= MAX_TAKE_SEC) return;
    const gap = Math.round((time - log.end) * this.sampleRate);
    if (log.length === 0) log.reset(time);
    else if (Math.abs(gap) > JITTER_SAMPLES) {
      // The input skipped. Silence keeps everything after it in its place.
      if (gap > 0 && this.busy) log.appendSilence(gap);
      else if (gap > 0) log.reset(time);
      else return;
    }
    log.append(samples);
    this.settle(false);
    const oldest = Math.min(
      log.end - PRE_ROLL_SEC,
      this.active?.from ?? Infinity,
      ...this.closing.map((c) => c.from),
    );
    log.trimBefore(oldest);
  }

  /** In a take, or waiting for the tail of one. */
  get busy(): boolean {
    return this.active !== null || this.closing.length > 0;
  }

  /** Playback started at context time `ctxTime`. */
  begin(marker: TakeMarker): void {
    this.active = {
      from: marker.ctxTime - PRE_ROLL_SEC,
      endCtx: null,
      markers: [marker],
      latencySec: 0,
      done: null,
    };
  }

  /**
   * The song's position was measured: it moved, or changed speed. A `refined`
   * one is a better reading of the last, so it corrects that one back to where
   * it began instead of adding a step.
   */
  mark(marker: TakeMarker, refined = false): void {
    if (this.active) addMarker(this.active.markers, marker, refined);
  }

  /**
   * Playback stopped. `done` is called once the tail is in, or never when the
   * stretch was too short to be worth keeping.
   */
  finish(ctxTime: number, latencySec: number, done: (take: TakeAudio) => void): void {
    const take = this.active;
    this.active = null;
    if (!take || ctxTime - take.from - PRE_ROLL_SEC < MIN_TAKE_SEC) return;
    this.closing.push({ ...take, endCtx: ctxTime, latencySec, done });
  }

  /** The input is closing: hand over what there is without waiting for tails. */
  flush(): void {
    this.active = null;
    this.settle(true);
    this.log.reset(0);
  }

  private settle(now: boolean): void {
    if (!this.closing.length) return;
    const ready = this.closing.filter(
      (c) => now || this.log.end >= c.endCtx! + TAIL_SEC || c.endCtx! - c.from > MAX_TAKE_SEC,
    );
    if (!ready.length) return;
    this.closing = this.closing.filter((c) => !ready.includes(c));
    for (const c of ready) {
      const cut = this.log.slice(c.from, Math.min(c.endCtx! + TAIL_SEC, c.from + MAX_TAKE_SEC));
      if (!cut.samples.length) continue;
      c.done?.({
        sampleRate: this.sampleRate,
        samples: cut.samples,
        startCtx: cut.start,
        endCtx: c.endCtx!,
        markers: c.markers,
        latencySec: c.latencySec,
        exactSong: true,
      });
    }
  }
}

type Timeline = Pick<TakeAudio, "markers" | "endCtx">;

/** The marker in force when the recording was at `mediaTime`, and how far off it is. */
function markerFor(t: Timeline, mediaTime: number): { marker: TakeMarker; miss: number } | null {
  let best: { marker: TakeMarker; miss: number } | null = null;
  // Latest first: a later measurement of the same spot is the better one.
  for (let i = t.markers.length - 1; i >= 0; i--) {
    const m = t.markers[i];
    if (!m.running) continue;
    const until = t.markers[i + 1]?.ctxTime ?? t.endCtx;
    const last = m.mediaTime + Math.max(0, until - m.ctxTime) * m.rate;
    const miss = Math.max(0, m.mediaTime - mediaTime, mediaTime - last);
    if (miss === 0) return { marker: m, miss };
    if (!best || miss < best.miss) best = { marker: m, miss };
  }
  return best;
}

/**
 * Where in the take's samples the player answered recording position
 * `mediaTime`, seconds from the first sample. May fall outside the samples.
 */
export function takeTimeAt(take: TakeAudio, mediaTime: number): number | null {
  const found = markerFor(take, mediaTime);
  if (!found) return null;
  const { marker: m } = found;
  return m.ctxTime + (mediaTime - m.mediaTime) / m.rate + take.latencySec - take.startCtx;
}

/** Whether the take was running when the recording passed `mediaTime`. */
export function takeCovers(take: Timeline, mediaTime: number, slackSec = 0.05): boolean {
  const found = markerFor(take, mediaTime);
  return found !== null && found.miss <= slackSec;
}

/** Playback speed at a position (or overall, for a take at one speed). */
export function takeRateAt(take: Timeline, mediaTime: number): number {
  return markerFor(take, mediaTime)?.marker.rate ?? 1;
}

/** The one speed the whole take ran at, or null when it changed. */
export function takeRate(take: Pick<TakeAudio, "markers">): number | null {
  const rates = take.markers.filter((m) => m.running).map((m) => m.rate);
  return rates.length && rates.every((r) => Math.abs(r - rates[0]) < 1e-6) ? rates[0] : null;
}

/**
 * The take as it should be saved. At full speed it is laid out from 0:00 of
 * the song, with the input delay taken out, so it lines up with the recording
 * in any editor. At another speed it cannot, and is saved as played.
 */
export function takeForFile(take: TakeAudio): { samples: Float32Array; aligned: boolean } {
  if (take.jumps || takeRate(take) !== 1) return { samples: take.samples, aligned: false };
  const zero = takeTimeAt(take, 0);
  if (zero === null) return { samples: take.samples, aligned: false };
  const shift = Math.round(zero * take.sampleRate);
  if (shift >= 0) return { samples: take.samples.subarray(shift), aligned: true };
  const samples = new Float32Array(take.samples.length - shift);
  samples.set(take.samples, -shift);
  return { samples, aligned: true };
}

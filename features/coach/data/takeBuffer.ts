/**
 * The rolling buffer: the last stretch of bass input, and when a take starts
 * and ends. Pure. Everything is on the AudioContext clock, in seconds.
 *
 * A take ends after about 1.5 s with no new note and the level back near the
 * quiet floor, or when the player speaks (the caller ends it then). Raw audio
 * stays here, on the device: only numbers measured from it are ever sent.
 */

export const TAKE_SILENCE_SEC = 1.5;
/** Peak level (0..1) below which the string counts as quiet. */
export const QUIET_LEVEL = 0.02;
/** Kept in memory, seconds: longer than any take the coach judges. */
export const RING_SEC = 75;

/** A ring of mono samples, so a take can be sliced out after it ends. */
export class SampleRing {
  private readonly buf: Float32Array;
  private write = 0;
  private filled = 0;
  /** Context time of the sample just after the newest one. */
  private endTime = 0;

  constructor(
    readonly sampleRate: number,
    seconds = RING_SEC,
  ) {
    this.buf = new Float32Array(Math.round(sampleRate * seconds));
  }

  push(samples: Float32Array, time: number): void {
    const n = samples.length;
    const cap = this.buf.length;
    if (n >= cap) {
      this.buf.set(samples.subarray(n - cap));
      this.write = 0;
      this.filled = cap;
    } else {
      const first = Math.min(n, cap - this.write);
      this.buf.set(samples.subarray(0, first), this.write);
      if (first < n) this.buf.set(samples.subarray(first), 0);
      this.write = (this.write + n) % cap;
      this.filled = Math.min(cap, this.filled + n);
    }
    this.endTime = time + n / this.sampleRate;
  }

  /** Context time of the oldest sample held. */
  get startTime(): number {
    return this.endTime - this.filled / this.sampleRate;
  }

  /** Samples from `t0` to `t1` (clamped to what is held), and where they start. */
  slice(t0: number, t1: number): { samples: Float32Array; startTime: number } {
    const from = Math.max(t0, this.startTime);
    const to = Math.min(t1, this.endTime);
    if (to <= from) return { samples: new Float32Array(0), startTime: from };
    const n = Math.round((to - from) * this.sampleRate);
    const backFromEnd = Math.round((this.endTime - from) * this.sampleRate);
    const cap = this.buf.length;
    const start = (((this.write - backFromEnd) % cap) + cap) % cap;
    const out = new Float32Array(n);
    const first = Math.min(n, cap - start);
    out.set(this.buf.subarray(start, start + first));
    if (first < n) out.set(this.buf.subarray(0, n - first), first);
    return { samples: out, startTime: from };
  }
}

/**
 * A take's own sound, on the player's clock. Notes are stored with the input
 * delay (`latencySec`) taken off, but the ring keeps the time each sample
 * arrived. Without moving one onto the other, every sound check starts that
 * much too early and hears the end of the note before.
 */
export function takeSound(ring: SampleRing, fromSec: number, latencySec: number, nowSec: number): { samples: Float32Array; startTime: number } {
  const { samples, startTime } = ring.slice(fromSec + latencySec, nowSec);
  return { samples, startTime: startTime - latencySec };
}

export type SegmentEvent = { type: "start"; time: number } | { type: "end"; time: number; reason: "silence" };

/**
 * Watches note onsets and the input level, and says when a take starts (the
 * first note) and ends (no note for `silenceSec`, and the string has died down).
 */
export class TakeSegmenter {
  private active = false;
  private lastNote = -Infinity;
  private quietSince: number | null = null;

  constructor(
    private readonly quietLevel = QUIET_LEVEL,
  ) {}

  get playing(): boolean {
    return this.active;
  }

  get lastNoteTime(): number {
    return this.lastNote;
  }

  note(time: number): SegmentEvent | null {
    this.lastNote = Math.max(this.lastNote, time);
    this.quietSince = null;
    if (this.active) return null;
    this.active = true;
    return { type: "start", time };
  }

  /** Call often (every block or frame) with the current peak level, and how long a silence ends this take. */
  tick(time: number, level: number, silenceSec = TAKE_SILENCE_SEC): SegmentEvent | null {
    if (!this.active) return null;
    if (level > this.quietLevel) {
      this.quietSince = null;
    } else if (this.quietSince === null) {
      this.quietSince = time;
    }
    const sinceNote = time - this.lastNote;
    // A note left ringing is still the take; it ends once it fades or after
    // twice the usual silence, whichever comes first.
    const faded = this.quietSince !== null && time - this.quietSince >= 0.3;
    if (sinceNote >= silenceSec && (faded || sinceNote >= TAKE_SILENCE_SEC * 2)) {
      this.active = false;
      return { type: "end", time, reason: "silence" };
    }
    return null;
  }

  /** End it now (the player spoke, or the exercise's click finished). */
  stop(): void {
    this.active = false;
    this.quietSince = null;
  }
}

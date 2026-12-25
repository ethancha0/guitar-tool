/**
 * A stand-in for the browser's playback, for tests that care when things sound:
 * an `<audio>` element that starts late, as real ones do, and enough of Web Audio
 * to tell which notes would really be heard. Needs vitest's fake timers.
 */
import { vi } from "vitest";

export interface Heard {
  hz: number;
  at: number;
  until: number;
}

class Param {
  value = 0;
  setValueAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
  setTargetAtTime() {}
  cancelScheduledValues() {}
}

class Node {
  constructor(readonly ctx: FakeContext) {}
  gain = new Param();
  frequency = new Param();
  detune = new Param();
  Q = new Param();
  threshold = new Param();
  knee = new Param();
  ratio = new Param();
  attack = new Param();
  release = new Param();
  playbackRate = new Param();
  curve: Float32Array | null = null;
  buffer: { length: number } | null = null;
  type = "";
  connected = true;
  onended: (() => void) | null = null;
  at = Infinity;
  until = Infinity;
  connect(to: Node) {
    return to;
  }
  disconnect() {
    this.connected = false;
  }
  start(when = 0) {
    this.at = Math.max(when, this.ctx.currentTime);
  }
  stop(when = 0) {
    this.until = Math.max(when, this.ctx.currentTime);
  }
}

export class FakeContext {
  currentTime = 100;
  /** How much later than its time on this clock a sound is heard. */
  outputLatency = 0;
  state = "running";
  destination = new Node(this);
  sampleRate = 8000;
  private oscillators: Node[] = [];
  private samples: Node[] = [];
  private silent: Node[] = [];
  resume = () => Promise.resolve();
  createGain = () => new Node(this);
  createBiquadFilter = () => new Node(this);
  createDynamicsCompressor = () => new Node(this);
  createOscillator = () => {
    const osc = new Node(this);
    this.oscillators.push(osc);
    return osc;
  };
  createConstantSource = () => {
    const source = Object.assign(new Node(this), { offset: new Param() });
    this.silent.push(source);
    return source;
  };
  createMediaElementSource = () => new Node(this);
  createWaveShaper = () => new Node(this);
  createBuffer = (_channels: number, length: number) => {
    const data = new Float32Array(length);
    return { length, getChannelData: () => data };
  };
  createBufferSource = () => {
    const source = new Node(this);
    this.samples.push(source);
    return source;
  };

  /** Let `sec` pass, a millisecond at a time. */
  run(sec: number): void {
    for (let i = 0; i < Math.round(sec * 1000); i++) {
      this.currentTime += 0.001;
      vi.advanceTimersByTime(1);
      for (const o of [...this.oscillators, ...this.samples, ...this.silent]) {
        if (o.until > this.currentTime || !o.onended) continue;
        const ended = o.onended;
        o.onended = null;
        ended();
      }
    }
  }

  /** The `TrackSynth` notes, or the clicks, that started before they were stopped, in order. */
  heard(what: "notes" | "clicks" = "notes"): Heard[] {
    const type = what === "notes" ? "sawtooth" : "square";
    return this.oscillators
      .filter((o) => o.type === type && o.at < o.until && o.at <= this.currentTime)
      .map((o) => ({ hz: o.frequency.value, at: o.at, until: o.until }))
      .sort((a, b) => a.at - b.at);
  }

  /** When each recorded sound (the string sounds' body or attack) was heard, in order. */
  heardSamples(): number[] {
    return this.samples
      .filter((s) => s.connected && s.at < s.until && s.at <= this.currentTime)
      .map((s) => s.at)
      .sort((a, b) => a - b);
  }

  get real(): AudioContext {
    return this as unknown as AudioContext;
  }
}

/**
 * An element whose sound starts `lag` seconds after it says it is playing. Until then its
 * position creeps on by `creep` at most.
 */
export class FakeAudio extends EventTarget {
  paused = true;
  playbackRate = 1;
  preservesPitch = true;
  creep = 0;
  private from = 0;
  private startedAt = 0;
  private movesAt = 0;

  constructor(
    readonly ctx: { currentTime: number },
    public lag: number,
  ) {
    super();
  }

  get currentTime(): number {
    if (this.paused) return this.from;
    const crept = Math.min(this.creep, this.ctx.currentTime - this.startedAt);
    return this.from + Math.max(0, crept, (this.ctx.currentTime - this.movesAt) * this.playbackRate);
  }

  /** When (context time) the recording's `mediaTime` is heard. */
  heardAt(mediaTime: number): number {
    return this.movesAt + (mediaTime - this.from) / this.playbackRate;
  }

  /** Start, or jump, to `at`: `events` in the order the browser sends them. */
  start(at: number, events = ["play", "playing"]): void {
    this.from = at;
    this.paused = false;
    this.startedAt = this.ctx.currentTime;
    this.movesAt = this.ctx.currentTime + this.lag;
    for (const e of events) this.dispatchEvent(new Event(e));
  }

  /**
   * Jump to `at` while playing. The browser is there after `takesSec`, but a busy
   * page only hears of it `newsSec` later.
   */
  jump(at: number, run: (sec: number) => void, takesSec = 0.02, newsSec = 0): void {
    this.from = at;
    this.movesAt = Infinity;
    this.dispatchEvent(new Event("seeking"));
    run(takesSec);
    this.movesAt = this.ctx.currentTime + this.lag;
    run(newsSec);
    for (const e of ["seeked", "playing"]) this.dispatchEvent(new Event(e));
  }

  pause(): void {
    this.from = this.currentTime;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }

  get real(): HTMLAudioElement {
    return this as unknown as HTMLAudioElement;
  }
}

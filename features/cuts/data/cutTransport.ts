"use client";

/**
 * Plays a cut from the decoded recording. Every piece is an `AudioBufferSourceNode`
 * scheduled on the `AudioContext` clock, with its crossfades drawn as gain curves, so joins
 * are placed to the sample. Timers only announce what the clock already did (the end, the
 * next pass of a loop); nothing is started by one.
 *
 * It looks like an `<audio>` element from outside (`currentTime`, `play`, `pause`,
 * `playbackRate` and the events), which is what the code that drives the tab's cursor wants.
 * All times are cut time, see `cutTimeline.ts`.
 *
 * One stretch of playing is a *run*: it starts at a known moment, and ends or is stopped. A
 * seek or a speed change stops the run and starts another. At other speeds than 1 the
 * pieces play slower or faster, pitch and all, and one stretcher over the lot puts the pitch
 * back. It answers late, so runs through it are started that much earlier.
 */

import { DECLICK_SEC, endingGain, endingWindow, pieceGain, pieceWindow, songTimeIn } from "./cutMix";
import type { CutEnding } from "./cutTypes";
import { EMPTY_TIMELINE, type CutTimeline } from "./cutTimeline";
import type { Stretcher } from "./stretcher";

export type SoundName = "original" | "noBass";

/** A recording to play the cut from. */
export interface CutSound {
  buffer: AudioBuffer;
  /** How much later its sounds are than in the original. */
  offsetSec: number;
  /** What rings after the last bar, when the cut ends that way. */
  tail: AudioBuffer | null;
}

export interface LoopPass {
  rate: number;
  /** Silence before it, for a count-in. */
  leadSec: number;
  /** Adds sound to the pass. `at(t)` is the context time of a cut time, before the start too. */
  onScheduled?: (out: AudioNode, at: (cutSec: number) => number) => void;
}

export interface PlayRange {
  from: number;
  to: number;
  /** Called for each pass, from 0. Null stops. Without it the range plays once. */
  pass?: (n: number) => LoopPass | null;
}

interface Run {
  /** Context time it is heard from and to, and the cut times those are. */
  startsAt: number;
  endsAt: number;
  from: number;
  to: number;
  rate: number;
  nodes: AudioBufferSourceNode[];
  /** Per sound, so the no-bass track can be switched in while it plays. */
  levels: Partial<Record<SoundName, GainNode>>;
  /** After the stretcher: fades the run in and out. */
  edge: GainNode;
  extra: GainNode;
  release: () => void;
}

/** Enough for the graph to be built before its first sound is due. */
const LEAD_SEC = 0.04;
/** The next pass of a loop is scheduled this long before it is due. */
const AHEAD_SEC = 0.4;
const TICK_MS = 25;
const TIMEUPDATE_MS = 250;
const RATE_MIN = 0.25;
const RATE_MAX = 2;

export class CutTransport extends EventTarget {
  readonly readyState = 4;
  private readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly stretcher: Stretcher | null;
  private tl: CutTimeline = EMPTY_TIMELINE;
  private ending: CutEnding = { type: "cut", fadeSec: 0 };
  private sounds: Partial<Record<SoundName, CutSound>> = {};
  private sound: SoundName = "original";
  private runs: Run[] = [];
  private range: PlayRange | null = null;
  private passes = 0;
  private playing = false;
  /** Where it is while it isn't playing. */
  private at = 0;
  private rate = 1;
  /** The speed to go back to after a loop that set its own. */
  private rateBefore: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastUpdate = 0;
  private level = 1;
  /** Counts starts and stops, so one that had to wait can tell it was overtaken. */
  private turn = 0;

  constructor(ctx: AudioContext, opts: { stretcher?: Stretcher | null; destination?: AudioNode } = {}) {
    super();
    this.ctx = ctx;
    this.stretcher = opts.stretcher ?? null;
    this.master = ctx.createGain();
    this.master.connect(opts.destination ?? ctx.destination);
  }

  // --- what to play ---------------------------------------------------------

  setSound(name: SoundName, sound: CutSound | null): void {
    if (sound) this.sounds[name] = sound;
    else delete this.sounds[name];
    if (this.playing) this.jump(this.currentTime);
  }

  /** Which recording is heard. Both are always playing, so switching is instant and in time. */
  selectSound(name: SoundName): void {
    this.sound = name;
    const now = this.ctx.currentTime;
    for (const run of this.runs) {
      for (const [key, gain] of Object.entries(run.levels)) {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(key === this.heardSound() ? 1 : 0, now, 0.01);
      }
    }
  }

  private heardSound(): SoundName {
    return this.sounds[this.sound] ? this.sound : "original";
  }

  /** A changed cut. Playing stops, since the place it was at may be gone. */
  setCut(tl: CutTimeline, ending: CutEnding): void {
    this.pause();
    this.tl = tl;
    this.ending = ending;
    this.range = null;
    this.at = Math.min(this.at, tl.duration);
    this.emit("durationchange");
    this.emit("timeupdate");
  }

  // --- like an audio element ------------------------------------------------

  get duration(): number {
    return this.tl.duration;
  }

  get paused(): boolean {
    return !this.playing;
  }

  get currentTime(): number {
    if (!this.playing) return this.at;
    const now = this.ctx.currentTime;
    // The newest run that has started; before the first one starts, where it will.
    let run = this.runs[0];
    for (const r of this.runs) if (r.startsAt <= now) run = r;
    if (!run) return this.at;
    // Between the passes of a loop, already at the top of the next.
    const next = this.runs[this.runs.indexOf(run) + 1];
    if (next && now >= run.endsAt) return next.from;
    return Math.max(run.from, Math.min(run.to, run.from + (now - run.startsAt) * run.rate));
  }

  set currentTime(t: number) {
    const to = Math.max(0, Math.min(this.tl.duration, Number.isFinite(t) ? t : 0));
    // Outside a loop, the loop is over.
    if (this.range && (to < this.range.from || to > this.range.to)) {
      this.range = null;
      this.ownRate();
    }
    this.emit("seeking");
    if (this.playing) this.jump(to);
    else this.at = to;
    this.emit("seeked");
    this.emit("timeupdate");
  }

  get playbackRate(): number {
    return this.rate;
  }

  set playbackRate(value: number) {
    const rate = Math.max(RATE_MIN, Math.min(RATE_MAX, value || 1));
    if (rate === this.rate) return;
    this.rate = rate;
    this.emit("ratechange");
    if (this.playing && !this.range?.pass) this.jump(null);
  }

  /** The setters by name, for components. */
  seek(cutSec: number): void {
    this.currentTime = cutSec;
  }

  setRate(rate: number): void {
    this.playbackRate = rate;
  }

  get volume(): number {
    return this.level;
  }

  set volume(v: number) {
    this.level = Math.max(0, Math.min(1, v));
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.level, now, 0.015);
  }

  /** True while a loop runs. It sets its own speed. */
  get looping(): boolean {
    return !!this.range?.pass;
  }

  /** True while part of the cut is being played on its own. */
  get inRange(): boolean {
    return this.range !== null;
  }

  /** Call from a tap or key press: browsers keep the audio off until then. */
  async play(): Promise<void> {
    if (this.playing) return;
    const from = this.at >= this.tl.duration - 0.05 ? 0 : this.at;
    await this.begin(null, from);
  }

  /** Plays part of the cut, once or round and round. Afterwards it stays where it began. */
  async playRange(range: PlayRange): Promise<void> {
    this.pause();
    await this.begin(range, range.from);
  }

  private async begin(range: PlayRange | null, from: number): Promise<void> {
    if (!this.tl.pieces.length || !this.sounds.original) return;
    const turn = ++this.turn;
    this.range = range;
    this.rateBefore = range?.pass ? this.rate : null;
    this.passes = 0;
    this.at = from;
    this.playing = true;
    this.emit("play");
    this.ctx.resume?.().catch(() => {});
    // Only the first run at another speed waits, while the stretcher loads.
    const needsStretch = this.rate !== 1 || !!range?.pass;
    if (needsStretch && this.stretcher && !this.stretcher.ready) {
      await this.loadStretcher();
      if (turn !== this.turn) return;
    }
    if (range?.pass) {
      if (!this.nextPass()) return this.pause();
    } else {
      this.start(from, range?.to ?? this.tl.duration, this.rate);
    }
    this.running();
  }

  private running(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.emit("playing");
  }

  pause(): void {
    if (!this.playing) return;
    this.turn++;
    this.at = this.currentTime;
    this.playing = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.stopRuns(this.ctx.currentTime);
    if (this.range) this.at = this.range.from;
    this.range = null;
    this.ownRate();
    this.emit("pause");
    this.emit("timeupdate");
  }

  /** Back to the speed from before a loop set its own. */
  private ownRate(): void {
    const before = this.rateBefore;
    this.rateBefore = null;
    if (before === null || before === this.rate) return;
    this.rate = before;
    this.emit("ratechange");
  }

  dispose(): void {
    this.pause();
    this.stretcher?.dispose();
    this.master.disconnect();
  }

  // --- runs -----------------------------------------------------------------

  /** Go on from `to`, or, for null, from wherever it will be when the new run takes over. */
  private jump(to: number | null): void {
    const { range } = this;
    if (range?.pass) {
      // Still waiting for the stretcher: `begin` starts the first pass.
      if (!this.runs.length) return;
      this.stopRuns(this.ctx.currentTime);
      // The same pass again, from its top.
      this.passes = Math.max(0, this.passes - 1);
      if (!this.nextPass()) this.pause();
      return;
    }
    void this.restart(to, range?.to ?? this.tl.duration);
  }

  private async restart(to: number | null, end: number): Promise<void> {
    const turn = ++this.turn;
    if (this.rate !== 1) await this.loadStretcher();
    if (turn !== this.turn) return;
    if (to !== null) {
      this.stopRuns(this.ctx.currentTime);
      this.start(to, end, this.rate);
      this.running();
      return;
    }
    // A new speed: the old run plays on until the new one takes over, on the same beat.
    const at = this.ctx.currentTime + this.leadFor(this.rate);
    const old = this.runs[this.runs.length - 1];
    const from = old
      ? Math.max(old.from, Math.min(old.to, old.from + (at - old.startsAt) * old.rate))
      : this.at;
    this.stopRuns(at);
    this.start(from, end, this.rate, at);
    this.running();
  }

  private async loadStretcher(): Promise<void> {
    if (!this.stretcher || this.stretcher.ready) return;
    await this.stretcher.load().catch((err) =>
      console.error("[cuts] could not load the stretcher, so the pitch moves with the speed", err),
    );
  }

  private leadFor(rate: number): number {
    return LEAD_SEC + (rate !== 1 && this.stretcher?.ready ? this.stretcher.latencySec : 0);
  }

  private nextPass(): boolean {
    const { range } = this;
    const pass = range?.pass?.(this.passes) ?? null;
    if (!range || !pass) return false;
    this.passes++;
    if (pass.rate !== this.rate) {
      this.rate = pass.rate;
      this.emit("ratechange");
    }
    const last = this.runs[this.runs.length - 1];
    const earliest = Math.max(this.ctx.currentTime, last?.endsAt ?? 0) + pass.leadSec;
    const run = this.start(range.from, range.to, pass.rate, earliest);
    pass.onScheduled?.(run.extra, (t) => run.startsAt + (t - run.from) / run.rate);
    return true;
  }

  /** Schedules everything heard from `from` to `to`, as soon as it can or at `earliest`. */
  private start(from: number, to: number, rate: number, earliest = 0): Run {
    const { ctx, tl, ending } = this;
    const startsAt = Math.max(ctx.currentTime + this.leadFor(rate), earliest);
    const endsAt = startsAt + Math.max(0, to - from) / rate;
    const edge = ctx.createGain();
    const extra = ctx.createGain();
    edge.connect(this.master);
    extra.connect(this.master);
    edge.gain.value = 0;
    ramp(edge.gain, 0, 1, startsAt, DECLICK_SEC / 2);
    // The cut's own ending is drawn below; stopping short of it needs a fade as well.
    if (to < tl.musicEnd - 0.001) ramp(edge.gain, 1, 0, endsAt - DECLICK_SEC, DECLICK_SEC);

    const stretch = rate !== 1 ? (this.stretcher?.connect(edge, rate) ?? null) : null;
    const late = stretch?.latencySec ?? 0;
    const mix = ctx.createGain();
    mix.connect(stretch?.input ?? edge);

    /** When to have a cut time leave its source, for it to be heard on time. */
    const when = (t: number) => startsAt - late + (t - from) / rate;
    const curve = (param: AudioParam, a: number, b: number, value: (t: number) => number) => {
      const lo = Math.max(a, from);
      const hi = Math.min(b, to);
      param.setValueAtTime(value(lo), Math.max(0, when(lo)));
      if (hi - lo < 0.0005) return;
      const points = Float32Array.from({ length: 65 }, (_, i) => value(lo + ((hi - lo) * i) / 64));
      // A hair short, so that a curve starting where this one ends doesn't overlap it.
      param.setValueCurveAtTime(points, when(lo), (hi - lo) / rate - 1e-5);
    };

    const run: Run = {
      startsAt, endsAt, from, to, rate, edge, extra, nodes: [], levels: {},
      release: stretch?.release ?? (() => {}),
    };
    for (const name of ["original", "noBass"] as const) {
      const sound = this.sounds[name];
      if (!sound) continue;
      const level = ctx.createGain();
      level.gain.value = name === this.heardSound() ? 1 : 0;
      level.connect(mix);
      run.levels[name] = level;
      const music = ctx.createGain();
      const end = endingWindow(tl, ending);
      if (end.to > from && end.from < to) {
        curve(music.gain, end.from, end.to, (t) => endingGain(tl, ending, t));
      } else {
        music.gain.value = from >= end.to ? 0 : 1;
      }
      music.connect(level);

      tl.pieces.forEach((p, i) => {
        const w = pieceWindow(tl, i);
        const lo = Math.max(w.from, from);
        const hi = Math.min(w.to, to);
        if (hi - lo < 0.001) return;
        const gain = ctx.createGain();
        const next = tl.pieces[i + 1];
        if (p.fadeIn > 0 && from < p.start + p.fadeIn / 2) {
          curve(gain.gain, w.from, p.start + p.fadeIn / 2, (t) => pieceGain(tl, i, t));
        }
        if (next && next.fadeIn > 0 && to > next.start - next.fadeIn / 2) {
          curve(gain.gain, next.start - next.fadeIn / 2, w.to, (t) => pieceGain(tl, i, t));
        }
        gain.connect(music);
        run.nodes.push(
          this.source(sound.buffer, gain, rate, when(lo), songTimeIn(p, lo) + sound.offsetSec, hi - lo),
        );
      });

      const { tail } = sound;
      const tailFrom = tl.musicEnd - DECLICK_SEC;
      if (tail && ending.type === "ring" && to > tailFrom) {
        const lo = Math.max(from, tailFrom);
        const gain = ctx.createGain();
        curve(gain.gain, tailFrom, tailFrom + DECLICK_SEC, (t) =>
          Math.max(0, Math.min(1, (t - tailFrom) / DECLICK_SEC)),
        );
        gain.connect(level);
        run.nodes.push(this.source(tail, gain, rate, when(lo), lo - tailFrom, to - lo));
      }
    }
    this.runs.push(run);
    return run;
  }

  private source(
    buffer: AudioBuffer,
    out: AudioNode,
    rate: number,
    when: number,
    offset: number,
    duration: number,
  ): AudioBufferSourceNode {
    const node = this.ctx.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = rate;
    node.connect(out);
    // A no-bass track can start later than the recording: wait for it.
    const wait = Math.max(0, -offset);
    // The duration is counted in the buffer's time, so the rate doesn't come into it.
    if (duration > wait) node.start(Math.max(0, when + wait / rate), Math.max(0, offset), duration - wait);
    return node;
  }

  /** Everything scheduled goes quiet at context time `at`. */
  private stopRuns(at: number): void {
    for (const run of this.runs) {
      if (run.startsAt >= at) {
        run.edge.disconnect();
        run.extra.disconnect();
      } else {
        const g = run.edge.gain;
        g.cancelScheduledValues(at);
        g.setTargetAtTime(0, at, DECLICK_SEC / 3);
        run.extra.gain.setTargetAtTime(0, at, DECLICK_SEC / 3);
      }
      for (const node of run.nodes) {
        try {
          node.stop(run.startsAt >= at ? 0 : at + 5 * DECLICK_SEC);
        } catch {
          /* never started */
        }
      }
      run.endsAt = Math.min(run.endsAt, at);
      const wait = Math.max(0, at - this.ctx.currentTime) * 1000 + 400;
      setTimeout(() => this.retire(run), wait);
    }
    this.runs = this.runs.filter((r) => r.startsAt < at && at > this.ctx.currentTime);
  }

  private retire(run: Run): void {
    run.release();
    run.edge.disconnect();
    run.extra.disconnect();
  }

  private tick(): void {
    const now = this.ctx.currentTime;
    for (const run of this.runs.slice(0, -1)) {
      if (run.endsAt > now - 0.3) continue;
      this.retire(run);
      this.runs = this.runs.filter((r) => r !== run);
    }
    const last = this.runs[this.runs.length - 1];
    if (last && this.range?.pass && last.endsAt - now < AHEAD_SEC && this.nextPass()) return;
    if (last && now >= last.endsAt) {
      this.finish();
      return;
    }
    if (performance.now() - this.lastUpdate > TIMEUPDATE_MS) {
      this.lastUpdate = performance.now();
      this.emit("timeupdate");
    }
  }

  private finish(): void {
    const whole = !this.range;
    this.pause();
    if (!whole) return;
    this.at = this.tl.duration;
    this.emit("ended");
  }

  private emit(type: string): void {
    this.dispatchEvent(new Event(type));
  }
}

function ramp(param: AudioParam, a: number, b: number, at: number, seconds: number): void {
  param.setValueAtTime(a, at);
  param.linearRampToValueAtTime(b, at + seconds);
}

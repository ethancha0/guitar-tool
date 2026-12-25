"use client";

/**
 * Plays the notes of `bassString.ts` through Web Audio, with the player's tone
 * sliders on the way out. Shared by the song's synth, Practice mode's own notes
 * and "Play as written" on a take.
 *
 * Notes are computed once and kept, so playing one costs two buffer sources. The
 * sliders are live nodes: moving one changes a note that is already ringing.
 */

import { BODY_LEVEL, renderBassNote, type Stroke } from "./bassString";
import { DEFAULT_SYNTH_TONE, type SynthTone } from "./synthTone";

/** Lengths worth computing. A short note must not cost four seconds of string. */
const LENGTHS_SEC = [0.7, 1.5, 4] as const;
export const NOTE_MAX_SEC = 4;
const RELEASE_SEC = 0.03;
/** About 25 MB of samples at 48 kHz; the ones used longest ago go first. */
const CACHE_MAX_SEC = 130;

interface Rendered {
  body: AudioBuffer;
  attack: AudioBuffer;
  sec: number;
}

const cache = new Map<string, Rendered>();
let cachedSec = 0;

export interface VoiceRequest {
  midi: number;
  stroke: Stroke;
  durationSec: number;
}

function lengthFor(durationSec: number): number {
  return LENGTHS_SEC.find((l) => durationSec + RELEASE_SEC * 4 <= l) ?? NOTE_MAX_SEC;
}

function keyOf(v: VoiceRequest, sampleRate: number): string {
  // A dead note is the same thump whatever it was written as.
  return v.stroke === "dead" ? `dead@${sampleRate}` : `${v.stroke}:${v.midi}:${lengthFor(v.durationSec)}@${sampleRate}`;
}

function rendered(ctx: BaseAudioContext, v: VoiceRequest): Rendered {
  const key = keyOf(v, ctx.sampleRate);
  const hit = cache.get(key);
  if (hit) {
    // Back to the young end of the map.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const note = renderBassNote(v.stroke, v.midi, lengthFor(v.durationSec), ctx.sampleRate);
  const toBuffer = (x: Float32Array) => {
    const b = ctx.createBuffer(1, x.length, ctx.sampleRate);
    b.getChannelData(0).set(x);
    return b;
  };
  const made: Rendered = {
    body: toBuffer(note.body),
    attack: toBuffer(note.attack),
    sec: (note.body.length + note.attack.length) / ctx.sampleRate,
  };
  cache.set(key, made);
  cachedSec += made.sec;
  for (const [old, r] of cache) {
    if (cachedSec <= CACHE_MAX_SEC || old === key) break;
    cache.delete(old);
    cachedSec -= r.sec;
  }
  return made;
}

/** The gains behind the sliders. Pure, so the ranges can be tested. */
export function toneGains(tone: SynthTone) {
  return {
    lowDb: (tone.low - 0.5) * 20,
    highDb: (tone.brightness - 0.5) * 26,
    /** Silent at 0, as computed in the middle, half as loud again and more at 1. */
    attack: tone.attack <= 0.5 ? tone.attack * 2 : 1 + (tone.attack - 0.5) * 2.4,
    /** The clean note steps back as the driven one comes in, harder and harder. */
    clean: 1 - tone.grit * 0.4,
    driven: tone.grit * 0.16,
    drive: 1 + tone.grit * 24,
  };
}

const WOBBLE = [0, 0.7, -0.5, 0.3, -0.9, 0.9, -0.2] as const;
/** The curve covers this much of `tanh`, so an input of 1 / DRIVE_SPAN is one unit. */
const DRIVE_SPAN = 3;

/** Soft clipping: loud peaks round off, which adds the overtones of a hot amp. */
function driveCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 1024) - 1) * DRIVE_SPAN);
  return curve;
}

export class BassVoices {
  private ctx: BaseAudioContext;
  private body: GainNode;
  private attack: GainNode;
  private low: BiquadFilterNode;
  private high: BiquadFilterNode;
  private clean: GainNode;
  private drive: GainNode;
  private driven: GainNode;
  private nodes: AudioNode[];
  private ringing = new Set<{ sources: AudioBufferSourceNode[]; gains: GainNode[] }>();
  private warming: ReturnType<typeof setTimeout> | null = null;
  private count = 0;

  /** `level`: how loud a full-strength note's body is on `out`, RMS. */
  constructor(ctx: BaseAudioContext, out: AudioNode, level: number) {
    this.ctx = ctx;
    this.body = ctx.createGain();
    this.attack = ctx.createGain();
    this.low = ctx.createBiquadFilter();
    this.low.type = "lowshelf";
    this.low.frequency.value = 130;
    this.high = ctx.createBiquadFilter();
    this.high.type = "highshelf";
    this.high.frequency.value = 900;
    this.clean = ctx.createGain();
    this.drive = ctx.createGain();
    this.driven = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve();
    const trim = ctx.createGain();
    trim.gain.value = level / BODY_LEVEL;

    this.body.connect(this.low);
    this.attack.connect(this.low);
    this.low.connect(this.high);
    this.high.connect(this.clean).connect(trim);
    // Only what's above the fundamental is driven, as bass players' pedals do:
    // clipping the lows turns the whole note to mush and eats the punch.
    const lift = ctx.createBiquadFilter();
    lift.type = "highpass";
    lift.frequency.value = 160;
    const cab = ctx.createBiquadFilter();
    cab.type = "lowpass";
    cab.frequency.value = 4200;
    this.high.connect(lift).connect(this.drive).connect(shaper).connect(cab).connect(this.driven).connect(trim);
    trim.connect(out);
    this.nodes = [this.body, this.attack, this.low, this.high, this.clean, lift, this.drive, shaper, cab, this.driven, trim];
    this.setTone(DEFAULT_SYNTH_TONE);
  }

  setTone(tone: SynthTone): void {
    const g = toneGains(tone);
    const now = this.ctx.currentTime;
    // While the context is asleep its clock stands still and a ramp would never
    // arrive, so the value is written outright.
    const awake = this.ctx.state === "running";
    const set = (p: AudioParam, v: number) => {
      p.cancelScheduledValues(now);
      if (awake) p.setTargetAtTime(v, now, 0.02);
      else p.value = v;
    };
    set(this.low.gain, g.lowDb);
    set(this.high.gain, g.highDb);
    set(this.attack.gain, g.attack);
    set(this.clean.gain, g.clean);
    set(this.drive.gain, g.drive / DRIVE_SPAN);
    set(this.driven.gain, g.driven);
  }

  /** Returns a way to take the note back before it has started. */
  play(v: VoiceRequest, velocity: number, when: number, onEnded?: () => void): () => void {
    const ctx = this.ctx;
    const dur = Math.min(v.durationSec, NOTE_MAX_SEC);
    const note = rendered(ctx, v);
    // No two plucks are the same. Small, and repeating, so a phrase is stable.
    const wobble = WOBBLE[this.count++ % WOBBLE.length];
    const level = velocity * (1 + 0.05 * wobble);
    // Dig in and the front of the note grows faster than the rest.
    const hit = velocity ** 1.4 * (1 + 0.18 * WOBBLE[(this.count + 2) % WOBBLE.length]);

    const voice = { sources: [] as AudioBufferSourceNode[], gains: [] as GainNode[] };
    const start = (buffer: AudioBuffer, gain: number, bus: GainNode) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      if (v.stroke === "slap" || v.stroke === "pop") {
        // Struck this hard, a string starts a little sharp and settles.
        source.playbackRate.setValueAtTime(1.011, when);
        source.playbackRate.setTargetAtTime(1, when, 0.03);
      }
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, when);
      source.connect(g).connect(bus);
      source.start(when);
      voice.sources.push(source);
      voice.gains.push(g);
      return { source, g };
    };

    const { source, g } = v.stroke === "dead" ? start(note.attack, hit, this.attack) : start(note.body, level, this.body);
    if (v.stroke !== "dead") {
      g.gain.setTargetAtTime(0, when + dur, RELEASE_SEC);
      source.stop(when + dur + RELEASE_SEC * 6);
      // Hammered and slid notes have no front to them.
      if (v.stroke !== "legato") start(note.attack, hit, this.attack);
    }
    this.ringing.add(voice);
    // The first source outlives the attack's, except on a note cut very short.
    source.onended = () => {
      this.ringing.delete(voice);
      for (const node of voice.gains) node.disconnect();
      onEnded?.();
    };
    return () => {
      this.ringing.delete(voice);
      for (const node of voice.gains) node.disconnect();
      for (const s of voice.sources) {
        try {
          s.stop();
        } catch {
          /* already stopped */
        }
      }
    };
  }

  /** Lets go of everything, including notes scheduled but not yet sounding. */
  stop(): void {
    const now = this.ctx.currentTime;
    for (const voice of this.ringing) {
      try {
        for (const g of voice.gains) {
          g.gain.cancelScheduledValues(now);
          g.gain.setTargetAtTime(0, now, 0.01);
        }
        for (const s of voice.sources) s.stop(now + 0.05);
      } catch {
        /* already stopped */
      }
    }
    this.ringing.clear();
  }

  /** Computes notes ahead of time, one per idle moment, so none is late. */
  prepare(list: Iterable<VoiceRequest>): void {
    if (this.warming !== null) clearTimeout(this.warming);
    this.warming = null;
    const todo = new Map<string, VoiceRequest>();
    let sec = 0;
    for (const v of list) {
      const key = keyOf(v, this.ctx.sampleRate);
      if (todo.has(key)) continue;
      sec += lengthFor(v.durationSec);
      // More would push out what was just made.
      if (sec > CACHE_MAX_SEC * 0.8) break;
      todo.set(key, v);
    }
    const queue = [...todo.values()];
    const next = () => {
      const v = queue.shift();
      this.warming = v ? setTimeout(next, 4) : null;
      if (v) rendered(this.ctx, v);
    };
    next();
  }

  dispose(): void {
    if (this.warming !== null) clearTimeout(this.warming);
    this.warming = null;
    this.stop();
    for (const n of this.nodes) n.disconnect();
  }
}

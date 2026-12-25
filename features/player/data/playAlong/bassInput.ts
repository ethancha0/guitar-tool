"use client";

/**
 * Live bass input: `getUserMedia` on the chosen interface, an AudioWorklet that
 * forwards samples with context timestamps, and the pluck detector on top.
 *
 * Echo cancellation, noise suppression and auto-gain are all switched off (they
 * mangle a plucked string), and nothing is routed to the speakers.
 */

import { getAudioContext, mediaVolumeIsSettable } from "@/features/player/data/audioEngine";
import { PluckDetector, type PitchReading, type PluckEvent } from "./pluckDetector";
import { AVERAGE, ChannelPicker, LOUDEST, TOO_LOUD } from "./inputLevel";
import type { InputChannel } from "./playAlongSettings";

export type InputErrorKind =
  | "denied"
  | "no-device"
  | "busy"
  | "insecure"
  | "unsupported"
  | "failed";

export class InputError extends Error {
  constructor(
    readonly kind: InputErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "InputError";
  }
}

export interface InputDevice {
  deviceId: string;
  label: string;
}

export interface StartOptions {
  deviceId: string;
  channel: InputChannel;
  /** Lowest note to find, Hz. Defaults to a low B. */
  minFreq?: number;
}

/** How long "too loud" stays up, so it can be read. */
const TOO_LOUD_SHOWN_MS = 4000;

const WORKLET_URL = "/worklets/bass-capture.js";
/** The most of the input's delay that browsers are taken to leave out: 18 to 25 ms measured. */
const UNREPORTED_INPUT_SEC = 0.03;
const loadedContexts = new WeakSet<BaseAudioContext>();

/** Plain-language message for an error from `getUserMedia`. */
export function describeInputError(err: unknown): InputError {
  if (err instanceof InputError) return err;
  const name = (err as { name?: string } | null)?.name;
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new InputError(
        "denied",
        "Your browser blocked the input. Allow this site to use the microphone, then look again.",
      );
    case "NotFoundError":
    case "OverconstrainedError":
      return new InputError(
        "no-device",
        "No audio input found. Plug in your interface and look again.",
      );
    case "NotReadableError":
    case "AbortError":
      return new InputError(
        "busy",
        "Another app is using that input. Close it and look again.",
      );
    default:
      return new InputError("failed", "Could not open the audio input.");
  }
}

/** Audio inputs, with real names once permission has been granted. */
export async function listInputDevices(): Promise<InputDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === "audioinput" && d.deviceId !== "")
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Input ${i + 1}` }));
}

export class BassInput {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private detector: PluckDetector | null = null;
  private readonly pluckListeners = new Set<(e: PluckEvent) => void>();
  private readonly onsetListeners = new Set<(time: number) => void>();
  private readonly unclearListeners = new Set<(time: number) => void>();
  private readonly sampleListeners = new Set<(samples: Float32Array, time: number) => void>();
  private ctx: AudioContext | null = null;
  /** Browser's own estimate of input latency, seconds. */
  private inputLatencySec = 0;

  private channel: InputChannel = "auto";
  /** What the worklet was last told to send. */
  private sending = AVERAGE;
  private picker = new ChannelPicker();
  /** Takes in progress; "auto" keeps its input while any is. */
  private readonly holders = new Set<() => boolean>();
  private loudAt = -Infinity;

  /** The input ran out of room in the last few seconds. */
  get tooLoud(): boolean {
    return performance.now() - this.loudAt < TOO_LOUD_SHOWN_MS;
  }

  /** Peak level, 0..1. */
  get level(): number {
    return this.detector?.level ?? 0;
  }

  get reading(): PitchReading | null {
    return this.detector?.reading ?? null;
  }

  get active(): boolean {
    return this.stream !== null;
  }

  /** The device the stream actually opened, for matching settings to labels. */
  get deviceId(): string {
    return this.stream?.getAudioTracks()[0]?.getSettings().deviceId ?? "";
  }

  /** The open device's name, or "" when closed. */
  get deviceLabel(): string {
    return this.stream?.getAudioTracks()[0]?.label ?? "";
  }

  /**
   * A guess at how late the bass arrives, seconds, until a calibration has been saved
   * for the device. The song's position is what is heard, so the output's delay is no
   * part of it (it is where the song goes through the context), but browsers leave out
   * some of the input's own, and on wired speakers the one makes up for the other.
   */
  get estimatedLatencySec(): number {
    const ctx = this.ctx;
    const out = ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0;
    return (mediaVolumeIsSettable() ? Math.min(out, UNREPORTED_INPUT_SEC) : out) + this.inputLatencySec;
  }

  /** A pluck whose note was named (or a legato change of note). */
  onPluck(fn: (e: PluckEvent) => void): () => void {
    this.pluckListeners.add(fn);
    return () => this.pluckListeners.delete(fn);
  }

  /** Any attack, the moment it is heard, pitch or not. Time is on the context clock. */
  onOnset(fn: (time: number) => void): () => void {
    this.onsetListeners.add(fn);
    return () => this.onsetListeners.delete(fn);
  }

  /** A pluck heard but whose note could not be made out. Time is its onset. */
  onUnclear(fn: (time: number) => void): () => void {
    this.unclearListeners.add(fn);
    return () => this.unclearListeners.delete(fn);
  }

  /**
   * The raw mono input, block by block. `time` is the context time of the first
   * sample. Copy what you keep.
   */
  onSamples(fn: (samples: Float32Array, time: number) => void): () => void {
    this.sampleListeners.add(fn);
    return () => this.sampleListeners.delete(fn);
  }

  /**
   * Opening takes a moment, and a second `start` (or a `stop`) can come before the
   * first is done. Only the newest may finish: two streams into one detector would
   * hear every note twice.
   */
  private turn = 0;
  private latest: Promise<void> | null = null;

  start(opts: StartOptions): Promise<void> {
    const mine = this.open(opts, ++this.turn);
    this.latest = mine;
    return mine;
  }

  private async open(opts: StartOptions, turn: number): Promise<void> {
    this.teardown();
    const replaced = () => turn !== this.turn;
    if (typeof window !== "undefined" && !window.isSecureContext) {
      throw new InputError("insecure", "Audio input only works on a secure (https or localhost) page.");
    }
    const ctx = getAudioContext();
    if (!ctx || !navigator.mediaDevices?.getUserMedia || !ctx.audioWorklet) {
      throw new InputError("unsupported", "This browser cannot read an audio input.");
    }
    this.ctx = ctx;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(opts.deviceId ? { deviceId: { exact: opts.deviceId } } : {}),
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
          latency: { ideal: 0 },
        } as MediaTrackConstraints,
      });
    } catch (err) {
      if (replaced()) return this.latest ?? undefined;
      // A remembered device that has been unplugged: fall back to the default.
      if (opts.deviceId && (err as { name?: string }).name === "OverconstrainedError") {
        return this.open({ ...opts, deviceId: "" }, turn);
      }
      throw describeInputError(err);
    }

    try {
      if (!loadedContexts.has(ctx)) {
        await ctx.audioWorklet.addModule(WORKLET_URL);
        loadedContexts.add(ctx);
      }
      await ctx.resume();
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      if (replaced()) return this.latest ?? undefined;
      throw new InputError("failed", "Could not start the audio input.");
    }
    if (replaced()) {
      stream.getTracks().forEach((t) => t.stop());
      return this.latest ?? undefined;
    }

    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    const latency = (track?.getSettings() as { latency?: number } | undefined)?.latency;
    this.inputLatencySec = typeof latency === "number" && latency > 0 ? latency : 0.01;

    this.detector = new PluckDetector({
      sampleRate: ctx.sampleRate,
      minFreq: opts.minFreq ?? 30,
      onOnset: (t) => this.onsetListeners.forEach((fn) => fn(t)),
      onUnclear: (t) => this.unclearListeners.forEach((fn) => fn(t)),
    });
    this.source = ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(ctx, "bass-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.setChannel(opts.channel);
    this.node.port.onmessage = (e: MessageEvent<{ time: number; samples: Float32Array; peaks: number[] }>) => {
      this.watchLevels(e.data.peaks, e.data.samples.length / ctx.sampleRate);
      for (const fn of this.sampleListeners) fn(e.data.samples, e.data.time);
      const events = this.detector?.process(e.data.samples, e.data.time) ?? [];
      for (const ev of events) for (const fn of this.pluckListeners) fn(ev);
    };
    // The worklet is only pulled while connected to a destination; a silent
    // gain keeps it running without playing the signal.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node).connect(this.sink).connect(ctx.destination);

    track?.addEventListener("ended", () => {
      void this.stop();
      this.endedListeners.forEach((fn) => fn());
    });
  }

  private readonly endedListeners = new Set<() => void>();

  /** Called when the interface is unplugged or the stream otherwise dies. */
  onEnded(fn: () => void): () => void {
    this.endedListeners.add(fn);
    return () => this.endedListeners.delete(fn);
  }

  setChannel(channel: InputChannel): void {
    this.channel = channel;
    this.picker = new ChannelPicker();
    this.send(channel === "auto" ? LOUDEST : channel === "left" ? 0 : channel === "right" ? 1 : AVERAGE);
  }

  /** While `busy` says so, a take is being kept and "auto" doesn't change input. */
  holdChannelWhile(busy: () => boolean): () => void {
    this.holders.add(busy);
    return () => this.holders.delete(busy);
  }

  private send(channel: number): void {
    this.sending = channel;
    this.node?.port.postMessage({ channel });
  }

  private watchLevels(peaks: readonly number[], blockSec: number): void {
    // Joined inputs are measured apart: one too loud is hidden in the average.
    const used = this.sending >= 0 && this.sending < peaks.length ? peaks[this.sending] : Math.max(...peaks);
    if (used >= TOO_LOUD) this.loudAt = performance.now();
    if (this.channel !== "auto") return;
    const choice = this.picker.push(peaks, blockSec, [...this.holders].some((busy) => busy()));
    if (choice !== this.sending) this.send(choice);
  }

  async stop(): Promise<void> {
    this.turn++;
    this.latest = null;
    this.teardown();
  }

  private teardown(): void {
    try {
      this.source?.disconnect();
      this.node?.disconnect();
      this.sink?.disconnect();
      if (this.node) this.node.port.onmessage = null;
    } catch {
      /* already torn down */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source = null;
    this.node = null;
    this.sink = null;
    this.detector = null;
    this.loudAt = -Infinity;
  }
}

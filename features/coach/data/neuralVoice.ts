"use client";

/**
 * The natural voice for quiet mode. Each sentence is fetched as raw 24 kHz
 * sound from `/api/coach/voice/speak` and played as it arrives, in order. When
 * it can't be had (not allowed, the monthly limit, a slow or failed request)
 * the sentence goes to the browser's own voice instead.
 */

const RATE = 24000;
/** Slower than this and the browser's voice is the better answer. */
const FIRST_SOUND_MS = 4000;

/** 16-bit little-endian samples from chunks that may split a sample in two. */
export class PcmDecoder {
  private odd: number | null = null;

  push(bytes: Uint8Array): Float32Array<ArrayBuffer> {
    const lead = this.odd === null ? 0 : 1;
    const n = (bytes.length + lead) >> 1;
    const out = new Float32Array(n);
    const at = (i: number) => (lead && i === 0 ? this.odd! : bytes[i - lead]);
    for (let i = 0; i < n; i++) {
      const v = at(i * 2) | (at(i * 2 + 1) << 8);
      out[i] = (v > 32767 ? v - 65536 : v) / 32768;
    }
    if ((bytes.length + lead) % 2 === 0) this.odd = null;
    else if (bytes.length) this.odd = bytes[bytes.length - 1];
    return out;
  }
}

export class NeuralVoice {
  private line: Promise<void> = Promise.resolve();
  private run = 0;
  private abort = new AbortController();
  private sources = new Set<AudioBufferSourceNode>();
  private playAt = 0;
  private failures = 0;

  constructor(private readonly audio: () => AudioContext | null) {}

  /** Off for the rest of the visit after a refusal, or two failures in a row. */
  get usable(): boolean {
    return this.failures < 2;
  }

  /** Says one sentence after the ones before it. Resolves true when heard, false if it couldn't be. */
  say(text: string, onSound?: () => void): Promise<boolean> {
    const run = this.run;
    // Asked for now, so it's ready when the sentence before it ends.
    const answer = this.fetchSound(text, this.abort.signal);
    const result = this.line.then(async () => (run === this.run ? this.play(await answer, run, onSound) : true));
    this.line = result.then(
      () => {},
      () => {},
    );
    return result.catch(() => false);
  }

  stop(): void {
    this.run++;
    this.abort.abort();
    this.abort = new AbortController();
    this.sources.forEach((s) => s.stop());
    this.sources.clear();
    this.playAt = 0;
    this.line = Promise.resolve();
  }

  private async fetchSound(text: string, stop: AbortSignal): Promise<ReadableStreamDefaultReader<Uint8Array> | null> {
    try {
      const res = await fetch("/api/coach/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: stop,
      });
      if (res.ok && res.body) return res.body.getReader();
      if (res.status === 403 || res.status === 402) this.failures = 2;
    } catch {
      /* the browser's voice takes over */
    }
    return null;
  }

  private async play(reader: ReadableStreamDefaultReader<Uint8Array> | null, run: number, onSound?: () => void): Promise<boolean> {
    const ctx = this.audio();
    if (!reader || !ctx) {
      if (run === this.run) this.failures++;
      return run !== this.run;
    }
    const pcm = new PcmDecoder();
    let heard = false;
    try {
      for (;;) {
        const next = heard ? reader.read() : Promise.race([reader.read(), new Promise<never>((_, no) => setTimeout(() => no(new Error("slow")), FIRST_SOUND_MS))]);
        const { value, done } = await next;
        if (run !== this.run) return true;
        if (done) break;
        const samples = pcm.push(value);
        if (!samples.length) continue;
        const buf = ctx.createBuffer(1, samples.length, RATE);
        buf.copyToChannel(samples, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        this.playAt = Math.max(this.playAt, ctx.currentTime + 0.06);
        src.start(this.playAt);
        this.playAt += buf.duration;
        this.sources.add(src);
        src.onended = () => this.sources.delete(src);
        if (!heard) onSound?.();
        heard = true;
      }
    } catch {
      void reader.cancel().catch(() => {});
      if (run !== this.run) return true;
    }
    if (!heard) {
      this.failures++;
      return false;
    }
    this.failures = 0;
    // Cut off partway it still counts as heard: starting the sentence again is worse.
    await new Promise((r) => setTimeout(r, Math.max(0, this.playAt - ctx.currentTime) * 1000));
    return true;
  }
}

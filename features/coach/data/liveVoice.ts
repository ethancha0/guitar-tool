"use client";

/**
 * Live mode's voice: the browser's end of a GPT-Live session over WebRTC. See
 * docs/ai-coach.md.
 *
 *  - It hears only the player's talking microphone, never the bass input, and
 *    never the camera. What happened on the bass reaches it as short text.
 *  - It is the mouth and ears. Anything that needs judgment is handed over to
 *    us, answered by Claude, and sent back for it to say.
 *  - Its API doesn't say when speech starts or ends, so the sound is measured.
 *  - `feed`, `flush`, `speak` and `hush` match `useVoice`, so the session can
 *    talk through either without caring which is on.
 */

import { listInputDevices } from "@/features/player/data/playAlong/bassInput";
import type { Personality } from "./protocol";
import { isYes, parseIntent } from "./intents";
import { midLine, pickVoiceMic, PhraseBuffer, SecondsMeter, SpeechMeter, SpokenWait, type HeardPhrase } from "./liveRules";

/** Back to quiet mode after this long without the player saying anything. */
export const LIVE_IDLE_DROP_MS = 3 * 60_000;
const REPORT_EVERY_MS = 60_000;
/** Nearly at the monthly cap: about a minute of live voice. */
const CAP_MARGIN_USD = 0.05;
/** The API takes up to 500 tokens per message. */
const MAX_CONTENT = 1500;

/** Whole as it is, so there's no wait for the rest of the sentence. */
const isCommand = (text: string) => isYes(text) || (parseIntent(text)?.type ?? "ask") !== "ask";

export type LiveClosed = "asked" | "idle" | "cap" | "lost";

export interface LiveVoiceHandlers {
  onPhrase: (p: HeardPhrase) => void;
  /** Words as they come in, for the screen. */
  onInterim: (text: string) => void;
  onSpeaking: (on: boolean) => void;
  /** What the coach said. `own` when it answered by itself, not with a line of ours. */
  onSaid: (text: string, own: boolean) => void;
  onCaption: (text: string) => void;
  onSpent: () => void;
  onClosed: (why: LiveClosed) => void;
  /**
   * Another voice for a line this one never says. After 20 s without talk the session is in
   * standby, and a line sent then may not be spoken at all; the take's verdict was lost that way.
   */
  unsaid?: { say: (text: string) => Promise<void>; stop: () => void };
}

export interface LiveVoiceOptions extends LiveVoiceHandlers {
  audio: AudioContext;
  bassId: string;
  micId: string;
  personality: Personality;
  context: string;
}

/** A plain sentence about why live mode didn't start. */
export class LiveVoiceError extends Error {}

interface ServerEvent {
  type?: string;
  delta?: string;
  delegation?: { id?: string };
  usage?: { seconds?: number };
  error?: { code?: string; type?: string };
}

export class LiveVoice {
  /** Same shape as `useVoice().speakingRef`. */
  readonly speakingRef = { current: false };
  private pc = new RTCPeerConnection();
  private channel: RTCDataChannel;
  private speaker = new Audio();
  private mic: MediaStream | null = null;
  private tap: { node: MediaStreamAudioSourceNode; analyser: AnalyserNode } | null = null;
  private id = "";
  private meter = new SecondsMeter(performance.now(), 0);
  private phrases = new PhraseBuffer(isCommand);
  private speech = new SpeechMeter();
  private waits: Array<{ wait: SpokenWait; done: () => void; text?: string }> = [];
  /** The provider said it stopped listening (standby). Cleared by anything heard or said. */
  private paused = false;
  /** The other voice is saying a line for us. */
  private fallback = false;
  private buffer = "";
  private answering: string | null = null;
  private said = "";
  private saidOurs = false;
  private held = false;
  private hushed = false;
  private talkedAt = performance.now();
  private reportedAt = performance.now();
  private reporting = false;
  private failedReports = 0;
  private timer = 0;
  private connected = false;
  private closed = false;
  private closing = false;
  private eventNo = 0;
  private onStarted: (() => void) | null = null;
  private onFailed: (() => void) | null = null;
  private onGone: (() => void) | null = null;

  private constructor(private readonly o: LiveVoiceOptions) {
    // The channel has to exist before the offer is made.
    this.channel = this.pc.createDataChannel("oai-events");
    this.channel.onmessage = (m) => this.receive(String(m.data));
    this.speaker.autoplay = true;
  }

  /** Connects, and resolves once the voice is ready to listen. */
  static async open(o: LiveVoiceOptions): Promise<LiveVoice> {
    const v = new LiveVoice(o);
    try {
      await v.connect();
      return v;
    } catch (err) {
      v.teardown();
      throw err instanceof LiveVoiceError ? err : new LiveVoiceError("Live mode couldn't start.");
    }
  }

  get seconds(): number {
    return this.meter.total(performance.now());
  }

  private async connect(): Promise<void> {
    const mic = pickVoiceMic(await listInputDevices(), this.o.bassId, this.o.micId);
    if (!mic) throw new LiveVoiceError("Live mode needs a microphone that isn't your bass input.");
    this.mic = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: mic.deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.pc.addTrack(this.mic.getAudioTracks()[0], this.mic);
    this.pc.ontrack = (e) => this.hearRemote(e.streams[0] ?? new MediaStream([e.track]));
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === "failed" || this.pc.connectionState === "closed") this.finish("lost");
    };
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await this.iceReady();
    const started = new Promise<void>((resolve, reject) => {
      this.onStarted = resolve;
      this.onFailed = () => reject(new LiveVoiceError("Live mode couldn't connect."));
      setTimeout(() => reject(new LiveVoiceError("The live voice didn't answer.")), 20_000);
    });
    // Handled below; this only stops a late rejection from being reported as unhandled.
    started.catch(() => {});
    const res = await fetch("/api/coach/voice/live", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sdp: this.pc.localDescription!.sdp, personality: this.o.personality, context: this.o.context }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; sdp?: string; startSeconds?: number; error?: string };
    if (!res.ok || !body.id || !body.sdp) throw new LiveVoiceError(body.error ?? "Live mode couldn't start.");
    this.id = body.id;
    const now = performance.now();
    this.meter = new SecondsMeter(now, body.startSeconds ?? 0);
    this.talkedAt = this.reportedAt = now;
    window.addEventListener("pagehide", this.onPageHide);
    await this.pc.setRemoteDescription({ type: "answer", sdp: body.sdp });
    await started;
    this.connected = true;
    this.timer = window.setInterval(() => this.tick(), 50);
  }

  private iceReady(): Promise<void> {
    if (this.pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(resolve, 2000);
      this.pc.addEventListener("icegatheringstatechange", () => {
        if (this.pc.iceGatheringState !== "complete") return;
        clearTimeout(t);
        resolve();
      });
    });
  }

  private hearRemote(stream: MediaStream): void {
    this.speaker.srcObject = stream;
    void this.speaker.play().catch(() => {});
    const node = this.o.audio.createMediaStreamSource(stream);
    const analyser = this.o.audio.createAnalyser();
    analyser.fftSize = 1024;
    // Not connected on: the speaker element plays it, this only measures.
    node.connect(analyser);
    this.tap = { node, analyser };
  }

  // --- talking -------------------------------------------------------------------

  /** What we say next answers this hand-over. An older one still open is let go. */
  answer(delegation: string | null): void {
    if (this.answering && this.answering !== delegation) this.settle(this.answering);
    this.answering = delegation;
  }

  /** Ends a hand-over that needs no spoken answer. */
  settle(delegation: string): void {
    if (this.answering === delegation) this.answering = null;
    this.send("session.thinking.append", "Already done by the app. Say nothing.", delegation);
  }

  /** Something it should know but not say. */
  note(text: string): void {
    this.send("session.thinking.append", text, null);
  }

  feed(delta: string): void {
    this.buffer += delta;
  }

  /** Has the buffered text said. Resolves once it has been heard. */
  flush(): Promise<void> {
    const text = this.buffer.trim();
    this.buffer = "";
    if (!text) {
      if (this.answering) this.settle(this.answering);
      // Already sent, maybe still being said: the count-in has to wait for that too.
      const last = this.waits[this.waits.length - 1];
      return last ? new Promise((done) => this.waits.push({ wait: last.wait, done })) : Promise.resolve();
    }
    this.hushed = false;
    this.applyVolume();
    const to = this.answering;
    this.answering = null;
    if (this.paused && this.o.unsaid) {
      // Asleep: it is told what was said, and the words go out the other way at once.
      this.send("session.thinking.append", `The app said this to the player itself: ${text}`, to);
      return this.sayOtherWay(text);
    }
    this.saidOurs = true;
    if (!this.send("session.commentary.append", text, to)) return Promise.resolve();
    return new Promise((done) => this.waits.push({ wait: new SpokenWait(performance.now(), this.speech.speaking), done, text }));
  }

  private sayOtherWay(text: string): Promise<void> {
    // If it wakes up and says the line late, that mustn't land on top of the other voice.
    this.hushed = true;
    this.applyVolume();
    this.fallback = true;
    this.setSpeaking(true);
    const end = () => {
      if (!this.fallback) return;
      this.fallback = false;
      this.setSpeaking(false);
    };
    return this.o.unsaid!.say(text).then(end, end);
  }

  speak(text: string): Promise<void> {
    this.buffer = text;
    return this.flush();
  }

  /** Quiet for the rest of what it's saying. The API has no way to stop it, so it's turned down. */
  hush(): void {
    this.buffer = "";
    if (this.answering) this.settle(this.answering);
    if (this.speech.speaking || this.waits.length) this.hushed = true;
    if (this.fallback) {
      this.fallback = false;
      this.o.unsaid?.stop();
    }
    this.applyVolume();
    this.setSpeaking(false);
    this.release();
  }

  /** Silent while the click runs, whatever it decides to say. */
  hold(on: boolean): void {
    this.held = on;
    this.applyVolume();
  }

  private applyVolume(): void {
    this.speaker.volume = this.held || this.hushed ? 0 : 1;
  }

  private setSpeaking(on: boolean): void {
    if (this.speakingRef.current === on) return;
    this.speakingRef.current = on;
    this.o.onSpeaking(on);
  }

  private release(): void {
    const all = this.waits;
    this.waits = [];
    all.forEach((w) => w.done());
  }

  // --- the session ---------------------------------------------------------------

  private send(type: string, content?: string, delegation: string | null = null): boolean {
    if (this.channel.readyState !== "open") return false;
    const event = content === undefined ? { type } : { type, content: content.slice(0, MAX_CONTENT), delegation_id: delegation };
    this.channel.send(JSON.stringify({ event_id: `fretly_${++this.eventNo}`, ...event }));
    return true;
  }

  private receive(data: string): void {
    let e: ServerEvent;
    try {
      e = JSON.parse(data) as ServerEvent;
    } catch {
      return;
    }
    const now = performance.now();
    switch (e.type) {
      case "session.started":
        this.onStarted?.();
        return;
      case "session.paused":
        this.paused = true;
        return;
      case "session.resumed":
        this.paused = false;
        return;
      case "session.input_transcript.delta":
        this.paused = false;
        this.phrases.add(e.delta ?? "", now);
        this.talkedAt = now;
        this.o.onInterim(this.phrases.current);
        return;
      case "session.output_transcript.delta":
        this.paused = false;
        this.said += e.delta ?? "";
        if (!this.held && !this.hushed) this.o.onCaption(this.said.trim());
        return;
      case "session.delegation.created":
        if (e.delegation?.id) this.phrases.handOver(e.delegation.id, now);
        return;
      case "session.usage.updated":
        this.meter.usage(e.usage?.seconds ?? NaN);
        return;
      case "session.closed":
        this.meter.usage(e.usage?.seconds ?? NaN);
        this.finish("lost");
        return;
      case "error":
        // The code only: a message could repeat what was said.
        console.warn(`[coach] live voice error: ${e.error?.code ?? e.error?.type ?? "unknown"}`);
    }
  }

  private tick(): void {
    const now = performance.now();
    if (this.tap) {
      const buf = new Float32Array(this.tap.analyser.fftSize);
      this.tap.analyser.getFloatTimeDomainData(buf);
      const rms = Math.sqrt(buf.reduce((s, x) => s + x * x, 0) / buf.length);
      const line = this.saidOurs ? this.waits.findLast((w) => w.text)?.text : undefined;
      const change = this.speech.feed(rms, now, line !== undefined && midLine(line, this.said));
      if (change === "start") {
        this.waits.forEach((w) => w.wait.start());
        if (!this.held && !this.hushed) this.setSpeaking(true);
      } else if (change === "end") {
        this.waits.forEach((w) => w.wait.end(now));
        const heard = !this.held && !this.hushed;
        // While the other voice has the line, this one stays turned down.
        if (!this.fallback) {
          this.hushed = false;
          this.applyVolume();
          this.setSpeaking(false);
        }
        const said = this.said.trim();
        if (said && heard) this.o.onSaid(said, !this.saidOurs);
        this.said = "";
        this.saidOurs = false;
      }
    }
    const over = this.waits.filter((w) => w.wait.done(now));
    if (over.length) {
      this.waits = this.waits.filter((w) => !over.includes(w));
      const lost = over.find((w) => w.text && !w.wait.heard);
      const done = () => over.forEach((w) => w.done());
      // Never said, and no click running to talk over: the words still have to be heard.
      if (lost && this.o.unsaid && !this.held) void this.sayOtherWay(lost.text!).then(done);
      else done();
    }
    const phrase = this.phrases.tick(now);
    if (phrase) {
      this.talkedAt = now;
      this.o.onInterim("");
      this.o.onPhrase(phrase);
    }
    if (now - this.reportedAt > REPORT_EVERY_MS) void this.report();
    if (now - this.talkedAt > LIVE_IDLE_DROP_MS && !this.speech.speaking) this.finish("idle");
  }

  /** Tells the server how many more seconds were used; it answers with what's left this month. */
  private async report(last = false): Promise<void> {
    const now = performance.now();
    this.reportedAt = now;
    const seconds = this.meter.due(now);
    if (!this.id || seconds < 1 || (this.reporting && !last)) return;
    this.reporting = true;
    // Taken off first, so a report on closing can't count the same seconds twice.
    this.meter.charge(seconds);
    let left: number | null = null;
    try {
      const res = await fetch("/api/coach/voice/live", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: this.id, seconds }),
        keepalive: last,
      });
      if (res.ok) left = ((await res.json()) as { leftUsd: number }).leftUsd;
    } catch {
      /* counted below */
    }
    this.reporting = false;
    if (left === null) this.meter.charge(-seconds);
    this.failedReports = left === null ? this.failedReports + 1 : 0;
    this.o.onSpent();
    // Out of money, or no longer able to tell.
    if (!last && ((left !== null && left < CAP_MARGIN_USD) || this.failedReports >= 3)) this.finish("cap");
  }

  private onPageHide = () => {
    void this.report(true);
    this.teardown();
  };

  /** Ends the session on purpose. Resolves when the last seconds are reported. */
  close(): Promise<void> {
    return this.finish("asked");
  }

  private async finish(why: LiveClosed): Promise<void> {
    if (this.closed) return;
    if (!this.connected) {
      // Still opening: `open` reports it and cleans up.
      this.onFailed?.();
      return;
    }
    if (this.closing) {
      // The "closed" message we were waiting for.
      this.onGone?.();
      return;
    }
    this.closing = true;
    window.clearInterval(this.timer);
    this.speaker.volume = 0;
    this.setSpeaking(false);
    this.release();
    if (why !== "lost" && this.send("session.close")) {
      await new Promise<void>((resolve) => {
        this.onGone = resolve;
        setTimeout(resolve, 1500);
      });
    }
    this.teardown();
    if (why !== "asked") this.o.onClosed(why);
    await this.report(true);
  }

  private teardown(): void {
    this.closed = true;
    window.clearInterval(this.timer);
    window.removeEventListener("pagehide", this.onPageHide);
    this.mic?.getTracks().forEach((t) => t.stop());
    this.tap?.node.disconnect();
    this.tap = null;
    this.speaker.srcObject = null;
    this.pc.onconnectionstatechange = null;
    this.pc.close();
  }
}

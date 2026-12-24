/**
 * The decisions behind the live voice, kept apart from WebRTC so they can be
 * tested: when a spoken phrase is over, when the coach has finished talking,
 * how many seconds to charge, and which microphone is the player's. Pure.
 */

/** No new words for this long means the player finished a phrase. */
export const PHRASE_PAUSE_MS = 700;
/** A hand-over this soon after a phrase is about that phrase. */
const HANDOVER_REACH_MS = 6000;
/** Words can arrive after the hand-over they caused; wait this long for them. */
const LATE_WORDS_MS = 1500;

export interface HeardPhrase {
  text: string;
  /** Set when the voice handed this phrase over: it is waiting for our answer. */
  delegation: string | null;
  /** This phrase was already passed on once, before it was handed over. */
  repeat: boolean;
}

/**
 * Turns the live transcript into phrases. A hand-over carries no words, so it
 * is matched to the phrase being spoken, or to the one just finished.
 */
export class PhraseBuffer {
  private words = "";
  private lastWordAt = 0;
  private last: { text: string; at: number } | null = null;
  private waiting: { id: string; at: number } | null = null;

  get current(): string {
    return this.words.trim();
  }

  add(delta: string, now: number): void {
    this.words += delta;
    this.lastWordAt = now;
  }

  handOver(id: string, now: number): void {
    this.waiting = { id, at: now };
  }

  /** Call often; returns a phrase once there is one to pass on. */
  tick(now: number): HeardPhrase | null {
    const text = this.current;
    if (text) {
      if (now - this.lastWordAt < PHRASE_PAUSE_MS) return null;
      this.words = "";
      const delegation = this.waiting?.id ?? null;
      this.waiting = null;
      this.last = delegation ? null : { text, at: now };
      return { text, delegation, repeat: false };
    }
    const w = this.waiting;
    if (!w) return null;
    if (this.last && now - this.last.at < HANDOVER_REACH_MS) {
      const said = this.last.text;
      this.last = null;
      this.waiting = null;
      return { text: said, delegation: w.id, repeat: true };
    }
    if (now - w.at < LATE_WORDS_MS) return null;
    this.waiting = null;
    return { text: "", delegation: w.id, repeat: false };
  }
}

/** Louder than this is the coach's voice; the line is silent between words. */
const VOICE_RMS = 0.006;
/** A gap this long ends its speech: longer than the pause between sentences. */
const VOICE_GAP_MS = 650;

/** The API doesn't say when the voice starts or stops, so its sound is measured. */
export class SpeechMeter {
  speaking = false;
  private loudAt = -Infinity;

  feed(rms: number, now: number): "start" | "end" | null {
    if (rms > VOICE_RMS) {
      this.loudAt = now;
      if (this.speaking) return null;
      this.speaking = true;
      return "start";
    }
    if (this.speaking && now - this.loudAt > VOICE_GAP_MS) {
      this.speaking = false;
      return "end";
    }
    return null;
  }
}

/** Waits until a line we sent has been said, so the count-in never talks over it. */
export class SpokenWait {
  private started = false;
  private quietSince: number;

  constructor(
    private readonly sentAt: number,
    /** It was already talking ("Okay.") when the line was sent. */
    private speaking: boolean,
  ) {
    this.quietSince = sentAt;
    this.wasSpeaking = speaking;
  }
  private readonly wasSpeaking: boolean;

  start(): void {
    this.started = true;
    this.speaking = true;
  }

  end(now: number): void {
    this.speaking = false;
    this.quietSince = now;
  }

  /** It began saying something after the line was sent. False once `done`: the line was never said. */
  get heard(): boolean {
    return this.started;
  }

  done(now: number): boolean {
    if (now - this.sentAt > 25_000) return true;
    if (this.speaking) return false;
    if (this.started) return true;
    // Never started: it stayed silent, or ran on from what it was saying.
    return now - this.quietSince > (this.wasSpeaking && this.quietSince > this.sentAt ? 1500 : 5000);
  }
}

/** Counts live seconds and what is still to be reported. The start is charged by the server. */
export class SecondsMeter {
  private used: number | null = null;
  constructor(
    private readonly startedAt: number,
    private charged: number,
  ) {}

  /** The provider's running total; it replaces, it doesn't add. */
  usage(seconds: number): void {
    if (Number.isFinite(seconds) && seconds >= 0) this.used = Math.max(this.used ?? 0, seconds);
  }

  /** Until the provider reports, time on the clock is the best guess. */
  total(now: number): number {
    return this.used ?? Math.max(0, (now - this.startedAt) / 1000);
  }

  due(now: number): number {
    return Math.max(0, Math.round(this.total(now) - this.charged));
  }

  charge(seconds: number): void {
    this.charged += seconds;
  }
}

export interface MicChoice {
  deviceId: string;
  label: string;
}

const BUILT_IN = /macbook|built-?in|internal|microphone array/i;
const bareLabel = (label: string) => label.replace(/^(default|communications)\s*-\s*/i, "");

/**
 * The browser's speech recognition always listens to the computer's default input. When that's
 * the interface the bass is plugged into, it never hears the player. Returns that input's name,
 * or null when it's another one, or there's no telling. A built-in mic can hear both, so it's fine.
 */
export function deafMic(devices: readonly MicChoice[], bassId: string): string | null {
  const bass = devices.find((d) => d.deviceId === bassId);
  if (!bass) return null;
  // Chrome lists the default a second time, under its own id. Others don't say which it is.
  const chosen = devices.find((d) => d.deviceId === "default") ?? (devices.length === 1 ? devices[0] : null);
  const name = bareLabel(bass.label);
  return chosen && bareLabel(chosen.label) === name && !BUILT_IN.test(name) ? name : null;
}

/**
 * The microphone for talking. Never the bass input: the live voice must not
 * hear the bass. The saved one if it's still plugged in, else a built-in mic,
 * else whatever else there is.
 */
export function pickVoiceMic(devices: readonly MicChoice[], bassId: string, savedId: string): MicChoice | null {
  const bass = devices.find((d) => d.deviceId === bassId)?.label;
  const others = voiceMics(devices, bassId);
  // "Default" can be the interface under another name.
  const usable = bass ? others.filter((d) => bareLabel(d.label) !== bareLabel(bass)) : others;
  return (
    usable.find((d) => d.deviceId === savedId) ??
    usable.find((d) => BUILT_IN.test(d.label)) ??
    usable.find((d) => /headset|headphone|airpods|earbuds/i.test(d.label)) ??
    usable[0] ??
    null
  );
}

export function voiceMics(devices: readonly MicChoice[], bassId: string): MicChoice[] {
  return devices.filter((d) => d.deviceId !== bassId);
}

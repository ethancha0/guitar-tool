/**
 * The decisions behind the live voice, kept apart from WebRTC so they can be
 * tested: when a spoken phrase is over, when the coach has finished talking,
 * how many seconds to charge, and which microphone is the player's. Pure.
 */

/** No new words for this long after a command ("again", "stop") means it's finished. */
export const PHRASE_PAUSE_MS = 700;
/** Anything else gets longer: people stop to think in the middle of a sentence. */
export const TALK_PAUSE_MS = 1400;
/** The voice handed it over, so it already heard them finish. Only late words are waited for. */
export const HANDED_PAUSE_MS = 500;
/** Words this soon after a phrase that nobody answered are the rest of that sentence. */
const SAME_SENTENCE_MS = 3000;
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
 * is matched to the phrase being spoken, or to the one just finished. A sentence
 * said with a pause in it comes back whole when it is handed over: Claude used to
 * get only the last piece.
 */
export class PhraseBuffer {
  private words = "";
  private firstWordAt = 0;
  private lastWordAt = 0;
  /** What was passed on but not handed over yet. `joined`: from more than one piece. */
  private last: { text: string; at: number; joined: boolean } | null = null;
  private waiting: { id: string; at: number } | null = null;

  /** `isCommand`: complete as it is, so it's passed on sooner and never joined to anything. */
  constructor(private readonly isCommand: (text: string) => boolean = () => false) {}

  get current(): string {
    // The full stop of the phrase before often arrives after it was passed on.
    const text = this.words.replace(/^[\s.,!?;:…-]+/, "").trim();
    return /[\p{L}\p{N}]/u.test(text) ? text : "";
  }

  add(delta: string, now: number): void {
    if (!this.current) this.firstWordAt = now;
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
      const command = this.isCommand(text);
      if (now - this.lastWordAt < (this.waiting ? HANDED_PAUSE_MS : command ? PHRASE_PAUSE_MS : TALK_PAUSE_MS)) return null;
      this.words = "";
      const delegation = this.waiting?.id ?? null;
      this.waiting = null;
      const before = !command && this.last && !this.isCommand(this.last.text) && this.firstWordAt - this.last.at < SAME_SENTENCE_MS ? this.last.text : null;
      const whole = before ? `${before} ${text}` : text;
      this.last = delegation ? null : { text: whole, at: now, joined: before !== null };
      return { text: delegation ? whole : text, delegation, repeat: false };
    }
    const w = this.waiting;
    if (!w) return null;
    if (this.last && now - this.last.at < HANDOVER_REACH_MS) {
      const { text: said, joined } = this.last;
      this.last = null;
      this.waiting = null;
      // Joined, it's a sentence nobody has acted on yet.
      return { text: said, delegation: w.id, repeat: !joined };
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
/** The same while words of our line are still to come: it takes a breath between sentences. */
const VOICE_BREATH_MS = 1800;

const bareWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(" ").filter(Boolean);

/**
 * Has it only said part of the line? The click used to start in the gap between two sentences and
 * cut the second one off. Nothing in the transcript yet means there's no telling: not unfinished.
 */
export function midLine(line: string, said: string): boolean {
  const want = bareWords(line);
  const got = bareWords(said);
  if (!want.length || !got.length) return false;
  return !got.slice(-3).includes(want[want.length - 1]);
}

/** The API doesn't say when the voice starts or stops, so its sound is measured. */
export class SpeechMeter {
  speaking = false;
  private loudAt = -Infinity;

  feed(rms: number, now: number, unfinished = false): "start" | "end" | null {
    if (rms > VOICE_RMS) {
      this.loudAt = now;
      if (this.speaking) return null;
      this.speaking = true;
      return "start";
    }
    if (this.speaking && now - this.loudAt > (unfinished ? VOICE_BREATH_MS : VOICE_GAP_MS)) {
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

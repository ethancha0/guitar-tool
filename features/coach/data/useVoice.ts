"use client";

/**
 * Hands-free voice: speech to text with the browser's Web Speech API (needs
 * internet; Chrome works best), and spoken replies with speech synthesis.
 *
 *  - The laptop mic hears the player; the bass comes in through the interface,
 *    so the two never mix. The browser's recognizer always uses the default
 *    mic, which on a MacBook is the built-in one.
 *  - Replies are spoken a sentence at a time as they stream in, with the natural
 *    voice (`neuralVoice.ts`) when the account has it, else the browser's own.
 *  - Half duplex: on laptop speakers the mic hears the coach, and the
 *    recognizer turns that into text, often finalizing it a second or two after
 *    the coach stops. Left alone, the coach answers its own words. So speech
 *    that began while the coach was talking (or just after) is dropped unless it
 *    has the wake phrase, and the recognizer is reset when the coach goes quiet
 *    so none of its voice carries into the player's next phrase.
 *  - Barge-in: talking over the coach, or starting to play, stops it mid-sentence,
 *    on the first words the recognizer hears and not when the phrase is done. The
 *    app knows what the coach is saying, so its echo can be told from the player
 *    (`saidOver`). On speakers that takes "stop", "wait" or about three words of their own.
 *  - With headphones there is no echo: "stop", or any two words, are enough.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { getAudioContext } from "@/features/player/data/audioEngine";
import { cutsIn, isEcho, saidOver, takeSentences } from "./intents";
import { NeuralVoice } from "./neuralVoice";

/* Minimal typings: the Web Speech API is not in TypeScript's DOM lib everywhere. */
interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const voiceSupported = () => recognitionCtor() !== null;
export const speechSupported = () => typeof window !== "undefined" && "speechSynthesis" in window;

/** A natural-sounding English voice when the system has one. */
function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
  const prefer = [/samantha/i, /google us english/i, /natural/i, /premium|enhanced/i, /daniel/i, /karen/i];
  for (const re of prefer) {
    const v = voices.find((x) => re.test(x.name));
    if (v) return v;
  }
  return voices.find((v) => v.default) ?? voices[0] ?? null;
}

export interface VoiceOptions {
  /** A final phrase the player said (already filtered for echo). */
  onPhrase: (text: string) => void;
  /** The player's words heard while the coach was talking. */
  onBargeIn?: () => void;
  /** A sentence has just become audible. */
  onSound?: () => void;
  /** An answer the coach is waiting for, so words it just said itself still count. */
  expects?: (text: string) => boolean;
  /** The mic can't hear the coach. */
  headphones?: boolean;
  /** Use the natural voice from the server. */
  natural?: boolean;
}

/** Speech that starts this soon after the coach stops is treated as its echo. */
const ECHO_TAIL_MS = 700;
/** For this long after, text that is mostly the coach's own words is dropped. */
const ECHO_LATE_MS = 5000;

export function useVoice({ onPhrase, onBargeIn, onSound, expects, headphones = false, natural = false }: VoiceOptions) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const wantRef = useRef(false);
  const spokenRef = useRef("");
  const queueRef = useRef(0);
  const bufferRef = useRef("");
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const cbRef = useRef({ onPhrase, onBargeIn, onSound, expects, headphones, natural });
  cbRef.current = { onPhrase, onBargeIn, onSound, expects, headphones, natural };
  const [neural] = useState(() => new NeuralVoice(getAudioContext));
  /** Counts hushes, so a cancelled sentence ending late can't end a newer one. */
  const roundRef = useRef(0);
  const speakingRef = useRef(false);
  const endedRef = useRef<(() => void) | null>(null);
  /** When the coach last went quiet (performance.now()). */
  const quietAtRef = useRef(0);
  /** Per recognizer result: did it begin while the coach could be heard, and is it only the coach? */
  const overlapRef = useRef(new Map<number, boolean>());
  const keepRecRef = useRef(false);

  useEffect(() => {
    if (!speechSupported()) return;
    const load = () => (voiceRef.current = pickVoice());
    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", load);
  }, []);

  const setSpeakingBoth = (v: boolean) => {
    const was = speakingRef.current;
    speakingRef.current = v;
    setSpeaking(v);
    if (was && !v) {
      quietAtRef.current = performance.now();
      // Throw away whatever the recognizer heard of the coach; it restarts on its own.
      if (recRef.current && !keepRecRef.current && !cbRef.current.headphones) {
        recRef.current.abort();
        setInterim("");
      }
    }
  };

  /** Stop talking now (barge-in or a new reply). */
  const hush = useCallback(() => {
    roundRef.current++;
    queueRef.current = 0;
    bufferRef.current = "";
    neural.stop();
    if (speechSupported()) window.speechSynthesis.cancel();
    setSpeakingBoth(false);
    const done = endedRef.current;
    endedRef.current = null;
    done?.();
  }, [neural]);

  const say = useCallback((sentence: string) => {
    const natural = cbRef.current.natural && neural.usable;
    if ((!natural && !speechSupported()) || !sentence.trim()) return;
    const round = roundRef.current;
    spokenRef.current = `${spokenRef.current} ${sentence}`.slice(-600);
    queueRef.current++;
    setSpeakingBoth(true);
    const finish = () => {
      if (round !== roundRef.current) return;
      queueRef.current = Math.max(0, queueRef.current - 1);
      if (queueRef.current === 0 && bufferRef.current === "") {
        setSpeakingBoth(false);
        const done = endedRef.current;
        endedRef.current = null;
        done?.();
      }
    };
    const plain = () => {
      if (round !== roundRef.current) return;
      if (!speechSupported()) return finish();
      const u = new SpeechSynthesisUtterance(sentence);
      if (voiceRef.current) u.voice = voiceRef.current;
      u.rate = 1.05;
      u.onstart = () => round === roundRef.current && cbRef.current.onSound?.();
      u.onend = finish;
      u.onerror = finish;
      window.speechSynthesis.speak(u);
    };
    if (natural) void neural.say(sentence, () => cbRef.current.onSound?.()).then((heard) => (heard ? finish() : plain()));
    else plain();
  }, [neural]);

  /** Feed streamed text; whole sentences are spoken as soon as they're complete. */
  const feed = useCallback(
    (delta: string) => {
      bufferRef.current += delta;
      const { sentences, rest } = takeSentences(bufferRef.current);
      bufferRef.current = rest;
      sentences.forEach(say);
    },
    [say],
  );

  /** The stream ended: speak what's left. Resolves once the coach is quiet. */
  const flush = useCallback((): Promise<void> => {
    const rest = bufferRef.current.trim();
    bufferRef.current = "";
    if (rest) say(rest);
    if (queueRef.current === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const prev = endedRef.current;
      endedRef.current = () => {
        prev?.();
        resolve();
      };
    });
  }, [say]);

  /** Speak one whole line and resolve when done (local verdicts, recaps). */
  const speak = useCallback(
    (text: string) => {
      feed(text + " ");
      return flush();
    },
    [feed, flush],
  );

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setError("Voice needs Chrome or Edge. You can type questions instead.");
      return;
    }
    wantRef.current = true;
    if (recRef.current) return;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    overlapRef.current = new Map();
    rec.onresult = (e) => {
      const now = performance.now();
      const headphones = cbRef.current.headphones;
      const coachAudible = !headphones && (speakingRef.current || now - quietAtRef.current < ECHO_TAIL_MS);
      let finalText = "";
      let interimText = "";
      let overlapped = false;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (!overlapRef.current.has(i)) overlapRef.current.set(i, coachAudible);
        overlapped ||= overlapRef.current.get(i)!;
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interimText += r[0].transcript;
      }
      const heard = `${finalText}${interimText}`.trim();
      // Theirs, without whatever the mic caught of the coach before it.
      const mine = overlapped ? saidOver(heard, spokenRef.current) : heard;
      if (speakingRef.current && mine && cutsIn(mine)) {
        // Keep the recognizer running: the rest of this phrase is the question.
        keepRecRef.current = true;
        cbRef.current.onBargeIn?.();
        keepRecRef.current = false;
        // The coach is quiet because of them, so what comes next isn't its echo.
        if (!speakingRef.current) quietAtRef.current = -Infinity;
      }
      // Only show what will count: never the coach's own voice.
      const late = (t: string) => !headphones && now - quietAtRef.current < ECHO_LATE_MS && isEcho(t, spokenRef.current) && !cbRef.current.expects?.(t);
      setInterim(!interimText || (!overlapped && late(interimText)) ? "" : overlapped ? (mine ?? "") : interimText);
      const text = finalText.trim();
      if (!text) return;
      if (overlapped) {
        const said = saidOver(text, spokenRef.current);
        if (said) cbRef.current.onPhrase(said);
        return;
      }
      // Shortly after the coach stops, its words can still arrive late.
      if (late(text)) return;
      cbRef.current.onPhrase(text);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        setError("The browser blocked the microphone for voice. Allow it, or type instead.");
        wantRef.current = false;
      } else if (e.error === "network") {
        setError("Voice needs an internet connection.");
      }
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      // Chrome stops after a while; keep listening for the whole session.
      if (wantRef.current) window.setTimeout(() => wantRef.current && start(), 250);
    };
    try {
      rec.start();
      recRef.current = rec;
      setListening(true);
      setError(null);
    } catch {
      /* already started */
    }
  }, []);

  const stop = useCallback(() => {
    wantRef.current = false;
    recRef.current?.abort();
    recRef.current = null;
    setListening(false);
    setInterim("");
  }, []);

  useEffect(
    () => () => {
      wantRef.current = false;
      recRef.current?.abort();
      neural.stop();
      if (speechSupported()) window.speechSynthesis.cancel();
    },
    [neural],
  );

  return { listening, speaking, interim, error, start, stop, feed, flush, speak, hush, speakingRef };
}

/** A low, soft thud for a note that was wrong or missed. */
export function slipTick(ctx: AudioContext | null): void {
  if (!ctx) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(220, t);
  o.frequency.exponentialRampToValueAtTime(110, t + 0.06);
  g.gain.setValueAtTime(0.18, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + 0.1);
}

/** A short chime for one-word verdicts: one note for clean, two falling for "again". */
export function chime(ctx: AudioContext | null, good: boolean): void {
  if (!ctx) return;
  const notes = good ? [880, 1320] : [660, 440];
  notes.forEach((f, i) => {
    const t = ctx.currentTime + i * 0.12;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = f;
    o.type = "sine";
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.3);
  });
}

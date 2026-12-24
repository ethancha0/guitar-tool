/**
 * Whose words were those? On speakers the mic hears the coach too, and the browser turns that
 * into text. This decides what the recogniser's words are: the player's, or the coach's own
 * voice coming back. Pure: `useVoice` feeds it what was said, what was heard, and the time (ms).
 *
 *  - While the coach talks, and `TAIL_MS` after, only words that can't be the coach's count
 *    (`saidOver`): a command, a short request, or a few words of their own.
 *  - The recogniser is restarted when the coach goes quiet, so after that only the last words
 *    can still come back, and only for a moment. Not while the player seems to be in the middle
 *    of something (`midPhrase`): a restart would eat the start of their question.
 *  - If the coach has talked several times and the mic never picked any of it up, there is no
 *    echo here (earphones, or a computer that removes it). Then nearly everything counts, until
 *    the coach's voice does turn up. The "I'm on headphones" switch says so from the start.
 */

import { asDigits, cutsIn, isEcho, isShortTalk, parseIntent, saidOver, soundsLike } from "./intents";

/** Speech that starts this soon after the coach stops is treated as said over it. */
const TAIL_MS = 700;
/** Speech that starts this soon after may still be the coach's last words. */
const LATE_MS = 2000;
/** What can still come back after the coach stops: this many words. */
const LATE_WORDS = 4;
/** Words said this long ago can't come back at all. */
const FORGET_MS = 5000;
/** This many talks in a row without a trace of the coach in the mic: there's no echo here. */
const SILENT_TALKS = 3;
/** A shorter talk doesn't show whether the mic picks it up. */
const TALK_MS = 1500;

export interface HeardPiece {
  /** The recogniser's number for this stretch of speech. */
  index: number;
  text: string;
  final: boolean;
}

export interface Verdict {
  /** The player is talking over the coach, which should stop. */
  cut: boolean;
  /** A finished phrase of theirs. */
  phrase: string | null;
  /** Unfinished words to show, never the coach's. */
  interim: string;
}

const wordsOf = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const plain = (w: string) => asDigits(w.toLowerCase().replace(/[^a-z0-9#']/g, ""));

export class Ears {
  private spoken = "";
  private speaking = false;
  /** When this talk became audible, not when it was handed to the voice. */
  private talkFrom: number | null = null;
  private quietAt = -Infinity;
  private lastSpokeAt = -Infinity;
  private began = new Map<number, { over: boolean; at: number; cut?: boolean }>();
  private silentTalks = 0;
  private listening = false;
  /** Something came through the mic in this talk that wasn't clearly the player. */
  private trace = false;
  /** The last word of what's being said over the coach right now. */
  private lastOpen = "";

  coachSays(sentence: string, now: number): void {
    if (!this.speaking) {
      if (now - this.lastSpokeAt > FORGET_MS) this.spoken = "";
      this.speaking = true;
      this.talkFrom = null;
      this.trace = false;
    }
    this.spoken = `${this.spoken} ${sentence}`.slice(-600);
  }

  /** A sentence has started coming out of the speakers. */
  coachHeard(now: number): void {
    if (this.speaking) this.talkFrom ??= now;
  }

  coachQuiet(now: number): void {
    if (!this.speaking) return;
    this.speaking = false;
    this.quietAt = this.lastSpokeAt = now;
    if (this.trace) this.silentTalks = 0;
    else if (this.listening && this.talkFrom !== null && now - this.talkFrom >= TALK_MS) this.silentTalks++;
  }

  /** The coach stopped because of them, so what comes next isn't its echo. */
  cutOff(): void {
    this.quietAt = -Infinity;
  }

  /** Someone is talking, and the last word wasn't the coach's. */
  get midPhrase(): boolean {
    const word = this.lastOpen;
    return word !== "" && !wordsOf(this.spoken).some((w) => soundsLike(plain(w), word));
  }

  /** A new recogniser: it starts counting from zero, and heard nothing of what came before. */
  restarted(): void {
    this.began.clear();
    this.lastOpen = "";
    this.listening = true;
  }

  stopped(): void {
    this.listening = false;
  }

  /** Nothing of the coach has reached the mic lately. */
  get clear(): boolean {
    return this.silentTalks >= SILENT_TALKS;
  }

  hear(pieces: readonly HeardPiece[], now: number, o: { headphones: boolean; expects?: (text: string) => boolean }): Verdict {
    const audible = this.speaking || now - this.quietAt < TAIL_MS;
    let over = false;
    let at = now;
    for (const p of pieces) {
      if (!this.began.has(p.index)) this.began.set(p.index, { over: audible, at: now });
      const b = this.began.get(p.index)!;
      over ||= b.over;
      at = Math.min(at, b.at);
    }
    const join = (ps: readonly HeardPiece[]) => ps.map((p) => p.text).join("").trim();
    const finished = join(pieces.filter((p) => p.final));
    const open = join(pieces.filter((p) => !p.final));
    this.lastOpen = over ? plain(wordsOf(open).at(-1) ?? "") : "";
    if (o.headphones) {
      const all = join(pieces);
      return { cut: this.speaking && all !== "" && cutsIn(all), phrase: finished || null, interim: open };
    }
    if (over) {
      const mine = this.mine(join(pieces), finished !== "" && !open);
      const cut = this.speaking && mine !== null && cutsIn(mine);
      // Once they've stopped the coach the rest is theirs too, even in the coach's words.
      const theirs = pieces.some((p) => this.began.get(p.index)!.cut);
      if (cut) for (const p of pieces) this.began.get(p.index)!.cut = true;
      return {
        cut,
        phrase: finished ? (this.mine(finished, true) ?? (theirs ? finished : null)) : null,
        interim: open ? (mine ?? "") : "",
      };
    }
    const late = (t: string) => at - this.quietAt < LATE_MS && isEcho(t, wordsOf(this.spoken).slice(-LATE_WORDS).join(" ")) && !o.expects?.(t);
    return { cut: false, phrase: finished && !late(finished) ? finished : null, interim: open && !late(open) ? open : "" };
  }

  /** What they said over the coach, or null when it may be the coach itself. */
  private mine(text: string, final: boolean): string | null {
    if (!text) return null;
    const said = saidOver(text, this.spoken);
    if (said) return said;
    if (this.clear) {
      if (!isEcho(text, this.spoken)) return text;
      // The coach said the same word. Its echo would go on, so a short request that stops there is theirs.
      if (wordsOf(text).length < 3) {
        if (!final) return null;
        const intent = parseIntent(text);
        // Nothing this short may end the lesson: "that's it" is something the coach says too.
        if (isShortTalk(text) || (intent !== null && intent.type !== "ask" && intent.type !== "end")) return text;
      }
    }
    this.trace = true;
    this.silentTalks = 0;
    return null;
  }
}

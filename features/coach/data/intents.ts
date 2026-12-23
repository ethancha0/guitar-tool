/**
 * Plain voice commands handled on the device, so they work instantly and cost
 * nothing, and the rules for when speech counts at all. Everything else the
 * player says goes to Claude. Pure.
 */

export type Intent =
  | { type: "end" }
  /** One word after each take instead of an answer. */
  | { type: "verdict"; on: boolean }
  /** The live voice: "go live" / "go quiet". */
  | { type: "live"; on: boolean }
  | { type: "again" }
  | { type: "stop" }
  /** "Show me": the coach plays the exercise. */
  | { type: "example" }
  /** "Play that back": their own last take, then the right version. */
  | { type: "replay" }
  | { type: "ask"; text: string; hand: boolean };

const WAKE = /\b(?:hey|hi|ok|okay)[,\s]+coach\b[,.!?\s]*/i;

export function hasWake(text: string): boolean {
  return WAKE.test(text);
}

/** From the wake phrase on, dropping whatever was heard before it (the coach's echo). */
export function wakeOnward(text: string): string {
  const m = WAKE.exec(text);
  return m ? text.slice(m.index).trim() : text;
}

export function stripWake(text: string): string {
  return text.replace(WAKE, "").trim();
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();

const HAND = /\b(hand|hands|finger|fingers|fingering|pinky|pinkie|thumb|wrist|wrists|elbow|shoulder|knuckles?|posture|curl|curling|holding)\b/;
/** "How's my form?", "watch my technique", "look at me play", "am I sitting right". */
const FORM = /\b(my (form|technique|position|plucking|fretting|grip|angle)|(watch|look at|see) (me|this|how i)|(do|am|should) i (sit|sitting|stand|standing|hold)|does (this|it|that) look)\b/;

const FILLER_BEFORE = /^((ok|okay|yeah|yes|yep|alright|right|cool|um|uh|so|and|now|please|can you|could you|can we|let me|let's|i want to|i'll) )+/;
const FILLER_AFTER = /( (please|thanks|thank you|coach|now|then|okay|ok))+$/;

export function isHandQuestion(text: string): boolean {
  const t = norm(text);
  return HAND.test(t) || FORM.test(t);
}

export function parseIntent(raw: string): Intent | null {
  const text = stripWake(raw);
  const t = norm(text);
  if (!t) return null;
  // "Okay, again please" is still "again".
  const bare = t.replace(FILLER_BEFORE, "").replace(FILLER_AFTER, "").trim() || t;
  if (/^(that'?s it|that is it|i'?m done|that'?s all|done)$/.test(bare) || /^(end|stop|finish) (the |this )?session\b/.test(bare) || /\b(that'?s (it|all|enough)|i'?m done|done) for (today|now|tonight)\b/.test(t)) {
    return { type: "end" };
  }
  // Short phrases only: live mode costs money, so a passing mention can't start it.
  if (t.split(" ").length <= 6) {
    if (/\b(go quiet|live mode off|(stop|end|leave) live mode|stop being live)\b/.test(t)) return { type: "live", on: false };
    if (/\b(go live|go life|live mode|quiet mode off|(stop|end|leave) quiet mode)\b/.test(t)) return { type: "live", on: true };
    if (/\bquiet mode\b/.test(t)) return { type: "live", on: false };
  }
  if (/\b(just tell me if it'?s right|just tell me if i'?m right|only tell me if)\b/.test(t)) return { type: "verdict", on: true };
  if (/\b(talk (to me )?(again|more)|normal mode|full answers)\b/.test(t)) return { type: "verdict", on: false };
  if (/^(again|one more( time)?|once more|go|go again|start|start (the )?click|(i'?m )?ready( when you are)?|let'?s go|count me in|(play|do|try|run) (it|that) again|same again)$/.test(bare)) return { type: "again" };
  if (/^((stop|wait|hold on|pause)( (stop|wait|hold on|a (second|sec|minute)))*|stop (the )?click|stop it)$/.test(bare)) return { type: "stop" };
  if (/^((play|replay) (that|it|mine|my (take|playing)|what i (did|played))( back)?( to me)?|replay( that)?|(let me )?hear (myself|my (take|playing)|what i (did|played))|what did (i|that|it) (just )?(play|sound like)|how did (i|that) sound( like)?)$/.test(bare) && !/^play (it|that)$/.test(bare)) return { type: "replay" };
  if (/^((you )?(play|demo|demonstrate) (it|that|this)( for me| first)?|show me( (it|that|this|how it goes))?|how (does|should) (it|that|this) (go|sound)|hear (it|that|this)( first| again)?|what (does|should) (it|that|this) sound like|you (go|play)( first)?)$/.test(bare)) return { type: "example" };
  return { type: "ask", text, hand: isHandQuestion(text) };
}

/** Yes to what the coach just offered: "yeah", "sounds good", "let's do that". */
export function isYes(raw: string): boolean {
  const t = norm(stripWake(raw)).replace(/ (please|thanks|coach|then)$/, "");
  return /^((yes|yeah|yep|yup|sure|ok|okay|alright|right|cool|perfect|great)( |$))*(sounds good|good|that one|that|do that|do it|let's (go|do it|do that|do that one)|go|go ahead|go for it|next|ready|i'm ready|start)?$/.test(t) && t !== "";
}

/** "just the chorus 1 please" -> "chorus 1", to match against part names. */
export function namedThing(raw: string): string {
  return norm(stripWake(raw)).replace(FILLER_BEFORE, "").replace(FILLER_AFTER, "").replace(/^((i|just|want|wanna|like|would|to|do|play|learn|practi[cs]e|work on|start with|start|go into|go to|jump to|take me to|straight|into|the) )+/, "").replace(/ (part|section|bit)$/, "").trim();
}

/**
 * Speech while the bass is sounding is ignored unless it starts with the wake
 * phrase, so the amp in the room can't trigger the coach.
 */
export function speechCounts(text: string, bassActive: boolean): boolean {
  return !bassActive || hasWake(text);
}

/**
 * True when what the mic heard is just the coach's own voice from the
 * speakers. With headphones this never happens; without, it stops the coach
 * interrupting itself.
 */
export function isEcho(heard: string, spoken: string): boolean {
  const h = norm(heard).split(" ").filter(Boolean);
  if (!h.length) return true;
  const said = new Set(norm(spoken).split(" "));
  const inside = h.filter((w) => said.has(w)).length;
  return inside / h.length >= 0.6;
}

/** Splits streamed text into whole sentences to speak, keeping the unfinished rest. */
export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  const re = /[^.!?]*[.!?]+(?:["')\]]*)(?=\s|$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(buffer))) {
    // Don't cut after a number's decimal point or a bare "bar 9." mid-stream end.
    if (m.index + m[0].length === buffer.length) break;
    const s = m[0].trim();
    if (s) sentences.push(s);
    last = m.index + m[0].length;
  }
  return { sentences, rest: buffer.slice(last) };
}

/**
 * The first `max` whole sentences of a reply. `done` once that many are there,
 * so the rest of the stream can be dropped. An unfinished last sentence is kept
 * until it finishes or the stream ends.
 */
export function capSentences(text: string, max: number): { text: string; done: boolean } {
  const re = /[^.!?]*[.!?]+(?:["')\]]*)(?=\s|$)/g;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!m[0].trim()) continue;
    count++;
    if (count === max) {
      const end = m.index + m[0].length;
      // At the very end of the buffer it may still be a decimal ("bar 9." then "5").
      if (end === text.length) return { text, done: false };
      return { text: text.slice(0, end), done: true };
    }
  }
  return { text, done: false };
}

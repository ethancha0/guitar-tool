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

/**
 * Does speech count while the bass is sounding? During a take only with the wake
 * phrase, so nothing said in passing ends it. Playing around with no click, a command
 * or two words are enough: the "bass" may be their own voice in the input. A single
 * other word there is likelier an amp in the room.
 *
 * The count-in is different: nothing is being played yet, so anything said there is
 * meant for the coach, unless it's only counting along. "Again" is left out, since the
 * click is already counting.
 */
export function speechCounts(text: string, bass: Hearing): boolean {
  if (bass === "quiet" || hasWake(text)) return true;
  if (bass === "take") return false;
  const intent = parseIntent(text);
  if (bass === "countin") return intent !== null && intent.type !== "again" && !countsAlong(text);
  return intent !== null && (intent.type !== "ask" || norm(text).includes(" "));
}

/** What the bass is doing while something is said. */
export type Hearing = "quiet" | "countin" | "take" | "around";

/**
 * `countIn`: the click is counting in, or they began talking while it was (a phrase is
 * only complete a second later, often past the first beat). `notes`: played since the click began.
 */
export function heardDuring(o: { click: boolean; countIn: boolean; notes: number; around: boolean }): Hearing {
  if (o.click) return o.countIn && o.notes === 0 ? "countin" : "take";
  return o.around ? "around" : "quiet";
}

const COUNT_WORDS = new Set("one two three four five six seven eight 1 2 3 4 5 6 7 8 and a e uh um er ok okay yeah yep yes right alright ready go here we cool so".split(" "));

/** Counting along with the click, or a filler word: not something to answer. */
export function countsAlong(text: string): boolean {
  return norm(text).split(" ").every((w) => COUNT_WORDS.has(w));
}

/**
 * True when what the mic heard is just the coach's own voice from the
 * speakers. With headphones this never happens; without, it stops the coach
 * interrupting itself.
 */
export function isEcho(heard: string, spoken: string): boolean {
  const h = norm(heard).split(" ").filter(Boolean).map(asDigits);
  if (!h.length) return true;
  const said = new Set(norm(spoken).split(" ").map(asDigits));
  const inside = h.filter((w) => said.has(w)).length;
  return inside / h.length >= 0.6;
}

/**
 * The short things a player says to a teacher mid-sentence, whole phrases only. Everything else
 * that short is as likely a half-heard word of the coach's.
 */
const SHORT_TALK = [
  /^(again|once more|one more( time)?|from the (top|start|beginning))$/,
  /^((a|just a) (bit|little|touch) |much |way |even )?(slower|faster|louder|quieter|easier|harder|simpler)( this time)?$/,
  /^(slow|speed) (it )?(down|up)( a (bit|little))?$/,
  /^((that'?s|it'?s|this is|that was|you'?re) )?(way |a bit |a little )?too (fast|slow|quick|hard|difficult|easy|loud|quiet|much|long|high|low)( for me)?$/,
  /^(which|what) (fret|string|finger|note|one|bar|hand|beat|tempo|speed)( (is|was) (it|that|this))?$/,
  /^(where (is|was) (it|that|this)|how (do|would) i( (do|play) (it|that|this))?)$/,
  /^(say (that|it|what)( (again|once more))?|repeat( (that|it))?|come again|what (was that|did you say))$/,
  /^(next( one)?|skip( (it|this|that|this one|that one))?|go back|something else|another one|help( me)?)$/,
  /^(i )?(don'?t|didn'?t) (get|understand|hear|know)( (it|that|this|you))?$/,
];
export function isShortTalk(text: string): boolean {
  const t = norm(stripWake(text));
  const bare = t.replace(FILLER_BEFORE, "").replace(FILLER_AFTER, "").trim() || t;
  return SHORT_TALK.some((re) => re.test(bare) || re.test(t));
}
/** The same, or a spoken command. One that ends the lesson has to be said in full. */
function isRequest(text: string): boolean {
  if (isShortTalk(text)) return true;
  const intent = parseIntent(text);
  const words = norm(text).split(" ").length;
  return intent !== null && intent.type !== "ask" && words >= (intent.type === "end" ? 4 : 2);
}

/** Said over the coach, one of these is enough: nobody says "wait" to be polite. */
const CUT_IN = /^(stop|wait|hold on|pause|okay stop|ok stop|no|nope|quiet|shush|enough|hang on|skip)\b/;

/** Enough words to be talk, not a cough: a word that stops, a command, or two words. */
export function cutsIn(text: string): boolean {
  const t = norm(stripWake(text));
  const intent = parseIntent(text);
  return hasWake(text) || CUT_IN.test(t) || isShortTalk(text) || t.includes(" ") || (intent !== null && intent.type !== "ask");
}

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** The coach's "4 of 8" can come back as "four of eight". */
export const asDigits = (word: string) => (NUMBERS.includes(word) ? String(NUMBERS.indexOf(word)) : word);

/** Half a word, or a word with an ending: "again" and "against", "slow" and "slower". */
export const soundsLike = (said: string, heard: string) => said.startsWith(heard) || (said.length >= 4 && heard.startsWith(said));

/**
 * What the player said over the coach, or null when it's only the coach's own voice from
 * the speakers. The app knows every word the coach is saying, so an echo is a run of
 * those words in that order, give or take a word misheard. Somebody else's sentence isn't,
 * even when it is about the same frets.
 */
export function saidOver(heard: string, spoken: string): string | null {
  if (hasWake(heard)) return wakeOnward(heard);
  const words = heard.trim().split(/\s+/).filter((w) => norm(w));
  const h = words.map((w) => asDigits(norm(w)));
  const s = norm(spoken).split(" ").filter(Boolean).map(asDigits);
  const known = new Set(s);
  const pairs = new Set(s.slice(1).map((w, i) => `${s[i]} ${w}`));
  const triples = new Set(s.slice(2).map((w, i) => `${s[i]} ${s[i + 1]} ${w}`));
  // The mic often has the coach first and the player after: start past the last run of the coach's.
  let from = 0;
  let run = -1;
  for (let i = 0; i + 2 < h.length; i++) {
    if (!triples.has(`${h[i]} ${h[i + 1]} ${h[i + 2]}`)) continue;
    if (run < 0) run = i;
    from = i + 3;
  }
  // "Wait, is that fret 3 on the A string?" quotes the coach, but the words before that are theirs.
  const head = h.slice(0, Math.max(0, run));
  if (head.length >= 2 && (CUT_IN.test(head.join(" ")) || head.length >= 3) && head.every((w) => !s.some((x) => soundsLike(x, w)))) return heard.trim();
  while (from > 0 && from < h.length && pairs.has(`${h[from - 1]} ${h[from]}`)) from++;
  const mine = h.slice(from);
  const text = words.slice(from).join(" ");
  if (!mine.length) return null;
  // Half-heard words of the coach's come through as "no" (note) or "stop" (stops).
  if (CUT_IN.test(mine.join(" ")) && !s.some((w) => w.startsWith(mine[0]))) return text;
  // "Slower please", "which fret": short, but nothing the coach is saying sounds like it. A word
  // of the coach's counts as theirs when it was heard more often than it was said.
  const count = (ws: string[], w: string) => ws.filter((x) => soundsLike(x, w)).length;
  const theirs = (ws: string[]) => ws.some((w) => count(h, w) > count(s, w));
  for (let k = 0; k < mine.length; k++) {
    // One word is only enough when it's all there is after the coach's.
    if (k > 0 && k === mine.length - 1) break;
    const rest = words.slice(from + k).join(" ");
    if (isRequest(rest) && theirs(mine.slice(k))) return rest;
  }
  const own = mine.filter((w, i) => !(i > 0 && pairs.has(`${mine[i - 1]} ${w}`)) && !(i + 1 < mine.length && pairs.has(`${w} ${mine[i + 1]}`)));
  const fresh = mine.filter((w) => !known.has(w));
  return own.length >= 3 && own.length / mine.length >= 0.6 && fresh.length >= 2 ? text : null;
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

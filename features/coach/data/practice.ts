/**
 * What comes after a take the browser judged itself. A teacher who has heard the same mistake
 * twice doesn't say the same sentence again: they change the task. The second time a note goes
 * wrong, just the notes around it are looped, slower, and a clean loop leads back to the whole
 * thing. A mistake with no place (dragging, wobbling) gets a slower take. If that doesn't help
 * either, it's Claude's turn. Pure: the session hook says and plays what this decides.
 */

import { exerciseKey } from "./demo";
import { LEGATO, noteName, type Exercise, type ExpectedNote } from "./exercise";
import { rhythmSlip, type NoteMatch } from "./match";
import { localVerdict, MIN_TAKE_BPM, nextGo, stoppedAt, whereWords, type FixKind, type LocalVerdict, type TakeMeasurements } from "./takeSummary";

const SLOWER_BY = 10;
/** Loops of the hard notes in one take. */
const LOOPS = 4;
/** An exercise this short is already just the hard notes. */
const SHORT_NOTES = 4;
/** After this many takes with the same mistake, or missed loops, Claude decides. */
const STUCK_AFTER = 4;
const LOOPS_BEFORE_STUCK = 3;
/** The same exercise is broken up this often before Claude decides. */
const MAX_DRILLS = 2;

/** Where in the exercise it went wrong, as note indexes. Empty when it's not about certain notes. */
export function troubleSpots(m: TakeMeasurements, fix: FixKind): number[] {
  if (!m.match || !m.exercise) return [];
  const spots = (ns: readonly NoteMatch[]) => [...new Set(ns.map((n) => n.expected.index))].sort((a, b) => a - b);
  // Going round again is what went wrong, and looping the first notes doesn't practise that.
  const spot = (e: ExpectedNote) => (e.index === 0 && e.rep > 0 ? [] : [e.index]);
  if (fix === "rhythm") {
    const slip = rhythmSlip(m.match.notes);
    return slip ? spot(slip.at.expected) : [];
  }
  if (fix === "stopped") {
    const at = stoppedAt(m.match.notes);
    return at ? spot(at.before) : [];
  }
  if (fix !== "wrong_notes" && fix !== "missed") return [];
  const bad = spots(m.match.notes.filter((n) => n.verdict === "wrong" || n.verdict === "missed"));
  // All over the place isn't a spot.
  return bad.length * 2 > m.exercise.notes.length ? [] : bad;
}

/** The note that goes wrong with the one before and after it, looped. Null when the exercise is that short already. */
export function hardNotes(ex: Exercise, index: number): Exercise | null {
  const beats = [...new Set(ex.notes.map((n) => n.beat))].sort((a, b) => a - b);
  if (beats.length <= SHORT_NOTES || !ex.notes[index]) return null;
  const at = beats.indexOf(ex.notes[index].beat);
  const from = Math.max(0, Math.min(at - 1, beats.length - 3));
  const notes = ex.notes
    .filter((n) => n.beat >= beats[from] && n.beat <= beats[from + 2])
    .map((n) => ({ ...n, beat: n.beat - beats[from], technique: n.beat === beats[from] && LEGATO.has(n.technique) ? ("pluck" as const) : n.technique }));
  const span = Math.max(...notes.map((n) => n.beat + n.beats));
  // The ghosts between them come along: playing one is never a mistake.
  const ghosts = ex.ghosts?.filter((g) => g.beat >= beats[from] && g.beat < beats[from] + span).map((g) => ({ ...g, beat: g.beat - beats[from] }));
  return {
    label: `Hard notes: ${ex.label.replace(/^Hard notes: /, "")}`.slice(0, 60),
    notes,
    ...(ghosts?.length ? { ghosts } : null),
    // A song at half speed can be under the slowest a take is slowed to: never faster than it was.
    bpm: Math.min(ex.bpm, Math.max(MIN_TAKE_BPM, ex.bpm - SLOWER_BY)),
    reps: LOOPS,
    // Half bars, so a short loop isn't mostly waiting.
    beatsPerBar: ex.beatsPerBar % 2 === 0 && span <= 2 ? 2 : ex.beatsPerBar,
  };
}

const lastSentence = (say: string) => say.split(/(?<=[.!?])\s+/).at(-1)!;
/** Lower speed has to be said, or the click is a surprise. */
const slowed = (line: string) => {
  const say = line.replace("Same speed, and play", "Slower, and play");
  return /slow/i.test(say) ? say : say === lastSentence(say) ? `${say} A bit slower this time.` : `${say.replace(/[.!]$/, "")}, a bit slower.`;
};

/** Different ways to say the same verdict, the first being `localVerdict`'s own. */
function waysToSay(v: LocalVerdict, m: TakeMeasurements): string[] {
  const s = m.match?.summary;
  const still = [v.say, `Same thing again. ${lastSentence(v.say)}`];
  if (!m.match || !s) return still;
  const first = (is: NoteMatch["verdict"]) => m.match!.notes.find((n) => n.verdict === is)?.expected;
  switch (v.fix) {
    case "wrong_notes": {
      const e = first("wrong")!;
      return [v.say, `Check your finger before the ${noteName(e.midi)}: ${whereWords(e)}.`, `One to look for: ${whereWords(e)}, ${/^[AEF]/.test(noteName(e.midi)) ? "an" : "a"} ${noteName(e.midi)}.`];
    }
    case "missed":
      if (s.missed > 1) return [v.say, "Some notes got lost. Let every one of them ring.", "A few didn't sound. Finger down first, then pluck."];
      return [v.say, `I didn't get ${whereWords(first("missed")!)}. Once more.`, `Listen for ${whereWords(first("missed")!)}. It has to ring too.`];
    case "rhythm": {
      const slip = rhythmSlip(m.match.notes);
      const late = slip ? slip.playedMs > slip.writtenMs : s.late >= s.early;
      if (!slip) return [v.say, late ? "The notes are right. Start with the click, not after it." : "The notes are right. Give the click time to get there."];
      const where = whereWords(slip.at.expected);
      return [v.say, `The notes are right. ${late ? "Go sooner" : "Wait longer"} before ${where}.`, `Count through it: ${where} comes ${late ? "sooner" : "later"} than you played it.`];
    }
    case "rushing":
      return [v.say, "A touch early. Let the click come to you.", "You're getting there before the click. Lay back a little."];
    case "dragging":
      return [v.say, "A touch late. Aim for the front of the click.", "The click is getting there first. Move a little sooner."];
    case "uneven_timing":
      return [v.say, "Some notes come early, some late. Tap your foot with the click.", "Close, but not even yet. Breathe, and play every note with the click."];
    case "stopped":
      return [v.say, "You stopped before the end. Keep going, even when one goes wrong."];
    case "extra_notes":
      return [v.say, "There are notes in there that aren't written. Rest your fingers on the strings in between."];
    case "buzz":
      return [v.say, "Still some buzz. Slide each finger up to the metal, then press."];
    case "dead":
      return [v.say, "A few still die off. Keep pressing until the next note."];
    case "weak":
      return [v.say, "Some are still hard to hear. Dig in the same on every note."];
    case "ringing":
    case "short":
    case "clank":
    case "technique":
    case "posture":
    case "unclear":
      return still;
    default:
      return [v.say];
  }
}

/** Their other wording says "still" or "again", so it's only true from the second time. */
const SECOND_TIME: ReadonlySet<FixKind> = new Set(["buzz", "dead", "weak", "ringing", "short", "clank", "technique", "posture", "unclear"]);

/** Never "spot": from the speakers the mic hears "stop", which stops the lesson. */
const SPOT_AGAIN: Partial<Record<FixKind, string[]>> = {
  rhythm: ["Same wait again. Let's loop just those notes, slower.", "It slips at the same place. Only that bit now, slower."],
  stopped: ["Same place again. Let's loop just those notes, slower.", "That's where it goes wrong. Only that bit now, slower."],
};
const NOTE_AGAIN = ["Same note again. Let's loop just those notes, slower.", "That one keeps going wrong. Only that bit now, slower."];
/** Never "that's it": coming back through the mic, that ends the lesson. */
const BACK = ["There you go. Now the whole thing.", "Got it. Back to the whole line."];

/** The measurement leaves nothing to weigh up. The rest (sound, hands, notes nobody could name) is worth Claude's look. */
const OBVIOUS: ReadonlySet<FixKind> = new Set(["clean", "wrong_notes", "missed", "stopped", "rhythm", "rushing", "dragging", "uneven_timing"]);
/** Can the browser answer this take itself, at once, in quiet mode too? */
export const isObvious = (s: Step): boolean => !s.stuck && OBVIOUS.has(s.verdict.fix);

export interface Step {
  verdict: LocalVerdict;
  say: string;
  /** The same in a few words, for one-word mode. */
  word: string;
  bpm: number | null;
  /** Play this instead of what's on the screen. */
  exercise: Exercise | null;
  change: "drill" | "whole" | "slower" | null;
  /** Nothing here has helped: Claude should decide. How many takes it has gone wrong, and whether the hard notes were looped. */
  stuck: { takes: number; looped: boolean } | null;
  /** Takes in a row with this same mistake, this one included. 0 when clean. */
  same: number;
}

export class Practice {
  /** What the hard notes came from, while they're being looped. */
  private whole: Exercise | null = null;
  private drillKey: string | null = null;
  private missedLoops = 0;
  private drills = { of: "", count: 0 };
  /** Takes since the last clean one, loops included. */
  private tries = 0;

  private key = "";
  private fix: FixKind | null = null;
  private spots: number[] = [];
  private same = 0;

  private turn = new Map<string, number>();
  private said = "";

  /** Looping the hard notes of something longer? */
  drilling(ex: Exercise | null): boolean {
    return ex !== null && this.whole !== null && exerciseKey(ex) === this.drillKey;
  }

  /** Gives the whole exercise back without a clean loop: Claude or the player decides from there. */
  leave(): Exercise | null {
    const whole = this.whole;
    this.whole = null;
    this.drillKey = null;
    return whole;
  }

  /**
   * What the browser does when Claude isn't there to decide, or isn't asked (one-word mode):
   * out of a loop that doesn't help, or it goes round for ever. Otherwise the step as it is.
   */
  alone(s: Step): Step {
    if (!s.stuck || !this.whole) return s;
    const whole = this.leave()!;
    const bpm = Math.min(whole.bpm, Math.max(MIN_TAKE_BPM, whole.bpm - SLOWER_BY));
    const slower = bpm < whole.bpm;
    return { ...s, say: slower ? "Leave those notes for now. The whole thing, a bit slower." : "Leave those notes for now. Back to the whole thing.", word: slower ? "All of it, slower." : "All of it.", bpm, exercise: { ...whole, bpm }, change: "whole" };
  }

  /** One of these, each in turn, and never the one said last. */
  private pick(what: string, ways: readonly string[]): string {
    let n = this.turn.get(what) ?? 0;
    if (ways.length > 1 && ways[n % ways.length] === this.said) n++;
    this.turn.set(what, n + 1);
    return (this.said = ways[n % ways.length]);
  }

  /** `ceiling`: the speed a song's goal stops at. */
  after(m: TakeMeasurements, ceiling: number | null): Step {
    const v = localVerdict(m);
    const ex = m.exercise;
    const go = nextGo(v, ex?.bpm ?? null, ceiling);
    const plain: Step = { verdict: v, say: go.say, word: v.word, bpm: go.bpm, exercise: null, change: null, stuck: null, same: 0 };
    if (!ex || !m.match || v.fix === "nothing") return plain;

    const key = exerciseKey(ex);
    if (key !== this.key) {
      this.key = key;
      this.fix = null;
      this.spots = [];
      this.same = 0;
      if (!this.drilling(ex)) this.leave();
      if (!this.drilling(ex) && key !== this.drills.of) this.tries = 0;
    }
    const drilling = this.drilling(ex);

    if (v.fix === "clean") {
      this.fix = null;
      this.spots = [];
      this.same = 0;
      if (!drilling) {
        this.tries = 0;
        this.drills = { of: "", count: 0 };
      } else {
        const whole = this.leave()!;
        return { ...plain, say: this.pick("back", BACK), word: "Clean. All of it.", bpm: whole.bpm, exercise: whole, change: "whole" };
      }
      const up = go.bpm !== null && go.bpm > ex.bpm;
      return { ...plain, say: this.pick("clean", up ? [go.say, `Clean. Up to ${go.bpm}.`, `There you go. ${go.bpm} now.`] : [go.say, "Clean. Same again.", "There you go. Once more."]) };
    }

    const spots = troubleSpots(m, v.fix);
    const shared = spots.filter((i) => this.spots.includes(i));
    const again = shared.length > 0 || (this.fix === v.fix && !spots.length && !this.spots.length);
    this.same = again ? this.same + 1 : 1;
    this.fix = v.fix;
    this.spots = shared.length ? shared : spots;
    if (drilling) this.missedLoops++;
    this.tries++;

    const line = this.pick(v.fix, [go.say, ...waysToSay(v, m).slice(this.same > 1 || !SECOND_TIME.has(v.fix) ? 1 : Infinity)]);
    const slower = Math.max(MIN_TAKE_BPM, ex.bpm - SLOWER_BY);
    const step: Step = { ...plain, same: this.same, say: go.bpm !== null && go.bpm < ex.bpm ? slowed(line) : line };
    const brokenUp = this.drills.of === key ? this.drills.count : 0;
    if (this.same >= STUCK_AFTER || (drilling && this.missedLoops >= LOOPS_BEFORE_STUCK) || (this.same === 2 && spots.length > 0 && !drilling && brokenUp >= MAX_DRILLS)) {
      const stuck = { takes: this.tries, looped: drilling || brokenUp > 0 };
      // Counted afresh, so Claude isn't asked after every take that follows.
      this.same = 0;
      this.missedLoops = 0;
      this.tries = 0;
      this.drills = { of: "", count: 0 };
      return { ...step, bpm: go.bpm === null ? null : Math.min(go.bpm, slower), say: slower < ex.bpm ? slowed(line) : line, stuck };
    }
    if (this.same !== 2) return step;

    const loop = this.spots.length && !drilling ? hardNotes(ex, this.spots[0]) : null;
    if (loop) {
      this.whole = { ...ex, bpm: go.bpm ?? ex.bpm };
      this.drillKey = exerciseKey(loop);
      this.missedLoops = 0;
      this.drills = { of: key, count: brokenUp + 1 };
      return { ...step, say: this.pick("drill", (SPOT_AGAIN[v.fix] ?? NOTE_AGAIN).map((w) => (loop.bpm < ex.bpm ? w : w.replace(", slower", "")))), word: "Just these notes.", bpm: loop.bpm, exercise: loop, change: "drill" };
    }
    if (go.bpm === null || go.bpm < ex.bpm || slower >= ex.bpm) return step;
    return { ...step, say: slowed(line), bpm: slower, change: "slower" };
  }
}

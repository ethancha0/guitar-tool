/**
 * The take summary: everything measured about one take, made compact for
 * Claude, plus a local verdict for quiet mode and for when Claude can't be
 * reached. Pure.
 *
 * The local "biggest fix" ranking also decides what quiet mode says, so it
 * follows the same order the prompt asks Claude to use: wrong and missed notes,
 * then technique, then timing, then sound, then posture.
 */

import { noteName, stringName, type Exercise, type ExpectedNote } from "./exercise";
import type { MatchResult, NoteMatch, PlayedNote } from "./match";
import { extrasAllowed, gapSpreadMs, isRightNote, isUnnamed, rhythmSlip, tooManyUnnamed, transcribe, type RhythmSlip } from "./match";
import type { Habit, FingerName } from "./posture";
import type { CutShort } from "./cutShort";
import type { Muting } from "./lingering";
import type { SoundFlag } from "./soundDescriptors";
import type { TechniqueSummary } from "./techniques";

export interface NoteExtras {
  sound: SoundFlag[];
  finger: FingerName | "unknown" | null;
  /** 0 = right behind the fret wire, 1 = at the wire before. */
  fretGap: number | null;
}

export interface TakeMeasurements {
  mode: "coach" | "tab" | "free";
  exercise: Exercise | null;
  section: { song: string; fromBar: number; toBar: number; speedPercent: number } | null;
  durationSec: number;
  match: MatchResult | null;
  played: PlayedNote[];
  extras: ReadonlyMap<number, NoteExtras>;
  techniques: TechniqueSummary | null;
  sound: { reliable: boolean; counts: Partial<Record<SoundFlag, number>>; muting?: Muting | null; cutShort?: CutShort | null; attackSpreadDb: number | null; hasReference: boolean };
  posture: { cameraOn: boolean; handVisiblePct: number | null; habits: Habit[] };
  keyframes: Array<{ reason: string; noteId: number | null }>;
  /** Partial takes: the click stopped early. */
  complete: boolean;
  /** Played without the click and matched at the player's own tempo: that tempo. */
  ownTempoBpm?: number | null;
}

export type FixKind =
  | "clean"
  | "nothing"
  | "wrong_notes"
  | "missed"
  /** They stopped partway. The notes after that weren't missed, they weren't tried. */
  | "stopped"
  | "rhythm"
  | "technique"
  | "rushing"
  | "dragging"
  | "uneven_timing"
  | "buzz"
  | "dead"
  | "ringing"
  | "short"
  | "weak"
  | "clank"
  | "unclear"
  | "extra_notes"
  | "posture";

export interface LocalVerdict {
  fix: FixKind;
  /** One word for quiet mode. */
  word: "Clean" | "Close" | "Again";
  /** What to say if Claude isn't there: one or two short sentences. */
  say: string;
  /** Tempo for the next take: up after a clean one, down after a messy one. */
  nextBpm: number | null;
}

/** No click is set slower than this. */
export const MIN_TAKE_BPM = 40;

const FINGER_WORD: Record<string, string> = { index: "first finger", middle: "second finger", ring: "third finger", pinky: "pinky", thumb: "thumb" };

/**
 * Wrong or missed notes right where an older string was ringing. The ringing can
 * hide a pluck or bend what pitch is heard, so these may well have been played right.
 */
export function unsureNotes(m: TakeMeasurements): Set<number> {
  const out = new Set<number>();
  if (!m.match || !m.sound.muting) return out;
  const notes = [...m.match.notes].sort((a, b) => a.expected.timeMs - b.expected.timeMs);
  const rings = notes.map((n) => m.extras.get(n.expected.id)?.sound.includes("ringing") ?? false);
  notes.forEach((n, i) => {
    if (!isRightNote(n) && (rings[i] || rings[i - 1] || rings[i + 1])) out.add(n.expected.id);
  });
  return out;
}

/** Expected notes that died as soon as they were plucked. */
export function deadNotes(m: TakeMeasurements): Set<number> {
  return new Set([...m.extras].filter(([, x]) => x.sound.includes("dead")).map(([id]) => id));
}

/** Above this share of wrong and missed notes, the notes themselves come first. */
const UNSURE_SHARE = 0.25;

/** This many extra notes for each written one, and it isn't the tab they are playing. */
const STRAY_SHARE = 0.5;

/** Strumming, strings left open or one long held sound: most of the plucks were no single note. */
function mostlyUnnamed(m: TakeMeasurements): boolean {
  // A slap often can't be named and a dead note never can: neither is strumming.
  const written = m.match?.notes ?? [];
  if (written.some((n) => n.expected.technique === "slap" || n.expected.technique === "pop") || (m.sound.counts.dead ?? 0) > 0) return false;
  const loose = m.match ? [...written.filter(isUnnamed).map((n) => n.played!), ...m.match.extras.filter((n) => n.midi === null)] : m.played.filter((n) => n.midi === null);
  return loose.length >= 3 && loose.length * 2 > m.played.length;
}

const BEATS: Record<number, string> = { 0.25: "a quarter of a beat", 0.5: "half a beat", 0.75: "three quarters of a beat", 1: "one beat", 1.5: "a beat and a half", 2: "two beats", 3: "three beats", 4: "four beats" };

/** The wait to fix, in words a beginner can count. */
export function rhythmWords(s: RhythmSlip, bpm: number | null): string {
  const e = s.at.expected;
  const where = `${e.fret ? `fret ${e.fret}` : "the open note"} on the ${stringName(e.string)} string`;
  const beats = bpm ? BEATS[Math.round((s.writtenMs * bpm) / 15000) / 4] : undefined;
  const after = beats ? `: it's ${beats} after the note before` : "";
  return s.playedMs > s.writtenMs ? `Right notes, but you waited too long before ${where}${after}.` : `Right notes, but you rushed into ${where}${after}.`;
}

/**
 * Said after a count-in with no bass in it. The cable is only worth checking while the bass
 * hasn't been heard at all this lesson; after that they are thinking, or have put it down.
 */
export function nothingHeard(heardBefore: boolean): string {
  return heardBefore ? "No rush. Say “again” when you're ready." : "I didn't hear your bass. Check the cable and the volume, then say “again”.";
}

/**
 * The lesson so far, kept after every judged take. A lesson that ends with a closed tab, or
 * whose review never comes back, would otherwise leave nothing for tomorrow to pick up from.
 * The review's own recap replaces this when there is one.
 */
export function lessonSoFar(takes: number, last: TakeMeasurements): { recap: string; exercise: string | null } {
  const ex = last.exercise;
  const v = localVerdict(last);
  const on = last.section ? `bars ${last.section.fromBar}-${last.section.toBar} of ${last.section.song}` : ex ? `${ex.label} at ${ex.bpm} bpm` : "playing freely";
  const need = v.fix === "clean" ? "The last take was clean." : `The last take still needed this: ${v.say}`;
  return {
    recap: `${takes} take${takes === 1 ? "" : "s"}, and the lesson ended without a review. Last worked on ${on}. ${need}`.slice(0, 390),
    exercise: ex ? `${ex.label} @ ${ex.bpm} bpm` : null,
  };
}

/**
 * A take that ends in this many notes nobody heard was stopped. Fewer still count when they
 * are a third of the take. One or two at the end of a longer take may only have been too quiet.
 */
const STOPPED_TAIL = 4;

/** How many written notes at the end were never heard. */
function silentTail(inOrder: readonly NoteMatch[]): number {
  let n = 0;
  while (n < inOrder.length && inOrder[inOrder.length - 1 - n].verdict === "missed") n++;
  return n;
}

/**
 * Where they stopped, when the take ends in written notes that nobody played. Those are not
 * misses to slow down for: they weren't tried. Null when they may have played to the end
 * (a last note or two gone are missed notes), or never got going.
 */
export function stoppedAt(notes: readonly NoteMatch[]): { played: number; of: number; before: ExpectedNote } | null {
  const inOrder = [...notes].sort((a, b) => a.expected.timeMs - b.expected.timeMs);
  const tail = silentTail(inOrder);
  const played = inOrder.length - tail;
  if (tail < 2 || (tail < STOPPED_TAIL && tail * 3 < inOrder.length) || inOrder.slice(0, played).filter((n) => n.verdict !== "missed").length < 2) return null;
  return { played, of: inOrder.length, before: inOrder[played].expected };
}

/** "fret 3 on the A string". */
export const whereWords = (e: ExpectedNote) => `${e.fret ? `fret ${e.fret}` : "the open note"} on the ${stringName(e.string)} string`;

const uneven = (bpm: number | null): LocalVerdict => ({ fix: "uneven_timing", word: "Close", say: "The timing wobbles a bit. Lock onto the click and keep it steady.", nextBpm: bpm });

/** The one biggest problem, or clean. */
export function localVerdict(m: TakeMeasurements): LocalVerdict {
  const bpm = m.exercise?.bpm ?? null;
  const s = m.match?.summary;
  if (!m.played.length) return { fix: "nothing", word: "Again", say: "I didn't hear anything. Play it when you're ready.", nextBpm: bpm };
  // Before anything about single notes: these mean the tab wasn't what was played.
  if (mostlyUnnamed(m)) {
    return { fix: "unclear", word: "Again", say: "I can't hear separate notes in that. Pluck one string at a time, and keep the others quiet.", nextBpm: bpm };
  }
  // Buzzing and dead strings make extra sounds of their own.
  if (s && s.extras > extrasAllowed(s.expected) && s.extras >= s.expected * STRAY_SHARE && !m.sound.counts.buzz && !m.sound.counts.dead) {
    return { fix: "extra_notes", word: "Again", say: "A lot of that isn't in the tab. Play only the notes you see.", nextBpm: bpm };
  }
  if (s && s.expected > 0) {
    const wrongShare = (s.wrong + s.missed) / s.expected;
    if (s.clean && !problemTechnique(m) && !soundProblem(m)) {
      return { fix: "clean", word: "Clean", say: bpm ? `Clean. Again at ${bpm + 5}.` : "Clean.", nextBpm: bpm ? bpm + 5 : null };
    }
    // Before anything about missed notes: they stopped. Same speed, and only what was played is judged.
    const stop = stoppedAt(m.match!.notes);
    if (stop) {
      const before = [...m.match!.notes].sort((a, b) => a.expected.timeMs - b.expected.timeMs).slice(0, stop.played);
      const first = before.find((n) => n.verdict === "wrong" || n.verdict === "missed");
      // Praise only what was right and in time.
      const good = before.every((n) => n.verdict === "hit" && n.band !== "off" && !isUnnamed(n));
      const where = `ou stopped before ${whereWords(stop.before)}, ${stop.played} of ${stop.of} notes in.`;
      const say = first ? `Y${where} Before that, watch the ${noteName(first.expected.midi)}, ${whereWords(first.expected)}.` : `${good ? "Good so far, but y" : "Y"}${where} Again, right to the end.`;
      return { fix: "stopped", word: "Again", say, nextBpm: bpm };
    }
    const bad = s.wrong + s.missed;
    // Enough went wrong to slow down for. The words must say so, and only then.
    const messy = wrongShare > 0.25 && (bpm === null || bpm > MIN_TAKE_BPM);
    if (bad > 0 && wrongShare <= UNSURE_SHARE && m.sound.reliable && m.sound.muting && unsureNotes(m).size === bad) {
      return { fix: "ringing", word: "Close", say: mutingWords(m.sound.muting), nextBpm: bpm };
    }
    // A buzzing string starts a fret too high. When buzz is the habit, that's what such "wrong" notes are.
    const buzz = m.sound.counts.buzz ? soundProblem(m) : null;
    if (bad > 0 && buzz?.fix === "buzz" && m.match!.notes.every((n) => n.verdict === "hit" || (n.verdict === "wrong" && n.played?.midi === n.expected.midi + 1))) return buzz;
    // The fingers did what's written. Being late on one note makes the rest late too, so only the first is named.
    const moved = s.late + s.early;
    if (moved > 0 && moved >= bad) {
      const slip = rhythmSlip(m.match!.notes);
      return {
        fix: "rhythm",
        word: "Close",
        say: slip ? rhythmWords(slip, bpm) : `Right notes, but ${m.ownTempoBpm ? "uneven. Tap your foot and keep the beat steady." : `${s.late >= s.early ? "late" : "early"}. Listen for the click and play right on it.`}`,
        nextBpm: bpm,
      };
    }
    if (s.wrong >= Math.max(1, s.missed) && s.wrong > 0) {
      const w = m.match!.notes.find((n) => n.verdict === "wrong")!;
      return {
        fix: "wrong_notes",
        word: "Again",
        say: `Watch the ${noteName(w.expected.midi)}, ${whereWords(w.expected)}. ${messy ? "Again, slower." : "Play it again."}`,
        nextBpm: bpm && messy ? Math.max(MIN_TAKE_BPM, bpm - 10) : bpm,
      };
    }
    if (s.missed > 0) {
      const tail = silentTail([...m.match!.notes].sort((a, b) => a.expected.timeMs - b.expected.timeMs));
      const atEnd = tail >= 2 && tail < STOPPED_TAIL && tail === s.missed ? tail : 0;
      return {
        fix: "missed",
        word: "Again",
        say: atEnd ? `The last ${atEnd === 2 ? "two" : "three"} notes didn't come through. Same speed, and play right to the end.` : s.missed === 1 ? "One note didn't come through. Try it again." : `A few notes didn't come through. Try it ${messy ? "a little slower" : "again"}.`,
        nextBpm: bpm && !atEnd && messy ? Math.max(MIN_TAKE_BPM, bpm - 10) : bpm,
      };
    }
    const tech = problemTechnique(m);
    if (tech) return { fix: "technique", word: "Close", say: tech, nextBpm: bpm };
    // Without the click there is no beat to be ahead of or behind.
    if (!m.ownTempoBpm && s.biasMs !== null && Math.abs(s.biasMs) >= 30 && (s.meanAbsMs ?? 0) >= 30) {
      return s.biasMs < 0
        ? { fix: "rushing", word: "Close", say: "You're a little ahead of the click. Wait for it, then play.", nextBpm: bpm }
        : { fix: "dragging", word: "Close", say: "You're a little behind the click. Play right on it.", nextBpm: bpm };
    }
    if (s.off > 0 || (s.spreadMs ?? 0) > 35) {
      return uneven(bpm);
    }
  }
  const sound = soundProblem(m);
  if (sound) return sound;
  // In time, but nobody could tell which notes they were: not clean, and not their fault either.
  if (s && tooManyUnnamed(s.unnamed, s.expected)) {
    return { fix: "unclear", word: "Again", say: "I couldn't make out all of those notes. Play it once more, and let each one ring.", nextBpm: bpm };
  }
  // Noise is already left out (`analyzeTake`), so these were played. More than a stray one keeps a take from being clean.
  if (s && s.extras > extrasAllowed(s.expected)) {
    return { fix: "extra_notes", word: "Close", say: "All the right notes, but a few extra ones got in. Play only what's written.", nextBpm: bpm };
  }
  const habit = m.posture.habits[0];
  if (habit) {
    const who = FINGER_WORD[habit.finger] ?? habit.finger;
    const say =
      habit.flag === "thumb_over"
        ? "Your thumb is creeping over the neck. Keep it behind, near the middle."
        : habit.flag === "curled"
          ? `Your ${who} curls up when it's not playing. Let it hover just over the string.`
          : `Your ${who} flies away from the strings. Keep it close, ready for the next note.`;
    return { fix: "posture", word: "Close", say, nextBpm: bpm };
  }
  // Every other reason has been ruled out: a bar of it wasn't clean, so the take isn't either.
  if (s && s.expected > 0 && !s.clean) return uneven(bpm);
  if (!m.match) return { fix: "clean", word: "Clean", say: "Sounds good.", nextBpm: null };
  return { fix: "clean", word: "Clean", say: bpm ? `Clean. Again at ${bpm + 5}.` : "Clean.", nextBpm: bpm ? bpm + 5 : null };
}

/**
 * What a verdict the browser gave itself leads to: the tempo of the next go, and the
 * sentence with that tempo in it. `ceiling` is a song's goal speed: a clean take speeds
 * up to it and not past it. The sentence must name the tempo the click will play.
 */
export function nextGo(v: LocalVerdict, now: number | null, ceiling: number | null): { say: string; bpm: number | null } {
  if (v.nextBpm === null || now === null || ceiling === null || v.nextBpm <= now || now > ceiling || v.nextBpm <= ceiling) return { say: v.say, bpm: v.nextBpm };
  const again = ceiling === now ? "Again at this speed." : `Again at ${ceiling}.`;
  return { say: v.say.replace(`Again at ${v.nextBpm}.`, again), bpm: ceiling };
}

function problemTechnique(m: TakeMeasurements): string | null {
  const bad = m.techniques?.checks.find((c) => !c.ok && c.heard !== null);
  if (!bad?.problem) return null;
  const word: Record<string, string> = {
    hammer: "Hammer down hard with your fingertip, right behind the fret.",
    pull: "Pull the finger down off the string a little, so the lower note rings.",
    slide: "Keep pressing while you slide, all the way to the new fret.",
    slap: "Bounce your thumb off the string, don't push into it.",
    pop: "Hook the string and let it snap back against the frets.",
  };
  return `${capitalize(bad.problem)}. ${word[bad.expected] ?? ""}`.trim();
}

/** Uneven plucking across the hit notes, dB. Above this it's worth a word. */
export const WEAK_SPREAD_DB = 9;

/** Which string, and the one thing that stops it: open strings and fretted ones need different hands. */
export function mutingWords(m: Muting): string {
  const s = m.worst ? stringName(m.worst.string) : null;
  if (m.intoRests > m.underNotes) return `${s ? `The ${s} string rings` : "Notes ring"} through the rests. Rest your plucking fingers on the strings to stop it.`;
  if (!s) return "Old notes ring under the new ones. Touch each string to stop it as you move on.";
  return m.worst!.open
    ? `The open ${s} keeps ringing under the next notes. Touch it lightly to stop it when you move on.`
    : `The ${s} string keeps ringing after you leave it. Loosen the finger, but keep it touching the string.`;
}

function soundProblem(m: TakeMeasurements): LocalVerdict | null {
  if (!m.sound.reliable) return null;
  const c = m.sound.counts;
  const bpm = m.exercise?.bpm ?? null;
  // First: strings left ringing muddy everything else, and it's heard in free play too.
  if (m.sound.muting) return { fix: "ringing", word: "Close", say: mutingWords(m.sound.muting), nextBpm: bpm };
  // Free play has no written notes to compare with: songs have loud and soft notes on purpose.
  if (!m.match) return null;
  // `counts` only holds patterns: see `isSoundPattern`.
  const often = (k: SoundFlag) => (c[k] ?? 0) > 0;
  if (often("buzz")) return { fix: "buzz", word: "Close", say: "Some notes buzz. Press closer to the fret, right behind the metal.", nextBpm: bpm };
  if (often("dead")) return { fix: "dead", word: "Close", say: "Some notes die quickly. Press a little harder and keep the finger down.", nextBpm: bpm };
  if (m.sound.cutShort) return { fix: "short", word: "Close", say: "You let the notes go too soon. Hold each one until you play the next.", nextBpm: bpm };
  if (often("clank")) return { fix: "clank", word: "Close", say: "The slap clanks. Bounce the thumb off the string so the note rings under the click.", nextBpm: bpm };
  if (often("weak") || (m.sound.attackSpreadDb ?? 0) > WEAK_SPREAD_DB) {
    return { fix: "weak", word: "Close", say: "Some notes are much quieter. Pluck each one with the same strength.", nextBpm: bpm };
  }
  return null;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Most this many notes go to Claude; problems first, then a sample of the rest. */
export const MAX_SENT_NOTES = 48;

function noteRow(n: NoteMatch, extras: NoteExtras | undefined, tech: TechniqueSummary | null, unsure: boolean) {
  const e: ExpectedNote = n.expected;
  const t = tech?.checks.find((c) => c.expectedId === e.id);
  return {
    id: e.id,
    rep: e.rep + 1,
    bar: e.bar,
    beat: e.beatInBar,
    string: stringName(e.string),
    fret: e.fret,
    note: noteName(e.midi),
    technique: e.technique === "pluck" ? undefined : e.technique,
    verdict: n.verdict,
    unsure: unsure || undefined,
    offsetMs: n.offsetMs,
    band: n.band,
    played: n.played?.midi != null && n.verdict === "wrong" ? noteName(n.played.midi) : undefined,
    techniqueProblem: t && !t.ok ? t.problem : undefined,
    sound: extras?.sound.length ? extras.sound : undefined,
    finger: extras?.finger && extras.finger !== "unknown" ? extras.finger : undefined,
    fretGap: extras?.fretGap ?? undefined,
  };
}

function problemScore(n: NoteMatch, extras: NoteExtras | undefined): number {
  return (isRightNote(n) ? 0 : 4) + (n.band === "off" ? 2 : n.band === "loose" ? 1 : 0) + (extras?.sound.length ?? 0);
}

/** What goes in the request. Stable key order, so prompt caching keeps working. */
export function takeBundle(m: TakeMeasurements) {
  const verdict = localVerdict(m);
  const s = m.match?.summary ?? null;
  const slip = m.match ? rhythmSlip(m.match.notes) : null;
  const stop = m.match && verdict.fix === "stopped" ? stoppedAt(m.match.notes) : null;
  const inBeats = (ms: number) => (m.exercise ? Math.round((ms * m.exercise.bpm) / 6000) / 10 : null);
  let notes: ReturnType<typeof noteRow>[] = [];
  if (m.match) {
    const ranked = m.match.notes
      .map((n) => ({ n, score: problemScore(n, m.extras.get(n.expected.id)) }))
      .sort((a, b) => b.score - a.score || a.n.expected.timeMs - b.n.expected.timeMs)
      .slice(0, MAX_SENT_NOTES)
      .sort((a, b) => a.n.expected.timeMs - b.n.expected.timeMs);
    const unsure = unsureNotes(m);
    notes = ranked.map(({ n }) => noteRow(n, m.extras.get(n.expected.id), m.techniques, unsure.has(n.expected.id)));
  }
  return {
    mode: m.mode,
    complete: m.complete,
    exercise: m.exercise
      ? {
          label: m.exercise.label,
          bpm: m.exercise.bpm,
          reps: m.exercise.reps,
          notes: m.exercise.notes.map((n) => ({ string: stringName(n.string), fret: n.fret, beat: n.beat, technique: n.technique })),
        }
      : null,
    section: m.section,
    ownTempoBpm: m.ownTempoBpm ?? null,
    durationSec: Math.round(m.durationSec * 10) / 10,
    totals: s
      ? {
          expected: s.expected,
          hits: s.hits,
          wrong: s.wrong,
          missed: s.missed,
          late: s.late || undefined,
          early: s.early || undefined,
          extras: s.extras,
          unnamed: s.unnamed || undefined,
          tight: s.tight,
          loose: s.loose,
          off: s.off,
          meanAbsMs: s.meanAbsMs,
          biasMs: s.biasMs,
          spreadMs: s.spreadMs,
        }
      : null,
    rhythmSlip: slip
      ? { id: slip.at.expected.id, string: stringName(slip.at.expected.string), fret: slip.at.expected.fret, beatsAfterLastNote: { written: inBeats(slip.writtenMs), played: inBeats(slip.playedMs) } }
      : undefined,
    stopped: stop ? { played: stop.played, of: stop.of, before: { id: stop.before.id, string: stringName(stop.before.string), fret: stop.before.fret } } : undefined,
    notes,
    freePlay: m.match
      ? null
      : {
          notes: transcribe(m.played.slice(0, MAX_SENT_NOTES)).map((t) => ({ ms: t.timeMs, note: t.name, legato: t.kind === "change" || undefined })),
          gapSpreadMs: gapSpreadMs(m.played),
        },
    techniques: m.techniques ? { counts: m.techniques.counts, slap: m.techniques.slap } : null,
    sound: m.sound,
    // Left out while nothing is measured, so an empty list never reads as "the hand is fine".
    ...(m.posture.cameraOn ? { posture: m.posture } : null),
    keyframes: m.keyframes,
    local: { biggestFix: verdict.fix, suggestedBpm: verdict.nextBpm },
  };
}

export type TakeBundle = ReturnType<typeof takeBundle> & {
  progress?: Progress | null;
  /** The browser has tried other words, a slower click and looping the hard notes (`practice.ts`). */
  stuck?: { takes: number; looped: boolean };
};

export interface Progress {
  /** Against their last take of the same notes. */
  overall: "better" | "same" | "worse";
  /** The problem the last take had and this one doesn't. */
  fixed: FixKind | null;
  rightBefore: string;
  rightNow: string;
  bpmBefore: number;
}

/**
 * Better or worse than their last go at the same notes. Small changes are "same":
 * two takes by the same hands are never identical.
 */
export function progressOf(before: TakeMeasurements | null, now: TakeMeasurements): Progress | null {
  const a = before?.match?.summary;
  const b = now.match?.summary;
  if (!before?.exercise || !now.exercise || !a || !b || !a.expected || !b.expected) return null;
  const places = (e: Exercise) => e.notes.map((n) => `${n.string}.${n.fret}@${n.beat}`).join(" ");
  if (places(before.exercise) !== places(now.exercise)) return null;
  const share = b.hits / b.expected - a.hits / a.expected;
  const steadier = (a.meanAbsMs ?? 0) - (b.meanAbsMs ?? 0);
  const was = localVerdict(before).fix;
  const is = localVerdict(now).fix;
  const overall = share >= 0.1 || (share >= 0 && (steadier >= 10 || (is === "clean" && was !== "clean"))) ? "better" : share <= -0.1 || (share <= 0 && steadier <= -10) ? "worse" : "same";
  return {
    overall,
    fixed: was !== "clean" && was !== "nothing" && was !== is ? was : null,
    rightBefore: `${a.hits}/${a.expected}`,
    rightNow: `${b.hits}/${b.expected}`,
    bpmBefore: before.ownTempoBpm ?? before.exercise.bpm,
  };
}

/** One line per take for the session's history, sent with later requests. */
export function takeLine(m: TakeMeasurements): string {
  const v = localVerdict(m);
  const s = m.match?.summary;
  if (!s) return `free play: ${m.played.length} notes`;
  const what = m.section ? `bars ${m.section.fromBar}-${m.section.toBar} @${m.section.speedPercent}%` : m.exercise ? `${m.exercise.label} @${m.exercise.bpm}` : "take";
  const tempo = m.ownTempoBpm ? ` (no click, own tempo ${m.ownTempoBpm})` : "";
  return `${what}${tempo}: ${s.hits}/${s.expected} right${s.late + s.early ? `, ${s.late + s.early} right but late or early` : ""}${s.unnamed ? `, ${s.unnamed} unclear` : ""}${s.extras ? `, ${s.extras} extra` : ""}, mean ${s.meanAbsMs ?? "-"} ms, main issue ${v.fix}`;
}

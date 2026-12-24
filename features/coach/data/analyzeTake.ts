/**
 * One take, measured: matching, technique checks, sound descriptors and hand
 * readings put together into `TakeMeasurements`. Pure: the session hook
 * gathers the raw pieces while the player plays and calls this once the take
 * ends.
 */

import { expandGhosts, openMidi, type Exercise, type ExpectedNote } from "./exercise";
import { pickKeyframes, type KeyframeCandidate } from "./keyframes";
import { alignFree, matchTake, MATCH_WINDOW_MS, type AlignedTake, type MatchResult, type PlayedNote } from "./match";
import { fingerOnNote, habitsOf, pickFrettingHand, readHand, type Hand, type HandReading, type NeckFrame } from "./posture";
import {
  attackDbAt,
  attackSpreadDb,
  measureNotes,
  median,
  referenceFor,
  isSoundPattern,
  soundFlags,
  typicalOf,
  type NoteSoundStats,
  type SoundFlag,
  type SoundReference,
} from "./soundDescriptors";
import { noteStyle, type NoteModel, type NoteStyle } from "./noteModel";
import { findBuzz, type Buzzing } from "./fretBuzz";
import { heldSounds, noteLevel, withoutHeld } from "./heldSound";
import { CUT, cutShortOf, findCut } from "./cutShort";
import { findLingering, mutingOf, type Lingering } from "./lingering";
import { checkTechniques } from "./techniques";
import type { NoteExtras, TakeMeasurements } from "./takeSummary";

export interface RawNote {
  id: number;
  /** Onset on the context clock, latency removed, seconds. */
  ctx: number;
  /** On the expected notes' clock (ms from the exercise's first beat), when there is one. */
  timeMs: number | null;
  midi: number | null;
  cents: number;
  kind: "pluck" | "change";
}

export interface HandSample {
  /** Context clock, seconds (camera delay already allowed for). */
  ctx: number;
  hands: Hand[];
}

export interface TakeInput {
  mode: TakeMeasurements["mode"];
  exercise: Exercise | null;
  expected: ExpectedNote[] | null;
  section: TakeMeasurements["section"];
  notes: RawNote[];
  /** The take's audio and the context time of its first sample. */
  samples: Float32Array;
  sampleRate: number;
  samplesStart: number;
  durationSec: number;
  reference: SoundReference;
  neck: NeckFrame | null;
  cameraOn: boolean;
  hands: HandSample[];
  candidates: KeyframeCandidate[];
  complete: boolean;
  /**
   * Played without the click: try to line the notes up with `expected` at the
   * player's own tempo. When they don't line up it's free play (no match).
   */
  align?: { notesPerRep: number };
  /** Hears how a note was played, when this copy of the app has it. */
  noteModel?: NoteModel | null;
}

/** For the tab: the written note that rang on, and until when, ms from the first beat. */
export interface RingTail {
  expectedId: number;
  toMs: number;
}

export function ringTails(r: TakeResult): RingTail[] {
  const by = new Map<number, ExpectedNote>();
  r.match?.notes.forEach((m) => m.played && by.set(m.played.id, m.expected));
  const to = new Map<number, number>();
  for (const l of r.lingering) {
    const from = by.get(l.id);
    const at = by.get(l.under ?? l.after!);
    if (!from || !at) continue;
    const end = at.timeMs + at.lengthMs + (l.under === null ? 300 : 0);
    to.set(from.id, Math.max(to.get(from.id) ?? 0, end));
  }
  return [...to].map(([expectedId, toMs]) => ({ expectedId, toMs }));
}

export interface TakeResult {
  measurements: TakeMeasurements;
  match: MatchResult | null;
  played: PlayedNote[];
  sound: Map<number, NoteSoundStats>;
  soundFlagsByPlayed: Map<number, SoundFlag[]>;
  /** Notes that should have stopped, by played note id; empty unless it's a habit. */
  lingering: Lingering[];
  keyframes: KeyframeCandidate[];
}

/** Camera frames are read a little after the moment they show. */
const HAND_SETTLE_SEC = 0.06;
const HAND_WINDOW_SEC = 0.2;

function nearestHand(hands: readonly HandSample[], t: number): HandSample | null {
  let best: HandSample | null = null;
  let bestD = HAND_WINDOW_SEC;
  for (const h of hands) {
    const d = Math.abs(h.ctx - t);
    if (d < bestD) {
      best = h;
      bestD = d;
    }
  }
  return best;
}

/** A guess at the string for a note heard in free play: the lowest that can reach it by fret 12. */
function stringForMidi(midi: number | null): number | null {
  if (midi === null) return null;
  for (let s = 1; s <= 4; s++) if (midi - openMidi(s) <= 12 && midi >= openMidi(s)) return s;
  return 4;
}

/**
 * A sound this far under the take's right notes is a finger landing or a string let
 * go, not a note, dB. On real clean notes, plucks stay within 5 dB of the typical one and
 * nearly all the noise between them is 10 or more below (docs/ai-coach.md, "Raw clips").
 */
const NOISE_DB = 10;
/** With too few right notes to know the usual level: plucks stay this close to the loudest one's. */
const PLUCK_RANGE_DB = 5;

/**
 * What was heard between the notes without being one: anything unmatched and very
 * quiet, the pitch sagging as a finger lets go, and a buzzing note settling. Right notes and ghost notes are
 * never noise, however quiet.
 */
export function noiseBetween(match: MatchResult, played: readonly PlayedNote[], level: ReadonlyMap<number, number>, buzzing: readonly Buzzing[] = []): Set<number> {
  const hits = new Set(match.notes.flatMap((n) => (n.verdict === "hit" && n.played ? [n.played.id] : [])));
  const ghosts = new Set(match.ghosts.map((n) => n.id));
  const right = [...hits].flatMap((id) => level.get(id) ?? []);
  const typical = right.length >= 4 ? median(right) : level.size ? Math.max(...level.values()) - PLUCK_RANGE_DB : null;
  const noise = new Set<number>();
  let before: number | null = null;
  for (const n of played) {
    const db = level.get(n.id);
    const faint = typical !== null && db !== undefined && db < typical - NOISE_DB;
    const letGo = n.kind === "change" && n.midi !== null && before !== null && n.midi < before;
    const settling = buzzing.some((b) => b.id !== n.id && b.midi === n.midi && Math.abs(n.timeMs - b.atMs) < 200);
    if (!hits.has(n.id) && !ghosts.has(n.id) && (faint || letGo || settling)) noise.add(n.id);
    else if (n.midi !== null) before = n.midi;
  }
  return noise;
}

/**
 * While they play: the notes that aren't in the tab, once it's certain they don't
 * belong to one that is. The same rule for noise as when the take is judged.
 */
export function straysSoFar(match: MatchResult, played: readonly PlayedNote[], level: ReadonlyMap<number, number>, nowMs: number): PlayedNote[] {
  const noise = noiseBetween(match, played, level);
  return match.extras.filter((n) => n.timeMs + MATCH_WINDOW_MS < nowMs && !noise.has(n.id));
}

export function analyzeTake(input: TakeInput): TakeResult {
  let sorted = [...input.notes].sort((a, b) => a.ctx - b.ctx);
  const t0 = sorted[0]?.ctx ?? input.samplesStart;
  let played: PlayedNote[] = sorted.map((n) => ({
    id: n.id,
    timeMs: n.timeMs ?? Math.round((n.ctx - t0) * 1000),
    midi: n.midi,
    cents: n.cents,
    kind: n.kind,
  }));
  const ctxById = new Map(sorted.map((n) => [n.id, n.ctx]));
  let aligned: AlignedTake | null = null;
  let expectedNotes = input.expected?.length ? input.expected : null;
  let matchPlayed = played;
  if (expectedNotes && input.align) {
    aligned = alignFree(expectedNotes, played, input.align.notesPerRep);
    if (aligned) {
      expectedNotes = expectedNotes.slice(0, aligned.expectedCount);
      matchPlayed = aligned.played;
    } else expectedNotes = null;
  }
  const ghostNotes = expandGhosts(input.exercise);
  const startSec = new Map(
    sorted.flatMap((n) => {
      const at = n.ctx - input.samplesStart;
      return at >= 0 && at < input.samples.length / input.sampleRate ? [[n.id, at] as const] : [];
    }),
  );
  if (expectedNotes) {
    const held = heldSounds(matchPlayed, new Map([...startSec].map(([id, at]) => [id, noteLevel(input.samples, input.sampleRate, at)])), expectedNotes);
    if (held.size) {
      sorted = sorted.map((n) => (held.has(n.id) ? { ...n, midi: null } : n));
      played = withoutHeld(played, held);
      matchPlayed = withoutHeld(matchPlayed, held);
    }
  }
  let match = expectedNotes ? matchTake(expectedNotes, matchPlayed, Infinity, ghostNotes) : null;
  const slapped = new Set(match?.notes.flatMap((m) => (m.played && (m.expected.technique === "slap" || m.expected.technique === "pop") ? [m.played.id] : [])));
  const buzzing = new Map(findBuzz(input.samples, input.sampleRate, matchPlayed, startSec, expectedNotes ?? []).flatMap((b) => (slapped.has(b.id) ? [] : [[b.id, b] as const])));

  if (match && buzzing.size) {
    // A buzzing note starts a fret too high. If that isn't what's written, go by the fret it settled on.
    const right = new Set(match.notes.flatMap((n) => (n.verdict === "hit" && n.played ? [n.played.id] : [])));
    const named = <T extends { id: number; midi: number | null }>(n: T): T => (buzzing.has(n.id) && !right.has(n.id) ? { ...n, midi: buzzing.get(n.id)!.midi } : n);
    sorted = sorted.map(named);
    played = played.map(named);
    matchPlayed = matchPlayed.map(named);
    match = matchTake(expectedNotes!, matchPlayed, Infinity, ghostNotes);
  }

  // Leave out what wasn't a note, before anything is judged or counted.
  if (match && input.samples.length) {
    const level = new Map([...startSec].map(([id, at]) => [id, attackDbAt(input.samples, input.sampleRate, at)]));
    const noise = noiseBetween(match, matchPlayed, level, [...buzzing.values()]);
    if (noise.size) {
      sorted = sorted.filter((n) => !noise.has(n.id));
      played = played.filter((n) => !noise.has(n.id));
      match = matchTake(expectedNotes!, matchPlayed.filter((n) => !noise.has(n.id)), Infinity, ghostNotes);
    }
  }
  const ghostIds = new Set(match?.ghosts.map((n) => n.id));
  const expectedByPlayed = new Map<number, ExpectedNote>();
  match?.notes.forEach((m) => m.played && expectedByPlayed.set(m.played.id, m.expected));

  // Sound, per played note.
  const sr = input.sampleRate;
  const soundInputs = sorted.map((n, i) => {
    const exp = expectedByPlayed.get(n.id);
    return {
      id: n.id,
      startSec: n.ctx - input.samplesStart,
      nextSec: i + 1 < sorted.length ? sorted[i + 1].ctx - input.samplesStart : null,
      midi: n.midi ?? exp?.midi ?? null,
      string: exp?.string ?? stringForMidi(n.midi),
    };
  });
  const usable = soundInputs.filter((s) => s.startSec >= 0 && s.startSec < input.samples.length / sr);
  const stats = input.samples.length ? measureNotes(input.samples, sr, usable) : [];
  const sound = new Map(stats.map((s) => [s.id, s]));
  const hasReference = Object.keys(input.reference).length > 0;
  const counts: Partial<Record<SoundFlag, number>> = {};
  const soundFlagsByPlayed = new Map<number, SoundFlag[]>();
  const typical = match ? typicalOf(stats.filter((s) => expectedByPlayed.has(s.id))) : null;
  for (const s of stats) {
    const inp = usable.find((u) => u.id === s.id)!;
    const exp = expectedByPlayed.get(s.id);
    const raw = sorted.find((n) => n.id === s.id)!;
    // A ghost note is meant to be a dead thump.
    if (ghostIds.has(s.id)) continue;
    const flags = soundFlags(s, referenceFor(input.reference, inp.string), {
      typical,
      slap: exp?.technique === "slap" || exp?.technique === "pop",
      // A legato note has no pluck of its own to be weak or die.
      noAttack: raw.kind === "change" || (raw.midi === null && !exp),
      // A written note that came out as a thump with no pitch may well be a dead one.
      unnamed: raw.midi === null,
      buzz: buzzing.has(s.id),
    });
    soundFlagsByPlayed.set(s.id, flags);
    for (const f of flags) counts[f] = (counts[f] ?? 0) + 1;
  }
  // A flag here and there is measuring noise; only a pattern is passed on.
  for (const f of Object.keys(counts) as SoundFlag[]) if (!isSoundPattern(counts[f], stats.length - ghostIds.size)) delete counts[f];
  for (const [id, flags] of soundFlagsByPlayed) soundFlagsByPlayed.set(id, flags.filter((f) => counts[f]));
  const hitIds = new Set(match?.notes.filter((n) => n.verdict === "hit" && n.played).map((n) => n.played!.id) ?? []);
  // Muting has its own rule for what's a habit, so it's added after the others are filtered.
  const scale = aligned?.scale ?? 1;
  const lingering = input.samples.length
    ? findLingering(
        input.samples,
        sr,
        usable.map((u) => {
          const exp = expectedByPlayed.get(u.id);
          // A right note is often heard an octave low, above all with a low string ringing
          // under it. What's written says which one it really was.
          const hit = hitIds.has(u.id);
          return { id: u.id, startSec: u.startSec, midi: hit && exp ? exp.midi : ghostIds.has(u.id) ? null : u.midi, string: u.string, lengthSec: exp ? (exp.lengthMs * scale) / 1000 : null };
        }),
      )
    : [];
  const muting = mutingOf(lingering, usable.length, (s) => openMidi(s));
  if (muting) {
    counts.ringing = muting.underNotes + muting.intoRests;
    for (const l of lingering) {
      const at = l.under ?? l.after!;
      const flags = soundFlagsByPlayed.get(at) ?? [];
      if (!flags.includes("ringing")) soundFlagsByPlayed.set(at, [...flags, "ringing"]);
    }
  }
  // Notes let go too soon. Slaps and pops are short by nature.
  const held = usable.flatMap((u) => {
    const exp = expectedByPlayed.get(u.id);
    if (!exp || !hitIds.has(u.id) || exp.technique === "slap" || exp.technique === "pop") return [];
    const lengthSec = (exp.lengthMs * scale) / 1000;
    return lengthSec < CUT.minLengthSec ? [] : [{ id: u.id, startSec: u.startSec, nextSec: u.nextSec, lengthSec }];
  });
  const cutShort = cutShortOf(findCut(input.samples, sr, held), held.length);
  // Evenness of plucking: real plucks only, and with expected notes only the ones that hit.
  const plucked = new Set(sorted.filter((n) => n.kind === "pluck" && n.midi !== null && (!match || hitIds.has(n.id))).map((n) => n.id));
  // Without the player's clean notes there is nothing to compare loudness and sustain with.
  const peak = stats.reduce((m, s) => Math.max(m, s.attackDb), -140);
  const reliable = stats.length >= 2 && peak > -45;

  // Only for notes that were meant to be slapped: it's the one thing it's asked about so far.
  const style = new Map<number, NoteStyle>();
  if (input.noteModel) {
    for (const s of usable) {
      const want = expectedByPlayed.get(s.id)?.technique;
      if (want === "slap" || want === "pop") style.set(s.id, noteStyle(input.noteModel, input.samples, sr, s.startSec));
    }
  }

  const techniques = match
    ? checkTechniques({
        matches: match.notes,
        sound,
        style,
        samples: input.samples,
        sampleRate: sr,
        toSampleSec: (ms) => {
          // Without the click, undo the fitted tempo: played ms are from the first note.
          if (aligned) return t0 + (aligned.scale * ms + aligned.offsetMs) / 1000 - input.samplesStart;
          // With it, played notes run at real time against the click, so one offset maps the clocks.
          const first = played[0];
          const base = (ctxById.get(first.id) ?? t0) - first.timeMs / 1000;
          return base + ms / 1000 - input.samplesStart;
        },
      })
    : null;

  // Hands, at each played note.
  const extras = new Map<number, NoteExtras>();
  const perNote: Array<{ noteId: number; flags: HandReading["flags"] }> = [];
  let seen = 0;
  if (input.neck && input.cameraOn) {
    for (const n of sorted) {
      const h = nearestHand(input.hands, n.ctx + HAND_SETTLE_SEC);
      const exp = expectedByPlayed.get(n.id);
      const reading = h ? readHand(input.neck, pickFrettingHand(input.neck, h.hands)) : null;
      if (reading?.ok) seen++;
      const key = exp?.id ?? -1 - n.id;
      if (reading?.ok) perNote.push({ noteId: key, flags: reading.flags });
      const onFret = reading && exp ? fingerOnNote(input.neck, reading, exp.string, exp.fret) : null;
      extras.set(key, {
        sound: soundFlagsByPlayed.get(n.id) ?? [],
        finger: onFret ? onFret.finger : null,
        fretGap: onFret?.gap ?? null,
      });
    }
  } else {
    for (const n of sorted) {
      const exp = expectedByPlayed.get(n.id);
      extras.set(exp?.id ?? -1 - n.id, { sound: soundFlagsByPlayed.get(n.id) ?? [], finger: null, fretGap: null });
    }
  }
  const habits = habitsOf(perNote);
  const habitWords = new Set(habits.map((h) => habitReason(h.flag, h.finger)));
  const keyframes = input.cameraOn ? pickKeyframes(input.candidates, (r) => habitWords.has(r)) : [];

  const measurements: TakeMeasurements = {
    mode: input.align && !match ? "free" : input.mode,
    exercise: match ? input.exercise : null,
    section: match ? input.section : null,
    durationSec: input.durationSec,
    match,
    played,
    extras,
    techniques,
    sound: { reliable, counts, muting, cutShort, attackSpreadDb: attackSpreadDb(stats.filter((s) => plucked.has(s.id))), hasReference },
    posture: {
      cameraOn: input.cameraOn && input.neck !== null,
      handVisiblePct: input.neck && input.cameraOn && sorted.length ? Math.round((100 * seen) / sorted.length) : null,
      habits,
    },
    keyframes: keyframes.map((k) => ({ reason: k.reason, noteId: k.noteId })),
    complete: input.complete,
    ownTempoBpm: aligned && input.exercise ? Math.round(input.exercise.bpm / aligned.scale) : null,
  };
  return { measurements, match, played, sound, soundFlagsByPlayed, lingering: muting ? lingering : [], keyframes };
}

const FINGER_WORDS: Record<string, string> = { index: "first finger", middle: "second finger", ring: "third finger", pinky: "pinky", thumb: "thumb" };

/** The words a keyframe is labelled with, shared by the picker and the habit list. */
export function habitReason(flag: string, finger: string): string {
  if (flag === "thumb_over") return "thumb over the neck";
  return `${flag === "curled" ? "curled" : "flying"} ${FINGER_WORDS[finger] ?? finger}`;
}

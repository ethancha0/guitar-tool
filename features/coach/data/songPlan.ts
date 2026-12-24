/**
 * Learning one song over many lessons: its parts, how well each bar is known, a
 * goal with a date, and what to do today. Pure: `today` always comes in as a
 * local "YYYY-MM-DD".
 *
 * Progress is measured, never judged by a model. A bar is
 *  - learning once it's been tried,
 *  - solid after `CLEAN_RUN` clean takes in a row at the goal's speed,
 *  - mastered when it's clean again on a later day.
 * Speeds are kept with each, so a goal raised from half to full speed doesn't
 * count half-speed work.
 */

import type { TrackTab } from "@/features/player/data/trackSynth";
import { byBar, isClean, extrasAllowed, isUnnamed, tooManyUnnamed, type MatchResult } from "./match";

export const CLEAN_RUN = 3;
/** This many poor takes in a row, at a speed it was good at, and it drops a step. */
const SLIPS = 2;
/** Tempos are whole numbers, so a percent can land just under the one asked for. */
const SPEED_SLACK = 1.5;
/** Mastered parts come back for a check after this long. */
const RECHECK_DAYS = 7;
/** The most bars one click-along plays (`clampSection`). */
const MAX_SECTION = 16;
/** Bars worked on at once. */
const BLOCK = 4;
/** More new bars a day than this and the date is called ambitious. A guess, not measured. */
const MANY_BARS_A_DAY = 4;
export const MAX_PARTS = 40;
export const MAX_PART_NAME = 40;
export const MAX_NOTE = 200;

export interface Part {
  name: string;
  /** 1-based first bar. It runs until the next part starts. */
  from: number;
}
export interface PartRange extends Part {
  to: number;
  /** An earlier part with exactly the same notes, as an index. They share progress. */
  sameAs: number | null;
}

export const GOAL_SPEEDS = [100, 75, 50] as const;
export type GoalSpeed = (typeof GOAL_SPEEDS)[number];
export const SPEED_NAME: Record<GoalSpeed, string> = { 100: "Full speed", 75: "Three-quarter speed", 50: "Half speed" };

export interface Goal {
  /** First bars of the parts to learn. */
  parts: number[];
  speed: GoalSpeed;
  by: string;
  setOn: string;
  /** Different bars already learned on that day, so the pace counts only new ones. */
  had: number;
}

export interface BarRecord {
  /** Speeds (percent) of the last clean takes in a row, at most `CLEAN_RUN`. */
  cleans: number[];
  /** The speed it's solid at; 0 = not yet. */
  solid: number;
  solidOn: string | null;
  mastered: number;
  slips: number;
  lastOn: string;
}

export interface PartNote {
  /** First bar of the part it's about. */
  from: number;
  text: string;
}

export interface SongPlan {
  /** Null until they're known: from the tab, or confirmed by the player. */
  parts: Part[] | null;
  goal: Goal | null;
  /** They chose to practise without one. */
  noGoal: boolean;
  bars: Record<string, BarRecord>;
  notes: PartNote[];
  /** What got solid in the last lesson, for the next hello; null when nothing did. */
  lastGain: string | null;
  updatedAt: number;
}

export const emptyPlan = (): SongPlan => ({ parts: null, goal: null, noGoal: false, bars: {}, notes: [], lastGain: null, updatedAt: 0 });

export type BarStatus = "rest" | "new" | "learning" | "solid" | "mastered";
const learned = (s: BarStatus) => s === "solid" || s === "mastered";

// --- days --------------------------------------------------------------------------

export function dayOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const isDay = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(ms(x)).toJSON()?.slice(0, 10) === x;
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000);
export const addDays = (day: string, n: number) => new Date(ms(day) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);
export const sayDay = (day: string, month: "long" | "short" = "long") => new Date(ms(day)).toLocaleDateString("en-US", { month, day: "numeric", timeZone: "UTC" });

// --- the song ------------------------------------------------------------------------

export interface SongBars {
  count: number;
  /** What's written in each bar; equal strings are the same notes. Index 0 = bar 1. */
  sigs: string[];
  /** Bars with something to play. */
  playable: boolean[];
}

export function songBars(tab: TrackTab): SongBars {
  const by: string[][] = Array.from({ length: tab.barCount }, () => []);
  const playable = by.map(() => false);
  for (const n of tab.notes) {
    const i = n.pos?.bar ?? -1;
    if (n.meta.occurrence !== 1 || !by[i]) continue;
    by[i].push(`${n.string}:${n.dead ? "x" : n.fret}@${Math.round(n.meta.beatInBar * 48)}+${Math.round(n.meta.durationBeats * 48)}${n.technique ?? ""}`);
    if (!n.dead && n.string !== undefined && n.fret !== undefined) playable[i] = true;
  }
  return { count: tab.barCount, sigs: by.map((b) => b.sort().join(" ")), playable };
}

/** In order, in range, one per bar, each with a name of its own; the first covers bar 1. */
export function cleanParts(parts: readonly Part[], barCount: number): Part[] {
  const at = new Map<number, string>();
  for (const p of parts) {
    const from = Math.round(p.from);
    if (from >= 1 && from <= barCount && !at.has(from)) at.set(from, p.name.replace(/\s+/g, " ").trim().slice(0, MAX_PART_NAME) || `Bar ${from}`);
  }
  if (!at.size) return [];
  if (!at.has(1)) at.set(1, "Start");
  const list = [...at].sort((a, b) => a[0] - b[0]).slice(0, MAX_PARTS).map(([from, name]) => ({ name, from }));
  const total = new Map<string, number>();
  for (const p of list) total.set(p.name.toLowerCase(), (total.get(p.name.toLowerCase()) ?? 0) + 1);
  const used = new Set(list.filter((p) => total.get(p.name.toLowerCase()) === 1).map((p) => p.name.toLowerCase()));
  return list.map((p) => {
    if (total.get(p.name.toLowerCase()) === 1) return p;
    let n = 1;
    while (used.has(`${p.name} ${n}`.toLowerCase())) n++;
    const name = `${p.name} ${n}`;
    used.add(name.toLowerCase());
    return { ...p, name };
  });
}

/** The parts named in the tab file, or null when it has none worth using. */
export function partsFromTab(tab: TrackTab): Part[] | null {
  const named = (tab.sections ?? []).map((s) => ({ name: /^[A-Z0-9]$/i.test(s.name.trim()) ? `Part ${s.name.trim().toUpperCase()}` : s.name, from: s.fromBar }));
  const parts = cleanParts(named, tab.barCount);
  return parts.length > 1 ? parts : null;
}

/**
 * A guess for a tab with no names. Repeats are found by comparing notes, which is
 * reliable; which of them is the verse is not, so the player always checks this.
 */
export function guessParts(song: SongBars): Part[] {
  const { sigs, count } = song;
  const group: number[] = Array(count).fill(-1);
  let groups = 0;
  // The longest repeated runs first. Eight bars at most: a verse and chorus that
  // always come together would otherwise be one block.
  for (let len = 8; len >= BLOCK; len -= BLOCK) {
    for (let a = 0; a + len <= count; a++) {
      const run = sigs.slice(a, a + len);
      if (new Set(run).size < 2 || group.slice(a, a + len).some((g) => g >= 0)) continue;
      const again: number[] = [];
      for (let b = a + len; b + len <= count; b++) {
        if (group.slice(b, b + len).every((g) => g < 0) && run.every((s, i) => s === sigs[b + i])) {
          again.push(b);
          b += len - 1;
        }
      }
      if (!again.length) continue;
      for (const s of [a, ...again]) group.fill(groups, s, s + len);
      groups++;
    }
  }
  if (!groups) {
    const size = count <= 12 ? 4 : 8;
    return cleanParts(Array.from({ length: Math.ceil(count / size) }, (_, i) => ({ name: `Part ${i + 1}`, from: i * size + 1 })), count);
  }
  const blocks: Array<{ from: number; to: number; g: number }> = [];
  group.forEach((g, i) => {
    const last = blocks[blocks.length - 1];
    if (last && last.g === g) last.to = i;
    else blocks.push({ from: i, to: i, g });
  });
  const order: number[] = [];
  blocks.forEach((b) => b.g >= 0 && !order.includes(b.g) && order.push(b.g));
  const names = ["Verse", "Chorus", "Bridge"];
  return cleanParts(
    blocks.map((b, i) => ({
      from: b.from + 1,
      name: b.g >= 0 ? (names[order.indexOf(b.g)] ?? `Part ${order.indexOf(b.g) + 1}`) : i === 0 ? "Intro" : i === blocks.length - 1 ? "Ending" : "Interlude",
    })),
    count,
  );
}

export function partRanges(parts: readonly Part[], song: SongBars): PartRange[] {
  const out: PartRange[] = parts.map((p, i) => ({ ...p, to: (parts[i + 1]?.from ?? song.count + 1) - 1, sameAs: null }));
  const seen = new Map<string, number>();
  out.forEach((p, i) => {
    const key = song.sigs.slice(p.from - 1, p.to).join("|");
    if (!song.playable.slice(p.from - 1, p.to).some(Boolean)) return;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    else p.sameAs = first;
  });
  return out;
}

// --- one song and its plan, together ------------------------------------------------------

export interface SongView {
  song: SongBars;
  plan: SongPlan;
  parts: PartRange[];
  /** The parts in the goal, or all of them. */
  goalParts: PartRange[];
  speed: number;
}

export function songView(song: SongBars, plan: SongPlan): SongView {
  const parts = partRanges(plan.parts ?? [{ name: "Whole song", from: 1 }], song);
  const goal = plan.goal ? parts.filter((p) => plan.goal!.parts.includes(p.from)) : [];
  return { song, plan, parts, goalParts: goal.length ? goal : parts, speed: plan.goal?.speed ?? 100 };
}

const barsOf = (p: { from: number; to: number }) => Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i);
export const partAt = (v: SongView, bar: number) => v.parts.find((p) => bar >= p.from && bar <= p.to) ?? v.parts[0];

/** The bar that holds this one's progress: the same bar of the first identical part. */
function canon(v: SongView, bar: number): number {
  const p = partAt(v, bar);
  return p.sameAs === null ? bar : v.parts[p.sameAs].from + (bar - p.from);
}
const record = (v: SongView, bar: number): BarRecord | undefined => v.plan.bars[canon(v, bar)];
const meets = (speed: number, wanted: number) => speed > 0 && speed >= wanted - SPEED_SLACK;

export function barStatus(v: SongView, bar: number): BarStatus {
  if (!v.song.playable[bar - 1]) return "rest";
  const r = record(v, bar);
  if (!r) return "new";
  return meets(r.mastered, v.speed) ? "mastered" : meets(r.solid, v.speed) ? "solid" : "learning";
}

/** Bars learned in the goal. `unique` counts repeated parts once. */
export function progress(v: SongView, unique = false): { learned: number; mastered: number; total: number } {
  let bars = v.goalParts.flatMap(barsOf).filter((b) => v.song.playable[b - 1]);
  if (unique) bars = [...new Set(bars.map((b) => canon(v, b)))];
  const s = bars.map((b) => barStatus(v, b));
  return { learned: s.filter(learned).length, mastered: s.filter((x) => x === "mastered").length, total: bars.length };
}

/** "Chorus 1", "first half of Chorus 1", or "Chorus 1, bars 15 to 16". */
export function rangeName(v: SongView, from: number, to: number): string {
  const p = partAt(v, from);
  if (to > p.to) return `${p.name} to ${partAt(v, to).name}`;
  if (from === p.from && to === p.to) return p.name;
  const half = (p.to - p.from + 1) / 2;
  if (from === p.from && to === p.from + half - 1) return `first half of ${p.name}`;
  if (from === p.from + half && to === p.to) return `second half of ${p.name}`;
  return from === to ? `${p.name}, bar ${from}` : `${p.name}, bars ${from} to ${to}`;
}

// --- after a take ---------------------------------------------------------------------------

export interface BarResult {
  bar: number;
  clean: boolean;
}

/**
 * Each bar of a take, clean or not, by the same rule as a whole take (`isClean`), with at
 * most one extra. Bars that can't be
 * judged are left out: not reached, with a note a ringing string may have hidden, or
 * with several notes that had no clear pitch. A dead note is never clean.
 */
export function barResults(m: MatchResult, o: { bpm: number; beatsPerBar: number; barOffset: number; complete: boolean; unsure: ReadonlySet<number>; dead?: ReadonlySet<number> }): BarResult[] {
  const barMs = (60000 / o.bpm) * o.beatsPerBar;
  const extras = new Map<number, number>();
  for (const e of m.extras) {
    const bar = o.barOffset + Math.floor(e.timeMs / barMs) + 1;
    extras.set(bar, (extras.get(bar) ?? 0) + 1);
  }
  // One in a bar is let go, unless the take is full of them.
  const strayLimit = m.extras.length <= extrasAllowed(m.notes.length) ? 1 : 0;
  const reached = Math.max(0, ...m.notes.filter((n) => n.played).map((n) => n.expected.bar));
  const out: BarResult[] = [];
  for (const [bar, notes] of byBar(m.notes)) {
    if (!o.complete && bar >= reached) continue;
    if (notes.some((n) => n.verdict !== "hit" && o.unsure.has(n.expected.id))) continue;
    const clean = isClean(notes) && !notes.some((n) => isUnnamed(n) && o.dead?.has(n.expected.id));
    if (clean && tooManyUnnamed(notes.filter(isUnnamed).length, notes.length)) continue;
    out.push({ bar, clean: clean && (extras.get(bar) ?? 0) <= strayLimit });
  }
  return out;
}

function after(r: BarRecord | undefined, clean: boolean, speed: number, today: string): BarRecord {
  const n: BarRecord = r ? { ...r, lastOn: today } : { cleans: [], solid: 0, solidOn: null, mastered: 0, slips: 0, lastOn: today };
  if (!clean) {
    n.cleans = [];
    // Falling short at a faster speed than it was solid at says nothing about that speed.
    if (!n.solid || speed > n.solid + SPEED_SLACK) return n;
    n.slips++;
    if (n.slips < SLIPS) return n;
    n.slips = 0;
    if (n.mastered) Object.assign(n, { mastered: 0, solidOn: today });
    else Object.assign(n, { solid: 0, solidOn: null });
    return n;
  }
  n.slips = 0;
  if (n.solid && n.solidOn && n.solidOn < today) n.mastered = Math.max(n.mastered, Math.min(speed, n.solid));
  n.cleans = [...n.cleans, speed].slice(-CLEAN_RUN);
  const held = n.cleans.length === CLEAN_RUN ? Math.min(...n.cleans) : 0;
  // A point or two is rounding, and mustn't restart the wait for another day.
  if (held > n.solid + 2 * SPEED_SLACK) Object.assign(n, { solid: held, solidOn: today });
  return n;
}

export function recordTake(v: SongView, results: readonly BarResult[], speed: number, today: string): SongPlan {
  // Two copies of a bar in one take are one go at it.
  const by = new Map<number, boolean>();
  for (const r of results) if (v.song.playable[r.bar - 1]) by.set(canon(v, r.bar), (by.get(canon(v, r.bar)) ?? true) && r.clean);
  const bars = { ...v.plan.bars };
  for (const [bar, clean] of by) bars[bar] = after(bars[bar], clean, speed, today);
  return { ...v.plan, bars };
}

/** Clean takes in a row at the goal's speed, for the bar that has the fewest. */
export function cleanInRow(v: SongView, from: number, to: number): number {
  const runs = barsOf({ from, to })
    .filter((b) => v.song.playable[b - 1])
    .map((b) => {
      const c = record(v, b)?.cleans ?? [];
      const miss = c.findLastIndex((s) => !meets(s, v.speed));
      return c.length - 1 - miss;
    });
  return runs.length ? Math.min(...runs) : 0;
}

// --- changing the plan ----------------------------------------------------------------------

/** New parts keep what was learned, even where identical parts share it differently. */
export function setParts(song: SongBars, plan: SongPlan, parts: readonly Part[]): SongPlan {
  const list = cleanParts(parts, song.count);
  const old = songView(song, plan);
  const next = songView(song, { ...plan, parts: list, goal: null });
  const bars: SongPlan["bars"] = {};
  for (let b = 1; b <= song.count; b++) {
    const r = record(old, b);
    if (r) bars[canon(next, b)] ??= r;
  }
  const starts = new Set(list.map((p) => p.from));
  const kept = plan.goal?.parts.filter((f) => starts.has(f)) ?? [];
  return {
    ...plan,
    parts: list,
    bars,
    goal: plan.goal && kept.length ? { ...plan.goal, parts: kept } : null,
    notes: plan.notes.map((n) => ({ ...n, from: partAt(next, n.from).from })),
  };
}

export function setGoal(song: SongBars, plan: SongPlan, g: { parts: number[]; speed: GoalSpeed; by: string }, today: string): SongPlan {
  const next: SongPlan = { ...plan, noGoal: false, goal: { ...g, setOn: today, had: 0 } };
  next.goal!.had = progress(songView(song, next), true).learned;
  return next;
}

/** One note per part, the newest. An empty one removes it. */
export function setNote(plan: SongPlan, from: number, text: string): SongPlan {
  const t = text.trim().slice(0, MAX_NOTE);
  const rest = plan.notes.filter((n) => n.from !== from);
  return { ...plan, notes: t ? [...rest, { from, text: t }].sort((a, b) => a.from - b.from) : rest };
}

/** Part names as said out loud, to first bars. None matched, or none given, is null. */
export function partsNamed(v: SongView, names: readonly string[]): number[] | null {
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const wanted = names.map(flat);
  const hit = v.parts.filter((p) => wanted.includes(flat(p.name))).map((p) => p.from);
  return hit.length ? hit : null;
}

/** Words around a part's name that don't change what's asked: "hello, is it okay if we just learn the ...". */
const AROUND = new Set(
  ("hello hi hey coach ok okay yeah yes yep sure alright right cool um uh so and well actually maybe please thanks thank you is it if we i i'd i'll i'm me us my lets let's let " +
    "just only want wanna like love would could can to gonna going go get into straight jump take learn practice practise play do try work on start begin with at from focus " +
    "the a this that 1 part section bit song now first today instead then for of").split(" "),
);
const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const spoken = (s: string) =>
  s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9']+/g, " ").trim().split(" ").map((w) => (NUMBERS.includes(w) ? String(NUMBERS.indexOf(w)) : w)).join(" ");

/**
 * The part they asked to play, by its first bar, or null when they named none, more
 * than one, or said anything else with it ("slower", "not", "why"): that's for Claude.
 * "Chorus" is enough for "Chorus 1" when there's only one.
 */
export function partAsked(v: SongView, raw: string): number | null {
  const text = ` ${spoken(raw).replace(/\b(how|what) about\b/g, " ")} `.replace(/ +/g, " ");
  const bare = (n: string) => n.replace(/ \d+$/, "");
  const names = v.parts.map((p) => spoken(p.name));
  const called = v.parts.flatMap((p, i) => {
    const short = bare(names[i]);
    return [names[i], ...(names.filter((n) => bare(n) === short).length === 1 ? [short] : [])].map((name) => ({ name, from: p.from }));
  });
  const hit = called.filter((c) => c.name && text.includes(` ${c.name} `)).sort((a, b) => b.name.length - a.name.length)[0];
  if (!hit) return null;
  const rest = text.replace(` ${hit.name} `, " ").trim();
  return !rest || rest.split(" ").every((w) => AROUND.has(w)) ? hit.from : null;
}

const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/**
 * A part, a speed or both, said plainly enough to start without asking Claude: "can we do verse one
 * at seventy-five percent". `from` is null when only a speed was said. Null for anything more.
 */
export function sectionAsked(v: SongView, raw: string): { from: number | null; speed: number | null } | null {
  const { text, speed } = splitSpeed(raw);
  const from = partAsked(v, text);
  if (from !== null) return { from, speed };
  if (speed === null) return null;
  const rest = text.split(" ").filter((w) => w && w !== "it");
  return rest.every((w) => AROUND.has(w)) ? { from: null, speed } : null;
}

export const speedAsked = (raw: string): number | null => splitSpeed(raw).speed;

/** The speed they named, as a percent, and what's left of the sentence. */
function splitSpeed(raw: string): { text: string; speed: number | null } {
  let text = spoken(raw.replace(/%/g, " percent ")).replace(/\b(with|and|to) (the )?(music|backing track|recording)( on)?\b/g, " ");
  let speed: number | null = null;
  const take = (re: RegExp, to: (m: RegExpMatchArray) => number) => {
    const m = speed === null ? text.match(re) : null;
    if (!m) return;
    speed = to(m);
    text = text.replace(m[0], " ");
  };
  take(/\b(\d{2,3}) percent( speed| tempo)?\b/, (m) => Number(m[1]));
  take(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)( \d)? percent( speed| tempo)?\b/, (m) => TENS[m[1]] + Number(m[2] ?? 0));
  take(/\bhalf (the )?(speed|tempo)\b/, () => 50);
  take(/\b(full|normal|goal) (speed|tempo)\b/, () => 100);
  return { text: text.replace(/ +/g, " ").trim(), speed };
}

// --- the way there ------------------------------------------------------------------------------

export interface Step {
  by: string;
  what: string;
}

/** Up to three steps of new parts, then all of it. Always from today, so a late plan fixes itself. */
export function draftSteps(v: SongView, by: string, today: string): Step[] {
  const days = daysBetween(today, by);
  if (days < 1) return [];
  const chosen = new Set(v.goalParts.map((p) => v.parts.indexOf(p)));
  const learn = v.goalParts.filter((p) => {
    if (p.sameAs !== null && chosen.has(p.sameAs)) return false;
    return barsOf(p).some((b) => !learned(barStatus(v, b)) && barStatus(v, b) !== "rest");
  });
  const names = learn.map((p) => {
    const i = v.parts.indexOf(p);
    const same = v.goalParts.filter((q) => q !== p && q.sameAs !== null && (q.sameAs === i || q.sameAs === p.sameAs));
    return same.length ? `${p.name} (${same.map((q) => q.name).join(", ")} ${same.length > 1 ? "are" : "is"} the same)` : p.name;
  });
  const groups = Math.min(3, names.length, Math.max(1, days - 1));
  const out: string[] = [];
  for (let i = 0, g = 0; i < names.length; g++) {
    const take = Math.ceil((names.length - i) / (groups - g));
    out.push(names.slice(i, i + take).join(", "));
    i += take;
  }
  const all = v.goalParts.length === v.parts.length ? "Whole song" : v.goalParts.length > 1 ? "All of it" : v.goalParts[0].name;
  out.push(`${all} without stopping, at ${SPEED_NAME[v.speed as GoalSpeed].toLowerCase()}`);
  return out.map((what, k) => ({ what, by: addDays(today, (days * (k + 1)) / out.length) }));
}

/** New bars a day this goal asks for, when that's a lot; else null. */
export function tooMany(v: SongView, by: string, today: string): number | null {
  const p = progress(v, true);
  const perDay = (p.total - p.learned) / Math.max(1, daysBetween(today, by));
  return perDay > MANY_BARS_A_DAY ? Math.ceil(perDay) : null;
}

export interface Pace {
  word: "Goal reached" | "All learned" | "Ahead of plan" | "On track" | "Behind plan" | "Date passed";
  /** When it would be done at the speed so far, if that's after the date. */
  likely: string | null;
}

export function pace(v: SongView, today: string): Pace | null {
  const g = v.plan.goal;
  if (!g) return null;
  const p = progress(v, true);
  if (p.mastered === p.total) return { word: "Goal reached", likely: null };
  if (p.learned === p.total) return { word: "All learned", likely: null };
  if (today > g.by) return { word: "Date passed", likely: null };
  const total = Math.max(1, daysBetween(g.setOn, g.by));
  const gone = daysBetween(g.setOn, today);
  const got = p.learned - g.had;
  // The last quarter is for putting it together.
  const due = (p.total - g.had) * Math.min(1, gone / (total * 0.75));
  const slack = Math.max(2, (p.total - g.had) * 0.1);
  const word = got > due + slack ? "Ahead of plan" : got >= due - slack ? "On track" : "Behind plan";
  const need = got > 0 ? ((p.total - p.learned) * gone) / got : null;
  const likely = word === "Behind plan" && gone >= 3 && need !== null && gone + need > total ? addDays(today, Math.ceil(need)) : null;
  return { word, likely };
}

export interface Focus {
  from: number;
  to: number;
  speed: number;
  name: string;
  why: "learn" | "check" | "run";
}

/** Today's bars, and a learned part to look back at first. `only`: the part they asked for, by its first bar. */
export function todays(all: SongView, today: string, only?: number): { focus: Focus; check: string | null } {
  const v = only === undefined ? all : { ...all, goalParts: all.parts.filter((p) => p.from === only) };
  const stale = (b: number) => {
    const s = barStatus(v, b);
    const r = record(v, b);
    return !!r && ((s === "solid" && !!r.solidOn && r.solidOn < today) || (s === "mastered" && daysBetween(r.lastOn, today) >= RECHECK_DAYS));
  };
  const isLearned = (p: PartRange) => barsOf(p).every((b) => ["solid", "mastered", "rest"].includes(barStatus(v, b)));
  const due = v.goalParts.filter((p) => isLearned(p) && barsOf(p).some(stale));
  for (const p of v.goalParts) {
    const next = barsOf(p).find((b) => ["new", "learning"].includes(barStatus(v, b)));
    if (next === undefined) continue;
    let from = p.from + BLOCK * Math.floor((next - p.from) / BLOCK);
    let to = Math.min(p.to, from + BLOCK - 1);
    // A single bar left over belongs with the ones before it.
    if (p.to - to === 1) to = p.to;
    if (from === p.to && from > p.from) from = Math.max(p.from, from - BLOCK);
    const last = barsOf({ from, to }).filter((b) => v.song.playable[b - 1]).map((b) => record(v, b)?.cleans.at(-1) ?? 0);
    const slowest = Math.min(...last);
    const speed = Math.round(Math.min(v.speed, slowest ? slowest + 10 : Math.max(40, v.speed * 0.6)));
    return { focus: { from, to, speed, name: rangeName(v, from, to), why: "learn" }, check: due.find((d) => d !== p)?.name ?? null };
  }
  // Nothing new: a part that's due, else the one left alone the longest.
  const oldest = (q: PartRange) => barsOf(q).map((b) => record(v, b)?.lastOn ?? "9").sort()[0];
  const p = due[0] ?? [...v.goalParts].sort((a, b) => oldest(a).localeCompare(oldest(b)))[0];
  const long = p.to - p.from >= MAX_SECTION;
  const from = long && due[0] ? barsOf(p).find(stale)! : p.from;
  const to = Math.min(p.to, from + MAX_SECTION - 1);
  return { focus: { from, to, speed: v.speed, name: rangeName(v, from, to), why: due[0] ? "check" : "run" }, check: null };
}

// --- words ----------------------------------------------------------------------------------------

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The goal in one line: "Intro to Chorus 1, full speed, by January 20". */
export function goalLine(v: SongView): string | null {
  const g = v.plan.goal;
  if (!g) return null;
  const at = v.goalParts.map((p) => v.parts.indexOf(p));
  const run = at.every((x, i) => i === 0 || x === at[i - 1] + 1);
  const names = v.goalParts.map((p) => p.name);
  const what = names.length === v.parts.length ? "Whole song" : names.length > 2 && run ? `${names[0]} to ${names[names.length - 1]}` : names.join(", ");
  return `${what}, ${SPEED_NAME[g.speed].toLowerCase()}, by ${sayDay(g.by)}`;
}

/** What the coach opens a song with: two short sentences, the second a question. */
export function openingLine(v: SongView, today: string): string {
  const { focus } = todays(v, today);
  const p = pace(v, today);
  const first = p?.likely
    ? `${sayDay(v.plan.goal!.by)} looks too soon at this pace.`
    : v.plan.lastGain
      ? `Last time ${v.plan.lastGain} got steady.`
      : Object.keys(v.plan.bars).length
        ? ""
        : "Let's learn this one.";
  const next = focus.why === "learn" ? `${upper(focus.name)} next` : focus.why === "check" ? `Let's see if ${focus.name} stuck` : `${upper(focus.name)} again`;
  return `${first} ${next}, or something else?`.trim();
}

export function focusLine(f: Focus, goalSpeed: number): string {
  return `${upper(f.name)}, ${f.speed >= goalSpeed ? "at your goal speed" : "slow"}.`;
}

/** Bars by part: "Chorus 1", "half of Chorus 1", "part of Verse 1". */
function namesOf(v: SongView, bars: readonly number[]): string {
  const has = new Set(bars);
  return v.parts
    .flatMap((p) => {
      const all = barsOf(p).filter((b) => v.song.playable[b - 1]);
      const n = all.filter((b) => has.has(b)).length;
      return !n ? [] : [n === all.length ? p.name : n * 2 === all.length ? `half of ${p.name}` : `part of ${p.name}`];
    })
    .join(" and ");
}

export interface LessonResult {
  headline: string;
  /** What got solid or mastered, for the next hello; null when nothing did. */
  gain: string | null;
  /** Bars played with the click today. */
  played: number[];
  /** Something is solid now that needs another day. */
  waits: boolean;
}

export function lessonResult(before: SongView, now: SongView, played: readonly number[]): LessonResult | null {
  if (!played.length) return null;
  const up = (to: (s: BarStatus) => boolean) => played.filter((b) => !to(barStatus(before, b)) && to(barStatus(now, b)));
  const solid = up(learned);
  const mastered = up((s) => s === "mastered");
  const got = solid.length ? solid : mastered;
  const name = namesOf(now, got.length ? got : played);
  const many = name.includes(" and ");
  return {
    headline: got.length ? `${upper(name)} ${many ? "are" : "is"} ${solid.length ? "solid" : "mastered"}` : `You worked on ${name}`,
    gain: got.length ? name : null,
    played: [...played],
    waits: solid.length > 0,
  };
}

/** What Claude is told about the plan. Made once a lesson, so prompt caching holds. */
export function planContext(v: SongView, today: string) {
  const t = todays(v, today);
  return {
    today,
    goal: goalLine(v),
    pace: pace(v, today)?.word ?? null,
    parts: v.parts.map((p) => {
      const s = barsOf(p).map((b) => barStatus(v, b)).filter((x) => x !== "rest");
      return {
        name: p.name,
        bars: `${p.from}-${p.to}`,
        learned: `${s.filter(learned).length}/${s.length}`,
        ...(p.sameAs !== null ? { sameAs: v.parts[p.sameAs].name } : null),
        ...(v.plan.goal && !v.goalParts.includes(p) ? { notInGoal: true } : null),
        ...(v.plan.notes.find((n) => n.from === p.from) ? { note: v.plan.notes.find((n) => n.from === p.from)!.text } : null),
      };
    }),
    next: { bars: `${t.focus.from}-${t.focus.to}`, name: t.focus.name, speedPercent: t.focus.speed },
  };
}

// --- reading a stored plan ---------------------------------------------------------------------------

/** A plan from storage or the account, or null when it isn't one. Bad pieces are dropped. */
export function parsePlan(x: unknown): SongPlan | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (typeof o.updatedAt !== "number" || !o.bars || typeof o.bars !== "object") return null;
  const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const isPart = (p: unknown): p is Part => !!p && typeof (p as Part).name === "string" && num((p as Part).from);
  const isNote = (n: unknown): n is PartNote => !!n && typeof (n as PartNote).text === "string" && num((n as PartNote).from);
  const isRecord = (r: unknown): r is BarRecord => {
    const b = r as BarRecord;
    return !!b && Array.isArray(b.cleans) && b.cleans.every(num) && num(b.solid) && num(b.mastered) && num(b.slips) && isDay(b.lastOn) && (b.solidOn === null || isDay(b.solidOn));
  };
  const g = o.goal as Goal | null;
  const goal = g && Array.isArray(g.parts) && g.parts.every(num) && GOAL_SPEEDS.includes(g.speed) && isDay(g.by) && isDay(g.setOn) && num(g.had) ? g : null;
  return {
    parts: Array.isArray(o.parts) && o.parts.length && o.parts.every(isPart) ? o.parts : null,
    goal,
    noGoal: o.noGoal === true,
    bars: Object.fromEntries(Object.entries(o.bars).filter(([, r]) => isRecord(r))) as SongPlan["bars"],
    notes: Array.isArray(o.notes) ? o.notes.filter(isNote) : [],
    lastGain: typeof o.lastGain === "string" ? o.lastGain.slice(0, 120) : null,
    updatedAt: o.updatedAt,
  };
}

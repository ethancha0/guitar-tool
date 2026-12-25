/**
 * The script of the bass-versions skill, which makes versions in a Claude chat.
 *
 * Claude writes the music. This reads the tab, checks every bar and writes the
 * file, with the same code and so the same rules as the app. Pack it with
 * `npm run build:skill`.
 */

import {
  LEVELS,
  LEVEL_NAMES,
  barStarts,
  noteName,
  partKey,
  placeNotes,
  type Bar,
  type BarNote,
  type BassPart,
  type Grid,
  type Level,
} from "@/features/versions/data/bars";
import { ruleEasy, settleVersion } from "@/features/versions/data/easyRules";
import { versionTracks } from "@/features/versions/data/parts";
import { findBassPart, readBass } from "@/features/versions/data/readBass";
import { checkVersion, levelsFor, rateOriginal, tidyVersion, type Problem } from "@/features/versions/data/rules";
import { planSections, type Section } from "@/features/versions/data/sections";
import { addVersions, type AlphaTabLib } from "@/features/versions/data/writeVersions";
import { versionsPrompt } from "@/lib/versions/prompt";
import { MARKS_TEXT, checkMarks, has, isMarked, plain, readMarks, remark, writeMarks, type MarkedBar } from "./marks";

type Score = InstanceType<AlphaTabLib["model"]["Score"]>;

/** A mistake in what was asked for, said to Claude as is. */
export class ToolError extends Error {}

// --- the tab -----------------------------------------------------------------

export interface Tab {
  score: Score;
  /** Index of the bass among the tracks. */
  bass: number;
  /** The bass as the app reads it, and its bars with the marks of every note. */
  part: BassPart;
  played: MarkedBar[];
  sections: Section[];
  /** The versions the file already has, from an earlier round. */
  made: Partial<Record<Level, MarkedBar[]>>;
}

const trackName = (bass: string, level: Level) => `${bass} (${LEVEL_NAMES[level]})`;
const versionNames = (bass: string) => new Set(LEVELS.map((level) => trackName(bass, level)));
const sameBar = (a: MarkedBar | null | undefined, b: MarkedBar | null | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** The same bar counted in the slots of another grid. */
const regrid = (bar: Bar, from: Grid, to: Grid): Bar =>
  bar.map(([slot, string, fret, length]) => {
    const f = to.perQuarter / from.perQuarter;
    return [Math.round(slot * f), string, fret, Math.max(1, Math.round(length * f))] as BarNote;
  });

export function openTab(lib: AlphaTabLib, bytes: Uint8Array, wanted?: number): Tab {
  let score: Score;
  try {
    score = lib.importer.ScoreLoader.loadScoreFromBytes(bytes, new lib.Settings());
  } catch {
    throw new ToolError("This is not a Guitar Pro file (3 to 8) that can be opened.");
  }
  const bass = wanted ?? findBassPart(score.tracks);
  const part = bass === null ? null : readBass(score, bass);
  if (bass === null || !part) {
    throw new ToolError(`No bass found. Choose a part with --part:\n${listParts(score)}`);
  }
  const made: Tab["made"] = {};
  for (const level of LEVELS) {
    const track = score.tracks.findIndex((t) => t.name === trackName(score.tracks[bass].name, level));
    const version = track < 0 ? null : readBass(score, track);
    if (!version) continue;
    const bars = version.bars.map((bar, i) => regrid(bar, version.grids[i], part.grids[i]));
    made[level] = readMarks(score.tracks[track], bars, part.grids);
  }
  const played = readMarks(score.tracks[bass], part.bars, part.grids);
  return { score, bass, part, played, sections: planSections(part), made };
}

const listParts = (score: Score, bass?: number) =>
  score.tracks.map((t, i) => `  ${i} ${t.name || "(no name)"}${i === bass ? "  <- the bass" : ""}`).join("\n");

// --- read --------------------------------------------------------------------

/** A tool's answer is cut short somewhere past this many characters. */
const PRINT = 24_000;

const span = (from: number, to: number) => (to - from > 1 ? `${from + 1}-${to}` : `${from + 1}`);

/** "4-6, 9, 12-14" for 0-based bars in order. */
function spans(bars: number[]): string {
  const runs: [number, number][] = [];
  for (const bar of bars) {
    const last = runs[runs.length - 1];
    if (last && last[1] === bar) last[1] = bar + 1;
    else runs.push([bar, bar + 1]);
  }
  return runs.map(([from, to]) => span(from, to)).join(", ");
}

/**
 * The notes that sound longest in the other parts, for each bar: a plain bass
 * line doesn't say whether a chord is major or minor. Bars with an even count
 * of beats are heard in halves, because chords often change in the middle.
 */
function harmony({ score, bass }: Tab): string[] {
  const made = versionNames(score.tracks[bass].name);
  const staves = score.tracks
    .filter((t, i) => i !== bass && !made.has(t.name))
    .flatMap((t) => t.staves.filter((s) => !s.isPercussion));
  return score.masterBars.map((master, i) => {
    const count = master.timeSignatureNumerator % 2 ? 1 : 2;
    const length = master.calculateDuration() / count;
    const times = Array.from({ length: count }, () => new Map<number, number>());
    for (const beat of staves.flatMap((s) => s.bars[i]?.voices.flatMap((v) => v.beats) ?? [])) {
      const names = new Set(beat.notes.filter((n) => !n.isDead).map((n) => n.realValue % 12));
      times.forEach((time, h) => {
        const from = Math.max(beat.playbackStart, h * length);
        const to = Math.min(beat.playbackStart + beat.playbackDuration, (h + 1) * length);
        if (to > from) for (const name of names) time.set(name, (time.get(name) ?? 0) + to - from);
      });
    }
    const chords = times.map((time) => {
      const longest = [...time].sort((a, b) => b[1] - a[1]);
      return longest.filter(([, t], n) => n < 4 && t >= longest[0][1] / 4).map(([name]) => noteName(name)).join(" ");
    });
    return [...new Set(chords.filter(Boolean))].join(", then ");
  });
}

/** Bars under their numbers, with the names of sections and the notes of the other parts. */
function barLines(tab: Tab, bars: MarkedBar[], from: number, to: number): string[] {
  const others = harmony(tab);
  return bars.slice(from, to).flatMap((bar, i) => {
    const name = tab.part.sections[from + i];
    const line = `${from + i + 1}: ${JSON.stringify(bar)}${others[from + i] ? `  with ${others[from + i]}` : ""}`;
    return name ? [`[${name}]`, line] : [line];
  });
}

export interface ReadOptions {
  levels?: Level[];
  /** 0-based, `to` not included. Only the bars are printed then, not the rules. */
  bars?: [number, number];
  /** Print this version of the file instead of the original. */
  version?: Level;
}

export function describe(tab: Tab, { levels, bars, version }: ReadOptions = {}): string {
  const { score, bass, part, played, sections, made } = tab;
  const total = part.bars.length;
  if (version && !made[version]) throw new ToolError(`This file has no ${version} version yet.`);
  const shown = version ? made[version]! : played;
  if (bars || version) return barLines(tab, shown, ...(bars ?? [0, total])).join("\n");

  const rated = rateOriginal(part);
  const has = LEVELS.filter((level) => made[level]);
  const worth = levelsFor(part);
  const make = levels ?? LEVELS.filter((level) => made[level] || worth.includes(level));
  const { system } = versionsPrompt({ title: score.title, artist: score.artist, part, from: 1, total, levels: make, rated });
  const slow = Math.round(Math.min(...part.bpm));
  const fast = Math.round(Math.max(...part.bpm));
  const toWrite = sections.filter((s) => s.same === null);
  const silent = part.bars.flatMap((_, i) => (sections.some((s) => i >= s.from && i < s.to) ? [] : [i]));
  const fresh = worth.filter((level) => !made[level]);

  const lines = [
    `"${score.title || "No title"}"${score.artist ? ` by ${score.artist}` : ""}: ${total} bars, ${slow === fast ? fast : `${slow} to ${fast}`} BPM`,
    `Parts:\n${listParts(score, bass)}`,
    ...(has.length ? [`Versions it already has: ${has.join(", ")}. Bars you don't write again stay as they are.`] : []),
    `Difficulty of the original: ${rated}.${levels || !fresh.length ? "" : ` Worth making: ${fresh.join(", ")}.`}`,
    `Passages, one at a time: bars ${toWrite.map((s) => span(s.from, s.to)).join(", ")}.`,
    ...(silent.length ? [`The bass rests in bars ${spans(silent)}: nothing to write there.`] : []),
    "",
    // What comes before it speaks of one passage; here it is the whole song.
    system.slice(system.indexOf("FORMAT")),
    "",
    MARKS_TEXT,
    "",
    `THE ORIGINAL BASS${score.tracks.length > has.length + 1 ? ", and after each bar the notes the other parts hold longest in it" : ""}`,
  ];
  let printed = lines.join("\n").length;
  for (const { from, to, same } of sections) {
    const name = part.sections.slice(from, to).filter(Boolean).join(", ");
    const head = `BARS ${span(from, to)}`;
    const named = name ? `${head} (${name})` : head;
    if (same !== null) {
      lines.push(`${named}: the same as ${span(sections[same].from, sections[same].to)}, copied for you`, "");
      continue;
    }
    const own = [head, ...barLines(tab, played, from, to), ""];
    printed += own.join("\n").length;
    if (printed > PRINT) lines.push(`${named}: print them with --bars ${span(from, to)} when you get there`, "");
    else lines.push(...own);
  }
  return lines.join("\n").trimEnd();
}

// --- what Claude wrote -------------------------------------------------------

/** For each version its bars by 0-based index, or the index of a bar to repeat. */
export type Answers = Map<Level, Map<number, MarkedBar | number>>;

const isLevel = (name: string): name is Level => (LEVELS as readonly string[]).includes(name);

/** Puts the JSON files of a work folder together. Throws with every mistake in them. */
export function readAnswers(files: { name: string; text: string }[], total: number): Answers {
  const answers: Answers = new Map();
  const wrong: string[] = [];
  for (const { name, text } of files) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (err) {
      wrong.push(`${name}: ${(err as Error).message}`);
      continue;
    }
    for (const [level, bars] of Object.entries(json ?? {})) {
      if (!isLevel(level) || typeof bars !== "object" || bars === null || Array.isArray(bars)) {
        wrong.push(`${name}: "${level}" must be one of ${LEVELS.join(", ")}, with its bars by number: {"1": [...]}`);
        continue;
      }
      const own = answers.get(level) ?? new Map<number, MarkedBar | number>();
      answers.set(level, own);
      for (const [key, value] of Object.entries(bars)) {
        const at = `${name}: ${level} bar ${key}`;
        const bar = Number(key) - 1;
        const same = typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= total;
        if (!Number.isInteger(bar) || bar < 0 || bar >= total) wrong.push(`${at}: the song has bars 1 to ${total}`);
        else if (!same && !isMarked(value)) wrong.push(`${at}: must be a list of [slot, string, fret, length] or [slot, string, fret, length, marks], or the number of a bar to repeat`);
        else if (own.has(bar)) wrong.push(`${at}: written twice. Change it in the file it is already in`);
        else own.set(bar, same ? value - 1 : value);
      }
    }
  }
  if (wrong.length) throw new ToolError(wrong.slice(0, 20).join("\n"));
  return answers;
}

export interface Draft {
  level: Level;
  /** Null where a bar is still to be written. */
  bars: (MarkedBar | null)[];
  /** Bars that keep what the file had, although the original repeats a rewritten bar there. */
  left: number[];
}

/**
 * Every version that was written, whole: with repeats, copies and what the file
 * already had. Where a finished version differs although the original repeats
 * itself, someone wanted that, so nothing is copied over it.
 */
export function draftsOf({ part, sections, made }: Tab, answers: Answers): Draft[] {
  const twin = new Map<number, number>();
  for (const { from, to, same } of sections) {
    if (same !== null) for (let i = from; i < to; i++) twin.set(i, sections[same].from + i - from);
  }
  return LEVELS.flatMap((level) => {
    const own = answers.get(level);
    if (!own?.size) return [];
    const written = (i: number, hops = 0): MarkedBar | null => {
      const bar = own.get(i);
      if (typeof bar !== "number") return bar ?? null;
      // A bar that repeats itself, round a circle, is never written.
      return hops > part.bars.length ? null : written(bar, hops + 1);
    };
    const before = made[level];
    const left: number[] = [];
    const draft = part.bars.map((original, i) => {
      const copy = twin.get(i);
      const repeat = copy === undefined ? null : written(copy);
      const apart = repeat && !written(i) && before && !sameBar(before[i], before[copy!]);
      if (apart) left.push(i);
      return written(i) ?? (apart ? null : repeat) ?? before?.[i] ?? (original.length ? null : []);
    });
    const tidy = tidyVersion(draft.map((bar) => plain(bar ?? [])), part);
    return [{ level, bars: draft.map((bar, i) => bar && remark(tidy[i], bar)), left }];
  });
}

/** What a new round changes in the versions of a finished file. */
function changesIn({ made }: Tab, drafts: Draft[]): string[] {
  return drafts.flatMap(({ level, bars, left }) => {
    const before = made[level];
    if (!before) return [];
    const changed = bars.flatMap((bar, i) => (sameBar(bar, before[i]) ? [] : [i]));
    const lines = [`Changes in ${level}: ${changed.length ? `bars ${spans(changed)}` : "none"}. All its other bars stay as they were.`];
    if (left.length) lines.push(`  ${spans(left)} too: the original repeats itself there, but this version didn't. Write them as well if they should change.`);
    return lines;
  });
}

export interface Review {
  text: string;
  /** Rules that are broken. */
  problems: number;
  /** Bars still to be written, in all versions together. */
  missing: number;
}

/** Notes that sound in each bar, a note held over the bar line included, as pitch classes. */
function sounding(part: BassPart, bars: Bar[]): Set<number>[] {
  const starts = barStarts(part.grids);
  const sets = bars.map(() => new Set<number>());
  for (const { bar, end, string, fret } of placeNotes(bars, part.grids)) {
    for (let i = bar; i < bars.length && (i === bar || starts[i] < end - 1e-6); i++) {
      sets[i].add((part.tuning[string - 1] + fret) % 12);
    }
  }
  return sets;
}

/** Bars that keep the rules but start on a note the original doesn't have there. */
function offNotes({ part }: Tab, { level, bars }: Draft): string[] {
  if (level === "solo") return [];
  const chords = sounding(part, part.bars);
  return bars.flatMap((bar, i) => {
    const first = bar?.find((note) => !has(note, "x"));
    if (!first || !chords[i].size || !part.tuning[first[1] - 1]) return [];
    const midi = part.tuning[first[1] - 1] + first[2];
    if (chords[i].has(midi % 12)) return [];
    return [`${level} bar ${i + 1} starts on ${noteName(midi)}, the original has ${[...chords[i]].map(noteName).join(" ")}`];
  });
}

const perBar = (part: BassPart, bars: (MarkedBar | null)[]) => {
  const played = bars.filter((bar, i) => bar && part.bars[i].length);
  const notes = played.reduce((sum, bar) => sum + bar!.length, 0);
  return played.length ? (notes / played.length).toFixed(1) : "0";
};

export function review(tab: Tab, drafts: Draft[]): Review {
  const { part, sections } = tab;
  if (!drafts.length) throw new ToolError("Nothing written yet.");
  const lines = [
    `Notes a bar: original ${perBar(part, part.bars)}, ${drafts.map((d) => `${d.level} ${perBar(part, d.bars)}`).join(", ")}.`,
    ...changesIn(tab, drafts),
  ];

  const broken: [Level, Problem[]][] = drafts.map(({ level, bars }) => {
    const all = bars.map((bar) => bar ?? []);
    return [level, [...checkVersion(level, all.map(plain), part), ...checkMarks(all, part.grids)].sort((a, b) => a.bar - b.bar)];
  });
  const problems = broken.flatMap(([level, list]) => list.map(({ bar, text }) => `- ${level} bar ${bar + 1}: ${text}`));
  if (problems.length) {
    lines.push(`${problems.length} to fix:`, ...problems.slice(0, 40));
    if (problems.length > 40) lines.push(`- and ${problems.length - 40} more`);
  } else lines.push("Everything written keeps the rules.");

  const off = drafts.flatMap((d) => offNotes(tab, d));
  if (off.length) lines.push("Look at these again, they may be wrong notes:", ...off.slice(0, 12).map((x) => `- ${x}`));

  let missing = 0;
  for (const { level, bars } of drafts) {
    const open = bars.flatMap((bar, i) => (bar ? [] : [i]));
    missing += open.length;
    if (open.length) lines.push(`Still to write for ${level}: ${spans(open)}`);
  }
  const next = sections.find((s) => s.same === null && drafts.some((d) => d.bars.slice(s.from, s.to).includes(null)));
  if (!problems.length) lines.push(next ? `Next passage: bars ${span(next.from, next.to)}` : "Every bar is written.");
  return { text: lines.join("\n"), problems: problems.length, missing };
}

// --- write -------------------------------------------------------------------

export interface Written {
  bytes: Uint8Array;
  /** Names of all versions that are in the file now. */
  versions: string[];
  /** 1-based bars where a plain one stands in. */
  replaced: Partial<Record<Level, number[]>>;
}

const countNotes = (track: Score["tracks"][number]) =>
  track.staves.flatMap((s) => s.bars.flatMap((b) => b.voices.flatMap((v) => v.beats))).reduce((n, b) => n + b.notes.length, 0);

/**
 * The file with every version as a part of its own after the original parts.
 * Versions that nothing was written for keep the track they have, with all that
 * was done to it in Guitar Pro since.
 */
export function writeTab(lib: AlphaTabLib, tab: Tab, drafts: Draft[]): Written {
  const { score, part } = tab;
  const { grids } = part;
  const settings = new lib.Settings();
  const easy = ruleEasy(part);
  const levels: Partial<Record<Level, MarkedBar[]>> = {};
  const replaced: Written["replaced"] = {};
  for (const { level, bars } of drafts) {
    const settled = settleVersion(level, bars.map((bar) => bar && plain(bar)), part, easy);
    const stood = new Set(settled.replaced);
    const marked = settled.bars.map((bar, i) => (stood.has(i) ? bar : remark(bar, bars[i]!)));
    // A hammer-on or slide that doesn't work, or lost the note it came from.
    for (const { bar } of checkMarks(marked, grids)) {
      stood.add(bar);
      marked[bar] = plain(marked[bar]);
    }
    levels[level] = marked;
    if (stood.size) replaced[level] = [...stood].sort((a, b) => a - b).map((bar) => bar + 1);
  }

  const source = score.tracks[tab.bass];
  const names = LEVELS.map((level) => trackName(source.name, level));
  const redone = new Set(drafts.map(({ level }) => trackName(source.name, level)));
  score.tracks = score.tracks.filter((t) => t === source || !redone.has(t.name));
  score.tracks.forEach((t, i) => (t.index = i));
  const before = new Map(score.tracks.map((t) => [t, countNotes(t)]));

  const notes = Object.fromEntries(Object.entries(levels).map(([level, bars]) => [level, bars.map(plain)]));
  addVersions(lib, score, { v: 1, madeAt: 0, track: source.index, part: partKey(part), levels: notes, replaced, usd: null }, settings);
  for (const [level, index] of versionTracks.get(score)!) {
    const track = score.tracks[index];
    track.name = trackName(source.name, level);
    track.shortName = LEVEL_NAMES[level];
    writeMarks(track, levels[level]!, grids);
  }
  score.tracks.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
  score.tracks.forEach((t, i) => (t.index = i));
  const bytes = new lib.exporter.Gp7Exporter().export(score, settings);

  // Read it back: a file that lost something must not look finished.
  const again = openTab(lib, bytes, source.index);
  const heard = (bars: MarkedBar[] | undefined) => JSON.stringify(bars?.map((bar) => bar.map(([slot, string, fret, , marks]) => [slot, string, fret, marks])));
  for (const { level } of drafts) {
    if (heard(again.made[level]) !== heard(levels[level])) throw new ToolError(`The ${level} version did not come out right in the file.`);
  }
  const lost = score.tracks.find((t, i) => before.has(t) && before.get(t) !== countNotes(again.score.tracks[i]));
  if (lost) throw new ToolError(`"${lost.name}" did not come out right in the file.`);
  return { bytes, versions: names.filter((name) => score.tracks.some((t) => t.name === name)), replaced };
}

// --- the command line --------------------------------------------------------

export const USAGE = `node bass-versions.mjs read  <tab> [--levels easy,solo] [--bars 17-32] [--version medium] [--part 2]
node bass-versions.mjs check <tab> <work folder> [--part 2]
node bass-versions.mjs write <tab> <work folder> [new file.gp] [--replace] [--part 2]`;

export interface Files {
  read: (path: string) => Uint8Array;
  /** The JSON files of a folder. */
  readJson: (folder: string) => { name: string; text: string }[];
  write: (path: string, bytes: Uint8Array) => void;
}

function options(args: string[]) {
  const words: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith("--")) words.push(args[i]);
    else if (args[i] === "--replace") flags.set("replace", "");
    else flags.set(args[i].slice(2), args[++i] ?? "");
  }
  return { words, flags };
}

/** "song (versions).gp", and after a file of that name "song (versions 2).gp". */
function newName(path: string): string {
  const stem = path.replace(/\.[^./\\]+$/, "");
  const made = stem.match(/^(.*) \(versions(?: (\d+))?\)$/s);
  return made ? `${made[1]} (versions ${Number(made[2] ?? 1) + 1}).gp` : `${stem} (versions).gp`;
}

function levelList(text: string | undefined): Level[] | undefined {
  if (text === undefined) return undefined;
  const names = text.split(",").map((s) => s.trim().toLowerCase());
  if (!names.every(isLevel)) throw new ToolError(`Versions are ${LEVELS.join(", ")}.`);
  return LEVELS.filter((level) => names.includes(level));
}

/** Runs one command. Returns what to print, and whether everything is fine. */
export function run(lib: AlphaTabLib, files: Files, args: string[]): { text: string; ok: boolean } {
  const { words, flags } = options(args);
  const [command, path, folder, out] = words;
  if (!path || !["read", "check", "write"].includes(command) || (command !== "read" && !folder)) {
    return { text: USAGE, ok: false };
  }
  try {
    const part = flags.get("part");
    if (part !== undefined && !/^\d+$/.test(part)) throw new ToolError("--part takes the number of a part.");
    const tab = openTab(lib, files.read(path), part === undefined ? undefined : Number(part));
    if (command === "read") {
      const range = flags.get("bars")?.match(/^(\d+)(?:-(\d+))?$/);
      if (flags.has("bars") && !range) throw new ToolError("--bars takes bars like 17-32.");
      const bars = range ? ([Number(range[1]) - 1, Number(range[2] ?? range[1])] as [number, number]) : undefined;
      const [version] = levelList(flags.get("version")) ?? [];
      return { text: describe(tab, { levels: levelList(flags.get("levels")), bars, version }), ok: true };
    }

    const drafts = draftsOf(tab, readAnswers(files.readJson(folder), tab.part.bars.length));
    const { text, problems, missing } = review(tab, drafts);
    if (command === "check") return { text, ok: !problems };
    if ((problems || missing) && !flags.has("replace")) return { text: `Not written yet.\n${text}`, ok: false };
    const name = out ?? newName(path);
    if (name.replace(/^\.\//, "") === path.replace(/^\.\//, "")) throw new ToolError("That is the tab itself. Give the new file a name of its own.");
    const changes = changesIn(tab, drafts);
    const { bytes, versions, replaced } = writeTab(lib, tab, drafts);
    files.write(name, bytes);
    const stand = Object.entries(replaced).map(([level, bars]) => `${level} ${spans(bars.map((bar) => bar - 1))}`);
    return {
      text: [
        `Wrote ${name}, opened it again and found everything in place.`,
        `Versions in it, after the ${tab.score.tracks.length - versions.length} parts of the original: ${versions.join(", ")}`,
        ...changes,
        ...(stand.length ? [`A plain bar stands in for: ${stand.join("; ")}`] : []),
      ].join("\n"),
      ok: true,
    };
  } catch (err) {
    if (err instanceof ToolError) return { text: err.message, ok: false };
    throw err;
  }
}

/**
 * What Claude is asked for one passage of a bass tab. Pure text.
 *
 * Every number in the rules comes from `features/versions/data/rules.ts`, which
 * also checks the answer, so what is asked and what is checked can't drift
 * apart. How the wording was tried out is in docs/ai-bass-tabs.md.
 */

import { noteName, type BassPart, type Grid, type Level } from "@/features/versions/data/bars";
import {
  FAST_PER_SEC,
  HAND_FRETS_PER_SEC,
  barLimits,
  longestFastGroup,
  type Problem,
} from "@/features/versions/data/rules";
import type { VersionsRequest } from "@/features/versions/data/protocol";

const json = (x: unknown) => JSON.stringify(x);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const range = (from: number, to: number, step = 1) =>
  Array.from({ length: Math.max(0, Math.ceil((to - from) / step)) }, (_, i) => from + i * step);
const NUMBER_WORDS = ["", "ONE", "TWO", "THREE", "FOUR"];

/** "Bar 7", "Bars 7, 12 and 20 to 24" */
function barList(bars: number[]): string {
  const runs: number[][] = [];
  for (const bar of bars) {
    if (runs.at(-1)?.at(-1) === bar - 1) runs.at(-1)!.push(bar);
    else runs.push([bar]);
  }
  const names = runs.flatMap((run) => (run.length > 2 ? [`${run[0]} to ${run.at(-1)}`] : run.map(String)));
  if (bars.length === 1) return `Bar ${bars[0]}`;
  return `Bars ${[names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ")}`;
}

function describeGrid(grid: Grid): string {
  const kind = {
    4: "sixteenth notes",
    3: "eighth-note triplets",
    6: "sixteenth-note triplets",
    12: "12 to a quarter note: a sixteenth is 3 slots, a triplet eighth is 4",
  }[grid.perQuarter];
  const beats = range(0, grid.slots, grid.beat);
  const where =
    beats.length > 1
      ? ` Beats ${beats.map((_, i) => i + 1).join(", ")} are slots ${beats.join(", ")}.`
      : "";
  return `${plural(grid.slots, "slot")} (${kind}), 0 to ${grid.slots - 1}.${where}`;
}

/** Where a medium note may start, in words. */
function eighthSlots(grid: Grid): string {
  switch (grid.perQuarter) {
    case 4:
      return "starting only on even slots (eighth notes)";
    case 3:
      return "starting on any slot";
    case 6:
      return "starting only on eighth notes (slots 0 and 3 of a quarter note) or triplets (0, 2, 4)";
    default:
      return "starting only on eighth notes (slots 0 and 6 of a quarter note) or triplets (0, 4, 8)";
  }
}

/** The bars grouped by what is allowed in them, the usual kind first. */
function barKinds(part: BassPart, from: number): { grid: Grid; bpm: number; bars: number[] }[] {
  const kinds = new Map<string, { grid: Grid; bpm: number; bars: number[] }>();
  part.grids.forEach((grid, i) => {
    if (!grid.slots) return;
    const most = (["easy", "medium", "hard"] as const).map((l) => barLimits(l, grid, part.bpm[i]).notes);
    const key = json([grid.slots, grid.beat, grid.perQuarter, most]);
    const kind = kinds.get(key) ?? { grid, bpm: part.bpm[i], bars: [] };
    kind.bars.push(from + i);
    kinds.set(key, kind);
  });
  return [...kinds.values()].sort((a, b) => b.bars.length - a.bars.length);
}

function levelText(level: Level, req: VersionsRequest, grid: Grid, bpm: number): string {
  const { notes, maxFret, step } = barLimits(level, grid, bpm);
  const atMost = `t most ${plural(notes, "note")} a bar`;
  if (level === "easy") {
    const slots = range(0, grid.slots, step).join(", ");
    const where = step === grid.beat ? `only on beats (slots ${slots})` : `only on slots ${slots}`;
    return `- easy: for someone in their first weeks. A${atMost}, starting ${where}, frets 0 to ${maxFret}. Mostly the root of each chord. Few string changes. Keep any stop or gap that makes the song recognisable.`;
  }
  if (level === "medium") {
    const aim =
      req.rated === "easy"
        ? "Harder than the original, which is already easy: keep its shape and its chord changes, and fill it out with repeated notes, fifths, octaves and steps into the next chord."
        : "Easier than the original, but with its rhythm and its best-known moves. Take out what is awkward.";
    return `- medium: a${atMost}, ${eighthSlots(grid)}, frets 0 to ${maxFret}. ${aim}`;
  }
  if (level === "hard") {
    const frets = Math.max(maxFret, ...req.part.bars.flat().map(([, , fret]) => fret));
    const busier = req.part.bars.some((bar) => bar.length > notes);
    return `- hard: harder than the original but still a bass line that carries the song. Keep the original's groove and most of its notes, then add fills, approach notes, octaves, fifths and faster notes, mainly at the ends of phrases. A${atMost}${busier ? " (as many as the original where it has more)" : ""}, frets 0 to ${frets}.`;
  }
  return `- solo: a bass solo over the same bars. A melody with phrases and rests, an idea that comes back and grows, chord notes on the strong beats, some fast moments. A${atMost}, frets 0 to ${maxFret}.`;
}

export function versionsPrompt(req: VersionsRequest): { system: string; user: string } {
  const { part, from, total, levels } = req;
  const count = part.bars.length;
  const to = from + count - 1;
  const [usual, ...others] = barKinds(part, from);
  const { grid } = usual;
  const fastest = Math.max(...part.bpm);

  const slotsPerSec = (fastest / 60) * grid.perQuarter;
  const further = (slots: number) => Math.floor((HAND_FRETS_PER_SEC * slots) / slotsPerSec);
  const spans = grid.perQuarter === 3 ? [1, 2, 3] : [1, 2, 4];
  const shortest = grid.perQuarter === 4 ? "sixteenths" : "notes one slot apart";
  const fast =
    slotsPerSec <= FAST_PER_SEC
      ? `${shortest[0].toUpperCase()}${shortest.slice(1)} are playable in runs.`
      : `At this tempo ${shortest} are very fast (${Math.round(slotsPerSec)} a second): only in groups of up to ${longestFastGroup(part)}, counted across the bar line, on one string, with little or no hand movement.`;

  const strings = part.tuning.map((midi, i) => {
    const note = i === 0 ? " (lowest)" : i === part.tuning.length - 1 ? " (highest)" : "";
    return `${i === 0 ? "String 1" : i + 1} = ${noteName(midi)}${note}`;
  });

  const different = others.map(({ grid: g, bpm, bars }) => {
    const most = (level: Level) => barLimits(level, g, bpm).notes;
    const shape = json(g) === json(grid) ? "" : ` ${describeGrid(g)}`;
    return `${barList(bars)} ${bars.length > 1 ? "are" : "is"} different.${shape} At most: easy ${most("easy")}, medium ${most("medium")}, hard and solo ${most("hard")} notes.`;
  });

  const system = `You arrange bass tabs for a practice app. You get the bass part of one passage of a song and write other versions of the same passage, so a player can start easy and work up.

FORMAT
A bar is ${describeGrid(grid)}
${different.length ? `${different.join("\n")}\n` : ""}A note is [slot, string, fret, length]. ${strings.join(", ")}. Length is in slots. A note may be held over the bar line: its length then runs past the end of the bar, and the next bar starts with whatever is left of it.
One note at a time. Notes are in order and never overlap, across the bar line too. Empty space is a rest.

RULES FOR EVERY VERSION
- The same bars as the original, each under its own number.
- The fretting hand covers 4 frets. Going further takes time, counted from the start of one note to the start of the next: up to ${plural(further(spans[0]), "fret")} further in ${spans[0]} slot, ${further(spans[1])} in ${spans[1]} slots, ${further(spans[2])} in ${spans[2]} slots. An open string in between gives the hand time to move.
- ${fast}
- It must fit the same song: the harmony changes where it changes in the original (a change pushed an eighth early may be pushed too, or moved to the beat), and notes on strong beats belong to the chord.

THE ${levels.length > 1 ? `${NUMBER_WORDS[levels.length]} VERSIONS` : "VERSION"}
${levels.map((level) => levelText(level, req, grid, usual.bpm)).join("\n")}`;

  const slowest = Math.min(...part.bpm);
  const tempo = Math.round(slowest) === Math.round(fastest) ? `${Math.round(fastest)} BPM` : `${Math.round(slowest)} to ${Math.round(fastest)} BPM`;
  const name = req.title ? `"${req.title}"${req.artist ? ` by ${req.artist}` : ""}. ` : "";
  const place = [
    from === 1 && to < total ? "It opens the song." : "",
    to === total && from > 1 ? "It ends the song: bring it to a close." : "",
  ].join("");
  const names = part.sections.flatMap((text, i) => (text ? [`${text} starts at bar ${from + i}.`] : []));

  const user = `THE SONG
${name}${tempo}. ${plural(total, "bar")} in all; this passage is ${count > 1 ? `bars ${from} to ${to} (${count} bars)` : `bar ${from}`}. ${[place, ...names].filter(Boolean).join(" ")}

ORIGINAL
${part.bars.map((bar, i) => `${from + i}: ${json(bar)}`).join("\n")}

ANSWER
JSON: for each version (${levels.join(", ")}) a list with one entry for every bar from ${from} to ${to}, in order: {"bar": number, "notes": [[slot, string, fret, length], ...]}. A silent bar has an empty list of notes.`;

  return { system, user: user.replace(/[ \t]+\n/g, "\n") };
}

/** Asks again for the bars that broke a rule, naming each and why. */
export function repairPrompt(wrong: Partial<Record<Level, Problem[]>>, from: number): string {
  const lines = Object.entries(wrong).flatMap(([level, problems]) => {
    const byBar = new Map<number, string[]>();
    for (const { bar, text } of problems) byBar.set(bar, [...(byBar.get(bar) ?? []), text]);
    return [level, ...[...byBar].map(([bar, texts]) => `- bar ${from + bar}: ${texts.slice(0, 3).join("; ")}`), ""];
  });
  return `These bars break the rules:

${lines.join("\n")}
Write only these bars again, so that they keep every rule and fit the bars around them. The same JSON, with an empty list for a version that has none here.`;
}

/** The shape of every answer. The number of bars can't be asked for here, so it is checked. */
export function versionsSchema(levels: Level[]) {
  const bars = {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      required: ["bar", "notes"],
      properties: {
        bar: { type: "integer" },
        notes: { type: "array", items: { type: "array", items: { type: "integer" } } },
      },
    },
  };
  return {
    type: "object",
    additionalProperties: false,
    required: [...levels],
    properties: Object.fromEntries(levels.map((level) => [level, bars])),
  };
}

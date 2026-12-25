/**
 * Cuts to start from, by fixed rules: same song and same target, same suggestions. Pure.
 *
 * A good cut is close to the length asked for, plays at least one verse through to its chorus
 * without a break, starts where a song can start, ends on a chorus or the song's own ending,
 * and has few joins, none of them rough. Sections stay in the song's order.
 *
 * Which part is the chorus comes from section names. Without one, the loudest part that comes
 * back stands in for it, and the suggestion says so.
 */

import { newEntry, type CutEnding, type SongSection } from "./cutTypes";
import { scoreJoin, type JoinScore, type SongFacts } from "./joinScore";
import { sectionFamily, sectionKind, type SectionKind } from "./sectionKinds";
import { barsDuration, type SongGrid } from "./songGrid";

export type CutTarget = { type: "length"; seconds: number } | { type: "chorus" };

export interface Suggestion {
  name: string;
  sectionIds: string[];
  ending: CutEnding;
  seconds: number;
  /** One line on why this one. */
  why: string;
  /** The first rough join's reason, if there is one. */
  rough: string | null;
}

export interface Suggestions {
  list: Suggestion[];
  /** Why there are none, or what they had to assume. */
  note: string | null;
}

interface Part {
  section: SongSection;
  kind: SectionKind;
  seconds: number;
}

/** More sections than this and trying every combination takes too long. */
const MAX_PARTS = 40;
const COUNT = 3;
/** Further off the length than this isn't what was asked for. */
const MAX_OFF = 0.3;

export function suggestCuts(
  sections: readonly SongSection[],
  grid: SongGrid,
  facts: SongFacts,
  target: CutTarget,
): Suggestions {
  const { parts, assumed } = usable(sections, grid, facts);
  if (!parts.length) return { list: [], note: "Mark the song’s sections first." };
  const joins: JoinScore[] = [];
  const joinOf = (a: number, b: number) =>
    (joins[a * parts.length + b] ??= scoreJoin(parts[a].section, parts[b].section, grid, facts));
  const chorus = parts.some((p) => p.kind === "chorus");
  if (target.type === "chorus" && !chorus) {
    return { list: [], note: "No section is called a chorus, and none stands out as one. Rename it to “Chorus” first." };
  }

  const cuts =
    target.type === "chorus" ? chorusCuts(parts) : lengthCuts(parts, target.seconds);
  const lastChorus = parts.findLastIndex((p) => p.kind === "chorus");
  const hasRun = fullRun(parts.map((_, i) => i), parts);
  const ranked = cuts
    .map((picks) => ({ picks, score: score(picks, parts, joinOf, target, { lastChorus, hasRun }) }))
    .filter((c) => c.score > -Infinity)
    .sort((a, b) => b.score - a.score);

  const kept: number[][] = [];
  for (const { picks } of ranked) {
    if (kept.length === COUNT) break;
    if (kept.every((k) => differs(k, picks, parts, target))) kept.push(picks);
  }
  const list = kept.map((picks) => describe(picks, parts, joinOf, target, grid.bars.length));
  const note = !list.length
    ? "No run of sections comes close to that length. Try another, or split the long sections."
    : assumed
      ? `Going by loudness, “${assumed}” is taken to be the chorus, since no section is called that.`
      : chorus
        ? null
        : "No section is called a chorus, so these only go by length and joins.";
  return { list, note };
}

/** The sections in the song's order, without overlaps and without what isn't in the recording. */
function usable(sections: readonly SongSection[], grid: SongGrid, facts: SongFacts) {
  let end = 0;
  const parts: Part[] = [];
  for (const section of [...sections].sort((a, b) => a.startBar - b.startBar || b.endBar - a.endBar)) {
    const seconds = barsDuration(grid, section.startBar, section.endBar);
    const recorded = grid.bars.slice(section.startBar, section.endBar).some((b) => b.recorded);
    if (section.startBar < end || !recorded || seconds < 0.5) continue;
    parts.push({ section, kind: sectionKind(section.name), seconds });
    end = section.endBar;
  }
  parts.splice(MAX_PARTS);
  if (parts.some((p) => p.kind === "chorus")) return { parts, assumed: null };

  // The loudest part that comes back, if it stands out.
  const families = new Map<string, Part[]>();
  for (const p of parts) {
    if (p.kind !== "other") continue;
    const f = sectionFamily(p.section.name);
    families.set(f, [...(families.get(f) ?? []), p]);
  }
  const level = (list: Part[]) => {
    const bars = list.flatMap((p) => facts.loudness.slice(p.section.startBar, p.section.endBar));
    const known = bars.filter((v): v is number => v !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) / known.length : -Infinity;
  };
  const back = [...families.values()].filter((l) => l.length > 1).sort((a, b) => level(b) - level(a));
  const top = back[0];
  if (!top || level(top) < level(parts) + 0.5) return { parts, assumed: null };
  for (const p of top) p.kind = "chorus";
  return { parts, assumed: top[0].section.name };
}

type JoinOf = (a: number, b: number) => JoinScore;

/** Up to three runs of sections, in order. The third is only ever how it ends. */
function lengthCuts(parts: readonly Part[], seconds: number): number[][] {
  const n = parts.length;
  const upTo = [0];
  for (const p of parts) upTo.push(upTo[upTo.length - 1] + p.seconds);
  const length = (a: number, b: number) => upTo[b + 1] - upTo[a];
  const max = seconds * (1 + MAX_OFF);
  const min = seconds * (1 - MAX_OFF);
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const ends = range(0, n - 1).filter(
    (i) => i === n - 1 || parts[i].kind === "outro" || (parts[i].kind === "chorus" && !parts.slice(i + 1).some((p) => p.kind === "chorus")),
  );
  const out: number[][] = [];
  const add = (picks: number[], total: number) => {
    if (total >= min && total <= max) out.push(picks);
  };
  for (let a = 0; a < n; a++) {
    for (let b = a; b < n && length(a, b) <= max; b++) {
      const one = length(a, b);
      add(range(a, b), one);
      for (let c = b + 2; c < n; c++) {
        for (let d = c; d < n && one + length(c, d) <= max; d++) {
          const two = one + length(c, d);
          add([...range(a, b), ...range(c, d)], two);
          for (const e of ends) {
            if (e < d + 2) continue;
            // The last chorus with what follows it, or the ending alone.
            const three = two + length(e, e);
            add([...range(a, b), ...range(c, d), e], three);
            if (e < n - 1) add([...range(a, b), ...range(c, d), ...range(e, n - 1)], two + length(e, n - 1));
          }
        }
      }
    }
  }
  return out;
}

/** The chorus on its own, with its lead-in, twice, and into the ending. */
function chorusCuts(parts: readonly Part[]): number[][] {
  const chorus = parts.flatMap((p, i) => (p.kind === "chorus" ? [i] : []));
  const last = chorus[chorus.length - 1];
  const out = chorus.map((i) => [i]);
  for (const i of chorus) if (parts[i - 1]?.kind === "prechorus") out.push([i - 1, i]);
  if (chorus.length > 1) out.push([chorus[0], last]);
  if (parts[last + 1]?.kind === "outro") out.push([last, last + 1]);
  return out;
}

function score(
  picks: number[],
  parts: readonly Part[],
  joinOf: JoinOf,
  target: CutTarget,
  song: { lastChorus: number; hasRun: boolean },
): number {
  const kinds = picks.map((i) => parts[i].kind);
  const seconds = picks.reduce((s, i) => s + parts[i].seconds, 0);
  const last = picks[picks.length - 1];
  let points = 0;
  picks.forEach((i, k) => {
    if (k && i !== picks[k - 1] + 1) points -= 1 + 1.2 * joinOf(picks[k - 1], i).cost;
  });
  if (target.type === "chorus") {
    // The first is how the song introduces it; the last is usually the biggest.
    return points + (picks.length === 1 ? 3 : 2) - picks[0] * 0.05 - Math.max(0, seconds - 60) / 20;
  }

  points -= (Math.abs(seconds - target.seconds) / target.seconds) * 14;
  if (fullRun(picks, parts)) points += 3;
  else if (song.hasRun) points -= 2;

  // The end.
  if (kinds[kinds.length - 1] === "outro" || last === parts.length - 1) {
    points += kinds[kinds.length - 2] === "chorus" ? 3 : 1.5;
  } else if (kinds[kinds.length - 1] === "chorus") {
    points += 2 + (last === song.lastChorus ? 0.5 : 0);
  } else points -= 3;

  // The start.
  if (picks[0] === 0 || kinds[0] === "intro") points += 1;
  else if (kinds[0] === "chorus") points += 0.3;
  else if (kinds[0] !== "verse") points -= 1.5;

  // A build-up that leads nowhere.
  picks.forEach((i, k) => {
    if (kinds[k] === "prechorus" && kinds[k + 1] !== "chorus" && k + 1 < picks.length) points -= 2;
  });
  return points;
}

/** A verse played through to its chorus, with nothing cut between them. */
function fullRun(picks: number[], parts: readonly Part[]): boolean {
  return picks.some((i, k) => {
    if (parts[i].kind !== "verse") return false;
    for (let m = k + 1; m < picks.length && picks[m] === picks[m - 1] + 1; m++) {
      if (parts[picks[m]].kind === "chorus") return true;
      if (parts[picks[m]].kind !== "prechorus" && parts[picks[m]].kind !== "verse") return false;
    }
    return false;
  });
}

/** Enough of one that isn't in the other to be worth showing both. */
function differs(a: number[], b: number[], parts: readonly Part[], target: CutTarget): boolean {
  const only = (x: number[], y: number[]) =>
    x.filter((i) => !y.includes(i)).reduce((s, i) => s + parts[i].seconds, 0);
  const total = (x: number[]) => x.reduce((s, i) => s + parts[i].seconds, 0);
  // Two takes of the same outline ("verse 1" for "verse 2") read as the same cut.
  const outline = (x: number[]) => x.map((i) => parts[i].kind).join();
  if (target.type === "chorus") return outline(a) !== outline(b);
  const share = Math.max(only(a, b), only(b, a)) / Math.max(total(a), total(b));
  return share > (outline(a) === outline(b) ? 0.6 : 0.12);
}

function describe(
  picks: number[],
  parts: readonly Part[],
  joinOf: JoinOf,
  target: CutTarget,
  bars: number,
): Suggestion {
  const chosen = picks.map((i) => parts[i]);
  const last = chosen[chosen.length - 1];
  const seconds = chosen.reduce((s, p) => s + p.seconds, 0);
  const cutsAt = picks.flatMap((i, k) => (k && i !== picks[k - 1] + 1 ? [joinOf(picks[k - 1], i)] : []));
  const atEnd = last.section.endBar >= bars;

  const says: string[] = [];
  if (target.type === "chorus") {
    says.push(
      picks.length === 1
        ? `${last.section.name}, on its own`
        : chosen[0].kind === "prechorus"
          ? "the chorus with the build-up into it"
          : last.kind === "outro"
            ? "the last chorus, into the song’s ending"
            : "the first chorus and the last, back to back",
    );
  } else {
    if (chosen[0].kind === "intro") says.push("starts with the intro");
    else if (chosen[0].kind === "chorus") says.push("opens on the chorus");
    if (fullRun(picks, parts)) says.push("plays a verse through to its chorus");
    if (atEnd || last.kind === "outro") says.push("ends the way the song does");
    else if (last.kind === "chorus") says.push("ends on a chorus");
    says.push(cutsAt.length === 0 ? "no joins" : cutsAt.length === 1 ? "one join" : `${cutsAt.length} joins`);
  }
  const why = says.join(", ");
  return {
    name: target.type === "chorus" ? "Chorus" : `${Math.round(seconds)} s cut`,
    sectionIds: chosen.map((p) => p.section.id),
    ending: { type: atEnd ? "song" : "ring", fadeSec: 4 },
    seconds,
    why: `${why[0].toUpperCase()}${why.slice(1)}.`,
    rough: cutsAt.find((j) => j.problem)?.problem ?? null,
  };
}

export const suggestionEntries = (s: Suggestion) => s.sectionIds.map((id) => newEntry(id));

/**
 * Brings two copies of a song's cuts together: this browser's and the account's, or two tabs'.
 * Each section and each cut is weighed on its own against `base`, the last copy both sides
 * had, so work done in one place never deletes work done in another. Pure.
 */

import { parseCut, parseSection, type SongCut, type SongSection } from "./cutTypes";
import { sortSections, type CutsDoc } from "./cutsDoc";

/** The same text for the same content, whatever order its keys are in. */
export const sectionText = (s: SongSection) => JSON.stringify(parseSection(s));
export const cutText = (c: SongCut) => JSON.stringify(parseCut(c));

/**
 * - Changed or deleted on one side only: that side.
 * - Changed on both: mine.
 * - Deleted on one and changed on the other: the changed one stays.
 */
function mergeList<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  text: (x: T) => string,
): T[] {
  const was = new Map(base.map((x) => [x.id, text(x)]));
  const inMine = new Map(mine.map((x) => [x.id, x]));
  const inTheirs = new Map(theirs.map((x) => [x.id, x]));
  const pick = (id: string): T | undefined => {
    const m = inMine.get(id);
    const t = inTheirs.get(id);
    const before = was.get(id);
    if (m && t) return text(m) === before ? t : m;
    const only = m ?? t;
    return only && text(only) !== before ? only : undefined;
  };
  const ids = (list: readonly T[]) => list.map((x) => x.id);
  const moved = ids(mine).join() !== ids(base).join();
  const [first, second] = moved ? [mine, theirs] : [theirs, mine];
  return [...new Set([...ids(first), ...ids(second)])].flatMap((id) => pick(id) ?? []);
}

export function mergeDocs(base: CutsDoc, mine: CutsDoc, theirs: CutsDoc): CutsDoc {
  // The tab's marks, filled in on two devices, are the same sections under other ids.
  const known = new Set([...base.sections, ...theirs.sections].map((s) => s.id));
  const place = (s: SongSection) => JSON.stringify([s.name, s.startBar, s.endBar]);
  const there = new Map(theirs.sections.map((s) => [place(s), s.id]));
  const twin = new Map<string, string>();
  for (const s of mine.sections) {
    const id = there.get(place(s));
    if (id !== undefined && !known.has(s.id) && !mine.sections.some((x) => x.id === id)) twin.set(s.id, id);
  }
  const own: CutsDoc = twin.size
    ? {
        ...mine,
        sections: mine.sections.filter((s) => !twin.has(s.id)),
        cuts: mine.cuts.map((c) => ({
          ...c,
          entries: c.entries.map((e) => ({ ...e, sectionId: twin.get(e.sectionId) ?? e.sectionId })),
        })),
      }
    : mine;
  return {
    sections: sortSections(mergeList(base.sections, own.sections, theirs.sections, sectionText)),
    cuts: mergeList(base.cuts, own.cuts, theirs.cuts, cutText),
    updatedAt: Math.max(mine.updatedAt, theirs.updatedAt),
  };
}

export const sameDoc = (a: CutsDoc, b: CutsDoc): boolean =>
  a.sections.map(sectionText).join() === b.sections.map(sectionText).join() &&
  a.cuts.map(cutText).join() === b.cuts.map(cutText).join();

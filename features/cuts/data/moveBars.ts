/**
 * Sections count bars in the order they are played, so another tab of the song, or the same
 * one with its repeats restored, puts them on other bars. This finds each one again. Pure.
 */

import { sortSections, type CutsDoc } from "./cutsDoc";

/** A played bar: which written bar it is, and which time through it. */
type Played = { barIndex: number; occurence: number };

/**
 * The same written bar, the same time through it, or its last time when it now comes round
 * less often. Only certain when the two tabs have the same written bars: otherwise every
 * section becomes a draft, for the user to check, as does any whose length changed.
 */
export function moveSectionsToTab(doc: CutsDoc, before: readonly Played[], after: readonly Played[]): CutsDoc {
  if (!doc.sections.length || !after.length) return doc;
  const written = (bars: readonly Played[]) => Math.max(-1, ...bars.map((b) => b.barIndex)) + 1;
  const sameBars = written(before) === written(after);
  const find = (index: number): number => {
    const old = before[Math.min(index, before.length - 1)];
    const times = old ? after.flatMap((b, i) => (b.barIndex === old.barIndex ? [i] : [])) : [];
    return times[Math.min(old?.occurence ?? 0, times.length - 1)] ?? Math.min(index, after.length - 1);
  };
  let changed = false;
  const sections = doc.sections.map((s) => {
    const startBar = find(s.startBar);
    const endBar = Math.max(startBar, find(s.endBar - 1)) + 1;
    const sure = sameBars && endBar - startBar === s.endBar - s.startBar;
    if (sure && startBar === s.startBar) return s;
    changed = true;
    return { ...s, startBar, endBar, ...(sure ? null : { draft: true }) };
  });
  return changed ? { ...doc, sections: sortSections(sections) } : doc;
}

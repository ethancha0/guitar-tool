/**
 * Everything kept about one song's cuts, and the edits that can be made to it. Pure: each
 * edit returns a new document. `cutsStore.ts` keeps it.
 */

import {
  cleanName,
  newEntry,
  newId,
  parseCut,
  parseSection,
  type CutEntry,
  type JoinSettings,
  type SongCut,
  type SongSection,
} from "./cutTypes";

export interface CutsDoc {
  sections: SongSection[];
  cuts: SongCut[];
  /** ms. 0 = never touched. */
  updatedAt: number;
}

export const EMPTY_DOC: CutsDoc = { sections: [], cuts: [], updatedAt: 0 };

export function parseDoc(x: unknown): CutsDoc | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    sections: sortSections(list(o.sections).flatMap((s) => parseSection(s) ?? [])),
    cuts: list(o.cuts).flatMap((c) => parseCut(c) ?? []),
    updatedAt: typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : 0,
  };
}

export const sortSections = (s: SongSection[]) =>
  [...s].sort((a, b) => a.startBar - b.startBar || a.endBar - b.endBar);

// --- sections --------------------------------------------------------------

/**
 * Sections from the tab's own markers. The markers are on written bars, so one inside a
 * repeat comes round again: each pass is its own section ("Verse", "Verse 2").
 */
export function sectionsFromMarkers(
  songId: string,
  markers: ReadonlyArray<{ fromBar: number; name: string }>,
  playedBars: ReadonlyArray<{ barIndex: number }>,
): SongSection[] {
  const nameAt = new Map(markers.map((m) => [m.fromBar - 1, m.name]));
  const starts = playedBars.flatMap((b, i) => {
    const name = nameAt.get(b.barIndex);
    return name === undefined ? [] : [{ at: i, name }];
  });
  const seen = new Map<string, number>();
  return starts.map(({ at, name }, i): SongSection => {
    const base = cleanName(name, "Section");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return {
      id: newId(),
      songId,
      name: n > 1 ? `${base} (${n})` : base,
      startBar: at,
      endBar: starts[i + 1]?.at ?? playedBars.length,
      source: "tab",
    };
  });
}

export function addSection(
  doc: CutsDoc,
  section: Omit<SongSection, "id"> & { id?: string },
): CutsDoc {
  return { ...doc, sections: sortSections([...doc.sections, { ...section, id: section.id ?? newId() }]) };
}

/** Any edit by hand makes a section the user's own: it stops being a draft. */
export function editSection(
  doc: CutsDoc,
  id: string,
  change: Partial<Pick<SongSection, "name" | "startBar" | "endBar">>,
  barCount: number,
): CutsDoc {
  return {
    ...doc,
    sections: sortSections(
      doc.sections.map((s) => {
        if (s.id !== id) return s;
        const whole = (bar: number) => Math.max(0, Math.min(barCount, Math.round(bar)));
        let startBar = whole(change.startBar ?? s.startBar);
        let endBar = whole(change.endBar ?? s.endBar);
        // At least one bar, and the end that wasn't dragged stays where it is.
        if (endBar <= startBar && change.startBar === undefined) endBar = startBar + 1;
        else if (endBar <= startBar) startBar = Math.max(0, endBar - 1);
        endBar = Math.max(startBar + 1, endBar);
        const { draft: _draft, ...rest } = s;
        return {
          ...rest,
          name: change.name === undefined ? s.name : cleanName(change.name, s.name),
          startBar,
          endBar,
          source: "manual" as const,
        };
      }),
    ),
  };
}

/** Takes the section out of every cut that used it, too. */
export function removeSection(doc: CutsDoc, id: string): CutsDoc {
  return {
    ...doc,
    sections: doc.sections.filter((s) => s.id !== id),
    cuts: doc.cuts.map((c) => ({ ...c, entries: c.entries.filter((e) => e.sectionId !== id) })),
  };
}

/** Splits a section in two at a bar line inside it. Cuts that used it get both halves. */
export function splitSection(doc: CutsDoc, id: string, atBar: number): CutsDoc {
  const s = doc.sections.find((x) => x.id === id);
  if (!s || atBar <= s.startBar || atBar >= s.endBar) return doc;
  const { draft: _draft, ...own } = s;
  const second: SongSection = {
    ...own,
    id: newId(),
    name: cleanName(`${s.name} b`, "Section"),
    startBar: atBar,
    source: "manual",
  };
  return {
    ...doc,
    sections: sortSections([
      ...doc.sections.map((x) => (x.id === id ? { ...own, endBar: atBar, source: "manual" as const } : x)),
      second,
    ]),
    cuts: doc.cuts.map((c) => ({
      ...c,
      entries: c.entries.flatMap((e) => (e.sectionId === id ? [e, newEntry(second.id)] : [e])),
    })),
  };
}

export function confirmSections(doc: CutsDoc, ids?: ReadonlySet<string>): CutsDoc {
  return {
    ...doc,
    sections: doc.sections.map((s) => {
      if (!s.draft || (ids && !ids.has(s.id))) return s;
      const { draft: _draft, ...rest } = s;
      return rest;
    }),
  };
}

/** Played bars no section covers, as `[start, end)` runs. */
export function uncoveredBars(sections: readonly SongSection[], barCount: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let at = 0;
  for (const s of sortSections([...sections])) {
    if (s.startBar > at) out.push([at, Math.min(s.startBar, barCount)]);
    at = Math.max(at, s.endBar);
  }
  if (at < barCount) out.push([at, barCount]);
  return out;
}

// --- cuts ------------------------------------------------------------------

export function putCut(doc: CutsDoc, cut: SongCut): CutsDoc {
  const at = doc.cuts.findIndex((c) => c.id === cut.id);
  return {
    ...doc,
    cuts: at < 0 ? [...doc.cuts, cut] : doc.cuts.map((c, i) => (i === at ? cut : c)),
  };
}

export function removeCut(doc: CutsDoc, id: string): CutsDoc {
  return { ...doc, cuts: doc.cuts.filter((c) => c.id !== id) };
}

export function insertEntry(cut: SongCut, sectionId: string, at = cut.entries.length): SongCut {
  const entries = [...cut.entries];
  entries.splice(Math.max(0, Math.min(entries.length, at)), 0, newEntry(sectionId));
  return { ...cut, entries };
}

/** `to` is the gap it is dropped in, counted before it is picked up. */
export function moveEntry(cut: SongCut, from: number, to: number): SongCut {
  const entry = cut.entries[from];
  if (!entry || to === from || to === from + 1) return cut;
  const entries = cut.entries.filter((_, i) => i !== from);
  entries.splice(Math.max(0, Math.min(entries.length, to > from ? to - 1 : to)), 0, entry);
  return { ...cut, entries };
}

export function removeEntry(cut: SongCut, id: string): SongCut {
  return { ...cut, entries: cut.entries.filter((e) => e.id !== id) };
}

export function setJoin(cut: SongCut, id: string, join: Partial<JoinSettings>): SongCut {
  return {
    ...cut,
    entries: cut.entries.map((e): CutEntry => (e.id === id ? { ...e, join: { ...e.join, ...join } } : e)),
  };
}

/** The same cuts for a song that got a new id. */
export function docForSong(doc: CutsDoc, songId: string): CutsDoc {
  return {
    ...doc,
    sections: doc.sections.map((s) => ({ ...s, songId })),
    cuts: doc.cuts.map((c) => ({ ...c, songId })),
  };
}

/**
 * What part of a song a section is, from its name. Used to colour the blocks and to suggest
 * cuts. Names come from tabs, so they vary: "Pre-Chorus 2", "B Melo", "サビ".
 */

export type SectionKind =
  | "intro"
  | "verse"
  | "prechorus"
  | "chorus"
  | "bridge"
  | "solo"
  | "interlude"
  | "outro"
  | "other";

/** First match wins, so the longer names come before the ones inside them. */
const PATTERNS: Array<[SectionKind, RegExp]> = [
  ["prechorus", /pre[\s-]*(chorus|refrain)|build[\s-]*up|b[\s-]*melo|bメロ/i],
  ["interlude", /post[\s-]*(chorus|refrain)|interlude|inst(rumental)?\b|break(down)?\b|間奏/i],
  ["chorus", /chorus|refrain|hook|sabi|サビ/i],
  ["verse", /verse|strophe|a[\s-]*melo|aメロ/i],
  ["bridge", /bridge|middle\s*(8|eight)|c[\s-]*melo|cメロ|大サビ/i],
  ["solo", /solo|ソロ/i],
  ["intro", /intro|opening|イントロ/i],
  ["outro", /outro|ending|coda|アウトロ/i],
];

export function sectionKind(name: string): SectionKind {
  return PATTERNS.find(([, p]) => p.test(name))?.[0] ?? "other";
}

/** The name without its number: "Verse 2", "Verse (3)" and "Verse 1b" are all "verse". */
export function sectionFamily(name: string): string {
  const kind = sectionKind(name);
  if (kind !== "other") return kind;
  return name.toLowerCase().replace(/\(\d+\)|\s+\d+[a-z]?\s*$|\s+[ivx]+\s*$/g, "").trim() || name.toLowerCase();
}

/** Clear of the accent (a red-orange, about 30), which only means "playing now". */
const HUES: Record<Exclude<SectionKind, "other">, number> = {
  intro: 220,
  verse: 250,
  prechorus: 190,
  chorus: 90,
  bridge: 310,
  solo: 340,
  interlude: 160,
  outro: 280,
};
const OTHER_HUES = [130, 205, 265, 325, 110, 175, 295, 235];

/** Hue of each section, the same for sections of one family. */
export function sectionHues(names: readonly string[]): number[] {
  const others = new Map<string, number>();
  return names.map((name) => {
    const kind = sectionKind(name);
    if (kind !== "other") return HUES[kind];
    const family = sectionFamily(name);
    if (!others.has(family)) others.set(family, OTHER_HUES[others.size % OTHER_HUES.length]);
    return others.get(family)!;
  });
}

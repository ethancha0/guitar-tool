"use client";

/**
 * The tab of a cut: a new Guitar Pro file holding only the cut's bars, in the cut's order.
 * The song's own tab is only read.
 *
 * Works on alphaTab's plain-object form of the score, where a bar can be copied, and then
 * writes a normal file. So everything that reads a song's tab (the player, the synth, the
 * metronome, print, download) reads a cut's the same way.
 *
 * What has to change when bars move:
 * - Repeats, endings and jumps go. The cut's bars are already in the order they're played.
 * - Every bar is told its tempo, since it may no longer follow the bar that set it.
 * - A tie, slide or hammer-on whose other note isn't there any more goes. A note tied to one
 *   that was cut becomes an ordinary note.
 */

import { extractScoreTimeline, type ScoreTimeline } from "@/features/player/data/scoreTimeline";

export interface CutTabPart {
  /** Written above its first bar. */
  name: string;
  /** Played bars of the song, `[startBar, endBar)`. */
  startBar: number;
  endBar: number;
}

export interface CutTab {
  /** Guitar Pro 7 file. */
  bytes: Uint8Array;
  /** Where its bars and beats are, in tab time. One bar for each of the cut's. */
  timeline: ScoreTimeline;
}

export interface CutTabBuilder {
  /** Bars in the song, in played order. */
  barCount: number;
  build(parts: readonly CutTabPart[], title?: string): Promise<CutTab>;
}

type Obj = Map<string, unknown>;

/** Ids of the notes a note is joined to, and the flag that says it is, if there is one. */
const ORIGIN_REFS = ["tieoriginnoteid", "sluroriginnoteid", "hammerpulloriginnoteid", "slideoriginnoteid"];
const TARGET_REFS = [
  "tiedestinationnoteid",
  "slurdestinationnoteid",
  "hammerpulldestinationnoteid",
  "slidetargetnoteid",
];
/** `SlideOutType.Shift` and `.Legato`: the ones that slide to another note. */
const SLIDES_TO_NOTE = new Set([1, 2]);

const copy = (x: unknown): unknown =>
  x instanceof Map
    ? new Map([...x].map(([k, v]) => [k, copy(v)]))
    : Array.isArray(x)
      ? x.map(copy)
      : x;

const list = (o: Obj, key: string) => (o.get(key) as Obj[] | null | undefined) ?? [];
const beatsOf = (bar: Obj) => list(bar, "voices").flatMap((v) => list(v, "beats"));
const notesOf = (bar: Obj) => beatsOf(bar).flatMap((b) => list(b, "notes"));

interface PlayedBar {
  barIndex: number;
  /** Tempo changes in it, as a fraction of the bar. The first is always at 0. */
  tempo: Array<{ at: number; bpm: number }>;
  /** Set when the bar is shorter than its time signature says, as a pickup is. */
  short?: { beats: number; denominator: number };
}

export async function createCutTabBuilder(gpBytes: Uint8Array): Promise<CutTabBuilder> {
  const alphaTab = await import("@coderline/alphatab");
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(gpBytes, settings);
  const generator = new alphaTab.midi.MidiFileGenerator(
    score,
    settings,
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  generator.generate();

  let bpm = score.tempo;
  const played = generator.tickLookup.masterBars.map((b): PlayedBar => {
    const length = b.end - b.start;
    const tempo = b.tempoChanges.map((c) => ({
      at: length > 0 ? (c.tick - b.start) / length : 0,
      bpm: c.tempo,
    }));
    if (!tempo.length || tempo[0].at > 0) tempo.unshift({ at: 0, bpm });
    bpm = tempo[tempo.length - 1].bpm;
    const mb = b.masterBar;
    const whole = (mb.timeSignatureNumerator * 3840) / mb.timeSignatureDenominator;
    return {
      barIndex: mb.index,
      tempo,
      short: Math.abs(whole - length) > 1 ? timeSignatureFor(length) : undefined,
    };
  });

  const song = alphaTab.model.JsonConverter.scoreToJsObject(score) as Obj;

  return {
    barCount: played.length,
    async build(parts, title) {
      const order: number[] = [];
      const names = new Map<number, string>();
      for (const p of parts) {
        const end = Math.min(p.endBar, played.length);
        if (p.startBar >= end) continue;
        names.set(order.length, p.name);
        for (let i = p.startBar; i < end; i++) order.push(i);
      }
      if (!order.length) throw new Error("The cut has no bars.");

      const out = new Map(song);
      out.set("masterbars", masterBars(song, played, order, names));
      // A Guitar Pro file keeps the bars of all tracks in one list, so no two may share an id.
      const ids = { next: 0 };
      out.set("tracks", list(song, "tracks").map((t) => cutTrack(t, played, order, ids)));
      out.delete("backingtrack");
      if (title) out.set("subtitle", title);

      const cut = alphaTab.model.JsonConverter.jsObjectToScore(
        out as unknown as Map<string, unknown>,
        settings,
      );
      const bytes = new alphaTab.exporter.Gp7Exporter().export(cut, settings);
      const timeline = await extractScoreTimeline(bytes);
      if (timeline.bars.length !== order.length) {
        throw new Error("The cut's tab came out with the wrong number of bars.");
      }
      return { bytes, timeline };
    },
  };
}

/** The simplest time signature as long as this many ticks (960 to a quarter). */
function timeSignatureFor(ticks: number): { beats: number; denominator: number } | undefined {
  for (const denominator of [4, 8, 16, 32]) {
    const beats = (ticks * denominator) / 3840;
    if (beats >= 1 && Math.abs(beats - Math.round(beats)) < 0.01) {
      return { beats: Math.round(beats), denominator };
    }
  }
  return undefined;
}

function masterBars(
  song: Obj,
  played: PlayedBar[],
  order: number[],
  names: Map<number, string>,
): Obj[] {
  const source = list(song, "masterbars");
  let bpm: number | null = null;
  return order.map((index, i) => {
    const { barIndex, tempo, short } = played[index];
    const mb = copy(source[barIndex]) as Obj;
    mb.set("alternateendings", 0);
    mb.set("isrepeatstart", false);
    mb.set("repeatcount", 0);
    mb.set("isanacrusis", false);
    mb.delete("directions");
    mb.delete("syncpoints");
    mb.delete("section");
    if (short) {
      mb.set("timesignaturenumerator", short.beats);
      mb.set("timesignaturedenominator", short.denominator);
      mb.set("timesignaturecommon", false);
      mb.delete("beamingrules");
    }
    const name = names.get(i);
    if (name !== undefined) mb.set("section", new Map([["marker", ""], ["text", name]]));

    const changes: Obj[] = [];
    for (const t of tempo) {
      if (t.bpm === bpm) continue;
      bpm = t.bpm;
      changes.push(
        new Map<string, unknown>([
          ["islinear", false],
          ["type", 0],
          ["value", t.bpm],
          ["ratioposition", t.at],
          ["text", ""],
          ["isvisible", true],
        ]),
      );
    }
    mb.set("tempoautomations", changes);
    return mb;
  });
}

function cutTrack(track: Obj, played: PlayedBar[], order: number[], ids: { next: number }): Obj {
  const out = new Map(track);
  const program = instruments(track, played);
  const staves = list(track, "staves").map((staff, staffIndex) => {
    const source = list(staff, "bars");
    const bars: Obj[] = [];
    let run: Obj[] = [];
    let at = -2;
    let runFrom = 0;
    for (const index of order) {
      const { barIndex } = played[index];
      const follows = barIndex === at + 1;
      if (!follows) {
        ids.next = relink(run, ids.next);
        run = [];
        runFrom = barIndex;
      }
      const bar = copy(source[barIndex]) as Obj;
      // The bar it repeats isn't in this part, or not where the mark looks for it.
      if (barIndex - simileReach(bar) < runFrom) writeOutSimile(bar, source, barIndex);
      if (staffIndex === 0) program.carry(bar, index);
      run.push(bar);
      bars.push(bar);
      at = barIndex;
    }
    ids.next = relink(run, ids.next);
    const s = new Map(staff);
    s.set("bars", bars);
    return s;
  });
  out.set("staves", staves);
  return out;
}

/** `AutomationType.Instrument`. */
const INSTRUMENT = 2;
const instrumentIn = (beat: Obj) =>
  list(beat, "automations").findLast((a) => a.get("type") === INSTRUMENT)?.get("value") as number | undefined;

/** A change of instrument lasts until the next one, so a bar needs the last one before it too. */
function instruments(track: Obj, played: PlayedBar[]) {
  const source = list(list(track, "staves")[0] ?? new Map(), "bars");
  let now = (track.get("playbackinfo") as Obj | undefined)?.get("program");
  let playing = now;
  const spans = played.map(({ barIndex }) => {
    const start = now;
    for (const beat of beatsOf(source[barIndex])) now = instrumentIn(beat) ?? now;
    return { start, end: now };
  });
  return {
    /** Writes the change into a bar of the cut, when what comes before it there left another. */
    carry(bar: Obj, index: number) {
      const { start, end } = spans[index];
      const first = beatsOf(bar)[0];
      if (start !== playing && first && instrumentIn(first) === undefined) {
        const change = new Map<string, unknown>([
          ["islinear", false],
          ["type", INSTRUMENT],
          ["value", start],
          ["ratioposition", 0],
          ["text", ""],
          ["isvisible", true],
        ]);
        first.set("automations", [...list(first, "automations"), change]);
      }
      playing = end;
    },
  };
}

/** How far back a "same as before" mark looks: 1 repeats one bar, 2 and 3 are halves of a mark for two. */
const simileReach = (bar: Obj) => (!bar.get("similemark") ? 0 : bar.get("similemark") === 1 ? 1 : 2);

/** "Same as the last bar" means nothing after a different bar, so write the notes in. */
function writeOutSimile(bar: Obj, source: Obj[], barIndex: number) {
  let from = barIndex;
  while (from > 0 && source[from].get("similemark")) {
    from -= simileReach(source[from]);
  }
  if (from === barIndex || from < 0) return;
  bar.set("voices", copy(source[from].get("voices")));
  bar.set("similemark", 0);
}

/**
 * New ids for a run of bars that follow each other in the tab, so a bar used twice doesn't
 * share them, with the joins between its notes kept and the ones that leave it dropped.
 */
function relink(run: Obj[], nextId: number): number {
  const ids = new Map<unknown, number>();
  const notes = run.flatMap(notesOf);
  for (const bar of run) {
    bar.set("id", nextId++);
    for (const voice of list(bar, "voices")) voice.set("id", nextId++);
    for (const beat of beatsOf(bar)) beat.set("id", nextId++);
  }
  for (const note of notes) {
    ids.set(note.get("id"), nextId);
    note.set("id", nextId++);
  }
  for (const note of notes) {
    for (const key of [...ORIGIN_REFS, ...TARGET_REFS]) {
      if (!note.has(key)) continue;
      const id = ids.get(note.get(key));
      if (id !== undefined) note.set(key, id);
      else note.delete(key);
    }
    if (note.get("istiedestination") && !note.has("tieoriginnoteid")) {
      note.set("istiedestination", false);
      note.set("iscontinuedbend", false);
    }
    if (note.get("ishammerpullorigin") && !note.has("hammerpulldestinationnoteid")) {
      note.set("ishammerpullorigin", false);
    }
    if (SLIDES_TO_NOTE.has(note.get("slideouttype") as number) && !note.has("slidetargetnoteid")) {
      note.set("slideouttype", 0);
    }
  }
  return nextId;
}

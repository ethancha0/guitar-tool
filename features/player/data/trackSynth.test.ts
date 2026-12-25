import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { partKey, type SongVersions } from "@/features/versions/data/bars";
import { partOfLevel } from "@/features/versions/data/parts";
import { readBass } from "@/features/versions/data/readBass";
import { buildTempoMap, extractTrackTab, readScoreTempo, tickToSec } from "./trackSynth";

const DIVISION = 960; // ticks per quarter note (alphaTab default)

/** Minimal stand-in for alphaTab's MasterBarTickLookup entries. */
function bar(start: number, end: number, tempoChanges?: Array<{ tick: number; tempo: number }>) {
  return { start, end, tempoChanges: tempoChanges ?? [] };
}

describe("buildTempoMap / tickToSec", () => {
  it("converts ticks to seconds at a constant tempo", () => {
    // 120 BPM -> 0.5 s per quarter -> 2 s per 4/4 bar
    const segs = buildTempoMap(
      [bar(0, 3840), bar(3840, 7680)],
      { tempo: 120 },
      DIVISION,
    );
    expect(tickToSec(segs, 0)).toBeCloseTo(0, 9);
    expect(tickToSec(segs, DIVISION)).toBeCloseTo(0.5, 9);
    expect(tickToSec(segs, 3840)).toBeCloseTo(2, 9);
    expect(tickToSec(segs, 7680)).toBeCloseTo(4, 9);
  });

  it("matches the score tempo used elsewhere (170 BPM)", () => {
    // monster.gp: 170 BPM, 4/4 -> bar length 4 * 60/170 = 1.41176 s
    const segs = buildTempoMap([bar(0, 3840)], { tempo: 170 }, DIVISION);
    expect(tickToSec(segs, 3840)).toBeCloseTo(1.411765, 5);
  });

  it("honours a mid-bar tempo change", () => {
    // bar 0: 120 BPM for 2 beats, then 60 BPM for 2 beats
    const segs = buildTempoMap(
      [
        bar(0, 3840, [
          { tick: 0, tempo: 120 },
          { tick: 1920, tempo: 60 },
        ]),
      ],
      { tempo: 120 },
      DIVISION,
    );
    expect(tickToSec(segs, 1920)).toBeCloseTo(1.0, 9); // 2 beats @ 0.5s
    expect(tickToSec(segs, 3840)).toBeCloseTo(3.0, 9); // + 2 beats @ 1.0s
  });

  it("is monotonically increasing across tempo changes", () => {
    const segs = buildTempoMap(
      [
        bar(0, 3840, [{ tick: 0, tempo: 90 }]),
        bar(3840, 7680, [{ tick: 3840, tempo: 160 }]),
        bar(7680, 11520, [{ tick: 7680, tempo: 120 }]),
      ],
      { tempo: 90 },
      DIVISION,
    );
    let prev = -Infinity;
    for (let t = 0; t <= 11520; t += 120) {
      const s = tickToSec(segs, t);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });

  it("clamps before the start and extrapolates past the end", () => {
    const segs = buildTempoMap([bar(0, 3840)], { tempo: 120 }, DIVISION);
    expect(tickToSec(segs, -500)).toBeCloseTo(0, 9);
    // one bar beyond the last segment, same tempo
    expect(tickToSec(segs, 7680)).toBeCloseTo(4, 9);
  });

  it("falls back to the score tempo when a bar has no tempo changes", () => {
    const segs = buildTempoMap([bar(0, 3840)], { tempo: 100 }, DIVISION);
    expect(segs).toHaveLength(1);
    expect(tickToSec(segs, 3840)).toBeCloseTo((4 * 60) / 100, 9);
  });

  it("returns 0 for an empty score", () => {
    expect(tickToSec([], 1000)).toBe(0);
  });
});

describe("extractTrackTab note metadata (monster.gp fixture)", () => {
  const bytes = () =>
    new Uint8Array(readFileSync(new URL("../../../align/fixtures/monster/monster.gp", import.meta.url)));

  it("places every note in its bar with its length and time signature", async () => {
    const tab = await extractTrackTab(bytes(), 2); // the bass part
    expect(tab.stringCount).toBe(4);
    const first = tab.notes[0];
    expect(first.meta.beatInBar).toBe(0);
    expect(first.meta.durationBeats).toBe(0.5);
    expect(first.meta.timeSig).toEqual([4, 4]);
    for (const n of tab.notes) {
      expect(n.meta.beatInBar).toBeGreaterThanOrEqual(0);
      expect(n.meta.beatInBar).toBeLessThan(4);
      expect(n.meta.durationBeats).toBeGreaterThan(0);
    }
  });

  it("counts repeats, tags the tempo and names the track", async () => {
    const tab = await extractTrackTab(bytes(), 2);
    expect(tab.barCount).toBeGreaterThan(0);
    expect(tab.timeSignatures[0]).toEqual({ fromBar: 1, sig: "4/4" });
    expect(typeof tab.trackName).toBe("string");
    for (const n of tab.notes) {
      expect(n.meta.occurrence).toBeGreaterThanOrEqual(1);
      expect(n.meta.bpm).toBe(170);
    }
    // Each (bar, occurrence) pair is played once, in order.
    const firstSeen = new Map<string, number>();
    for (const n of tab.notes) {
      const k = `${n.pos!.bar}:${n.meta.occurrence}`;
      if (!firstSeen.has(k)) firstSeen.set(k, n.scoreTime);
    }
    for (const [k, t] of firstSeen) {
      const [bar, occ] = k.split(":").map(Number);
      if (occ > 1) expect(t).toBeGreaterThan(firstSeen.get(`${bar}:${occ - 1}`)!);
    }
  });

  it("reads the score's tempo for the library", async () => {
    expect(await readScoreTempo(bytes())).toBe(170);
  });

  it("returns null for bytes that are not a tab", async () => {
    expect(await readScoreTempo(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});

describe("extractTrackTab on small tabs", () => {
  /** AlphaTex in, Guitar Pro bytes out, as if the song had been imported. */
  async function gp(tex: string): Promise<Uint8Array> {
    const alphaTab = await import("@coderline/alphatab");
    const settings = new alphaTab.Settings();
    const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
    return new alphaTab.exporter.Gp7Exporter().export(score, settings);
  }
  const BASS = "\\tempo 120 \\track \"Bass\" \\staff {tabs} \\tuning G2 D2 A1 E1 ";
  const EIGHTHS = ":8 0.4 0.4 0.4 0.4 0.4 0.4 0.4 0.4";

  it("plays straight eighths straight", async () => {
    const { notes } = await extractTrackTab(await gp(`${BASS} ${EIGHTHS} |`), 0);
    expect(notes).toHaveLength(8);
    notes.forEach((n, i) => {
      expect(n.scoreTime).toBeCloseTo(i * 0.25, 6);
      expect(n.scoreDuration).toBeCloseTo(0.25, 6);
    });
  });

  it("moves offbeats and lengths with the swing, not the written position", async () => {
    const { notes } = await extractTrackTab(await gp(`${BASS} \\tf triplet8th ${EIGHTHS} |`), 0);
    expect(notes).toHaveLength(8);
    notes.forEach((n, i) => {
      const beat = Math.floor(i / 2) * 0.5;
      // Long-short: two thirds of the beat, then one third.
      expect(n.scoreTime).toBeCloseTo(i % 2 ? beat + 1 / 3 : beat, 3);
      expect(n.scoreDuration).toBeCloseTo(i % 2 ? 1 / 6 : 1 / 3, 3);
      expect(n.meta.beatInBar).toBeCloseTo(i * 0.5, 6);
    });
  });

  it("swings each time through a repeat, and only the bars marked", async () => {
    const { notes } = await extractTrackTab(
      await gp(`${BASS} \\ro \\rc 2 \\tf triplet8th ${EIGHTHS} | \\tf none ${EIGHTHS} |`),
      0,
    );
    const offbeats = notes.filter((n) => n.meta.beatInBar === 0.5);
    const inBar = offbeats.map((n) => n.scoreTime % 2);
    const swungBars = offbeats.map((n) => n.pos!.bar === 0);
    expect(swungBars).toContain(true);
    expect(swungBars).toContain(false);
    inBar.forEach((t, i) => expect(t).toBeCloseTo(swungBars[i] ? 1 / 3 : 0.25, 3));
  });

  it("gives the notes of a version, and of the bass when the version is gone", async () => {
    const bytes = await gp(`${BASS} :4 3.4 3.4 3.4 3.4 | :1 r |`);
    const alphaTab = await import("@coderline/alphatab");
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
    const versions: SongVersions = {
      v: 1,
      madeAt: 1,
      track: 0,
      part: partKey(readBass(score, 0)!),
      levels: { solo: [[[0, 4, 5, 6], [6, 3, 7, 2]], []] },
      replaced: {},
      usd: null,
    };
    const solo = await extractTrackTab({ bytes, versions }, partOfLevel("solo"));
    expect(solo).toMatchObject({ trackName: "Bass solo", version: "solo", stringCount: 4, barCount: 2 });
    expect(solo.notes.map((n) => [n.scoreTime, n.string, n.fret, n.midi])).toEqual([
      [0, 4, 5, 48],
      [0.75, 3, 7, 45],
    ]);
    expect((await extractTrackTab({ bytes, versions }, partOfLevel("easy"))).notes).toHaveLength(4);
    const gone = await extractTrackTab(bytes, partOfLevel("solo"));
    expect(gone).toMatchObject({ trackName: "Bass", version: null });
    expect(gone.notes).toHaveLength(4);
    expect((await extractTrackTab({ bytes, versions }, 0)).notes).toHaveLength(4);
    expect((await extractTrackTab(bytes, 7)).notes).toEqual([]);
  });

  it("keeps muted x notes, flagged", async () => {
    const { notes } = await extractTrackTab(await gp(`${BASS} :4 3.4 x.4 3.4 x.4 |`), 0);
    expect(notes.map((n) => n.dead ?? false)).toEqual([false, true, false, true]);
    expect(notes.map((n) => n.scoreTime)).toEqual([0, 0.5, 1, 1.5]);
  });
});

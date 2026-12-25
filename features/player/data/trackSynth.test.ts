import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncMap } from "./syncMap";
import { FakeAudio, FakeContext } from "./testing/fakePlayback";
import {
  buildTempoMap,
  extractTrackTab,
  readScoreTempo,
  tickToSec,
  TrackSynth,
  type SynthNote,
} from "./trackSynth";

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

/** AlphaTex in, Guitar Pro bytes out, as if the song had been imported. */
async function gp(tex: string): Promise<Uint8Array> {
  const alphaTab = await import("@coderline/alphatab");
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
  return new alphaTab.exporter.Gp7Exporter().export(score, settings);
}

describe("extractTrackTab note metadata", () => {
  /** Two guitars, then a bass that plays bar 2 twice and ends on a bar of 3/4. */
  const song = () =>
    gp(`\\tempo 170
      \\track "Guitar 1" \\staff {tabs} :1 0.6 | 0.6 | :4 0.6 0.6 0.6
      \\track "Guitar 2" \\staff {tabs} :1 0.6 | 0.6 | :4 0.6 0.6 0.6
      \\track "Bass" \\staff {tabs} \\tuning (G2 D2 A1 E1)
        :8 3.4 5.4 :4 3.4 r 7.3 | \\ro \\rc 2 :2 5.4 7.4 | \\ts (3 4) :4 3.4 3.4 3.4`);

  it("places every note in its bar with its length and time signature", async () => {
    const tab = await extractTrackTab(await song(), 2);
    expect(tab.trackName).toBe("Bass");
    expect(tab.stringCount).toBe(4);
    expect(tab.barCount).toBe(3);
    expect(tab.timeSignatures).toEqual([
      { fromBar: 1, sig: "4/4" },
      { fromBar: 3, sig: "3/4" },
    ]);
    const inBar = (bar: number) =>
      tab.notes
        .filter((n) => n.pos!.bar === bar && n.meta.occurrence === 1)
        .map((n) => [n.meta.beatInBar, n.meta.durationBeats, n.meta.timeSig]);
    expect(inBar(0)).toEqual([
      [0, 0.5, [4, 4]],
      [0.5, 0.5, [4, 4]],
      [1, 1, [4, 4]],
      [3, 1, [4, 4]],
    ]);
    expect(inBar(2)).toEqual([0, 1, 2].map((beat) => [beat, 1, [3, 4]]));
  });

  it("counts repeats and tags the tempo", async () => {
    const { notes } = await extractTrackTab(await song(), 2);
    const beat = 60 / 170;
    const times = notes.map((n) => [
      n.pos!.bar + 1,
      n.meta.occurrence,
      Math.round(n.scoreTime / beat / 0.5) / 2,
    ]);
    expect(times).toEqual([
      [1, 1, 0],
      [1, 1, 0.5],
      [1, 1, 1],
      [1, 1, 3],
      [2, 1, 4],
      [2, 1, 6],
      [2, 2, 8],
      [2, 2, 10],
      [3, 1, 12],
      [3, 1, 13],
      [3, 1, 14],
    ]);
    for (const n of notes) expect(n.meta.bpm).toBe(170);
  });

  it("reads the score's tempo for the library", async () => {
    expect(await readScoreTempo(await song())).toBe(170);
  });

  it("returns null for bytes that are not a tab", async () => {
    expect(await readScoreTempo(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});

describe("extractTrackTab on small tabs", () => {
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

  it("keeps muted x notes, flagged", async () => {
    const { notes } = await extractTrackTab(await gp(`${BASS} :4 3.4 x.4 3.4 x.4 |`), 0);
    expect(notes.map((n) => n.dead ?? false)).toEqual([false, true, false, true]);
    expect(notes.map((n) => n.scoreTime)).toEqual([0, 0.5, 1, 1.5]);
  });

  it("reads the instrument, palm mutes and slap marks the synth goes by", async () => {
    const tab = await extractTrackTab(
      await gp(`\\tempo 120 \\track "Bass" \\staff {tabs} \\tuning G2 D2 A1 E1 \\instrument 36 :4 0.4 0.4{pm} 0.4 {s} 2.2 {p} |`),
      0,
    );
    expect(tab.program).toBe(36);
    expect(tab.notes.map((n) => n.palmMute ?? false)).toEqual([false, true, false, false]);
    expect(tab.notes.map((n) => n.technique)).toEqual([undefined, undefined, "slap", "pop"]);
  });
});

describe("TrackSynth with the recording", () => {
  let ctx: FakeContext;
  beforeEach(() => {
    vi.useFakeTimers();
    ctx = new FakeContext();
  });
  afterEach(() => vi.useRealTimers());

  /** The recording runs 2 s behind the tab, at the same speed. */
  const map = SyncMap.fromConstantOffset(2, 300);
  const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
  /** Notes by where they are heard in the recording, a different pitch each. */
  const notesAt = (...audioTimes: number[]): SynthNote[] =>
    audioTimes.map((t, i) => ({
      scoreTime: t - 2,
      scoreDuration: 0.3,
      midi: 50 + i,
      velocity: 0.8,
      meta: { beatInBar: 0, durationBeats: 1, timeSig: [4, 4], occurrence: 1, bpm: 120 },
    }));

  const play = (times: number[], lag = 0.06) => {
    const synth = new TrackSynth(ctx.real);
    // Its oscillators say which note they are. The string sounds are scheduled alike.
    synth.setSound("plain");
    synth.setSyncMap(map);
    synth.setNotes(notesAt(...times));
    const audio = new FakeAudio(ctx, lag);
    const detach = synth.attach(audio.real);
    /** Which notes sounded, and how far from the recording's own, in ms. */
    const heard = () =>
      ctx.heard().map((h) => {
        const i = times.findIndex((_, k) => Math.abs(hz(50 + k) - h.hz) < 0.01);
        return { note: times[i], late: Math.round((h.at - audio.heardAt(times[i])) * 1000), ...h };
      });
    return { synth, audio, detach, heard };
  };

  it("sounds each note with the recording, at any speed", () => {
    for (const rate of [1, 0.6]) {
      ctx = new FakeContext();
      const { audio, heard, detach } = play([10.5, 11, 11.5]);
      audio.playbackRate = rate;
      audio.start(10);
      ctx.run(3);
      expect(heard().map((h) => h.note)).toEqual([10.5, 11, 11.5]);
      for (const h of heard()) expect(Math.abs(h.late)).toBeLessThanOrEqual(1);
      detach();
    }
  });

  it("starts each note early by what the output takes, so it is heard with the recording", () => {
    ctx.outputLatency = 0.2;
    const { audio, heard } = play([20, 20.5, 21], 0.26);
    audio.start(10);
    ctx.run(1);
    audio.pause();
    audio.start(20);
    ctx.run(2);
    expect(heard().map((h) => [h.note, h.late])).toEqual([[20, -200], [20.5, -200], [21, -200]]);
  });

  it("knows the start delay by the second play, so even the first note is on time", () => {
    const { audio, heard } = play([10, 20, 20.2]);
    audio.start(11);
    ctx.run(1);
    audio.pause();
    ctx.run(1);
    audio.start(20);
    ctx.run(1);
    expect(heard().map((h) => [h.note, h.late])).toEqual([[20, 0], [20.2, 0]]);
  });

  it("never sounds a note twice when the position is corrected", () => {
    // The very first start: the delay isn't known, so these come early, once.
    const { audio, heard } = play([10.1, 10.32, 10.36, 10.5]);
    audio.start(10);
    ctx.run(1);
    expect(heard().map((h) => h.note)).toEqual([10.1, 10.32, 10.36, 10.5]);
    expect(heard().at(-1)!.late).toBe(0);
  });

  // Of a song slowed down, and at the first play, the correction is the largest.
  it("misses no note when the position is corrected", () => {
    vi.stubGlobal("navigator", { userAgent: "Chrome/159.0.0.0" });
    const times = Array.from({ length: 20 }, (_, i) => 10.02 + i * 0.03);
    for (const lag of [0.01, 0.05, 0.1]) {
      ctx = new FakeContext();
      const { audio, heard, detach } = play(times, lag);
      audio.playbackRate = 0.5;
      audio.start(10);
      ctx.run(2);
      expect(heard().map((h) => h.note), `heard after ${lag} s`).toEqual(times);
      detach();
    }
    vi.unstubAllGlobals();
  });

  it("lets a loop's first note ring when the browser says playing again after the jump", () => {
    const { audio, heard } = play([20, 21]);
    audio.start(19);
    ctx.run(0.6);
    audio.start(20, ["seeked"]);
    ctx.run(0.08);
    audio.dispatchEvent(new Event("playing"));
    ctx.run(0.5);
    expect(heard().map((h) => h.note)).toEqual([20]);
    expect(heard()[0].until - heard()[0].at).toBeGreaterThan(0.3);
  });

  it("still sounds a note the jump landed just past, and none further back", () => {
    const { audio, heard } = play([19.9, 19.98, 20.5], 0);
    audio.start(20);
    ctx.run(1);
    expect(heard().map((h) => h.note)).toEqual([19.98, 20.5]);
  });

  it("plays nothing from before the place it jumped to", () => {
    // Once the start delay is known, the clock reads a little before that place.
    const { audio, heard } = play([19.9, 20], 0.09);
    audio.start(11);
    ctx.run(0.6);
    audio.start(20, ["seeked", "playing"]);
    ctx.run(0.5);
    expect(heard().map((h) => [h.note, h.late])).toEqual([[20, 0]]);
  });

  it("sounds a loop's first note on time, though news of the jump comes late", () => {
    const { audio, heard } = play([20, 20.5], 0.08);
    audio.start(18);
    ctx.run(0.6);
    // The first time round, how long a jump takes isn't known yet.
    for (const late of [20, 0, 0]) {
      const before = heard().length;
      audio.jump(20, (sec) => ctx.run(sec), 0.02, 0.05);
      ctx.run(0.8);
      expect(heard().slice(before).map((h) => [h.note, h.late])).toEqual([[20, 0 - late], [20.5, 0]]);
    }
  });

  it("stops at once on pause, and on letting go", () => {
    const { audio, heard, detach } = play([10.5, 10.9, 12.1], 0);
    audio.start(10);
    ctx.run(0.6);
    audio.pause();
    ctx.run(1);
    expect(heard().map((h) => h.note)).toEqual([10.5]);
    expect(heard()[0].until - heard()[0].at).toBeLessThan(0.16);
    audio.start(12);
    detach();
    ctx.run(1);
    expect(heard()).toHaveLength(1);
  });

  it("plays nothing past the end of a loop, until the loop is off", () => {
    const { synth, audio, heard } = play([10.5, 11, 11.5], 0);
    synth.setStopAt(11);
    audio.start(10);
    ctx.run(0.9);
    expect(heard().map((h) => h.note)).toEqual([10.5]);
    synth.setStopAt(null);
    ctx.run(1);
    expect(heard().map((h) => [h.note, h.late])).toEqual([[10.5, 0], [11, 0], [11.5, 0]]);
  });

  // They all map to its last few milliseconds, where they would sound at once.
  it("leaves out the notes after the end of a recording that stops early", () => {
    const { synth, audio, heard } = play([10.5, 11.5, 12, 12.5], 0);
    synth.setSyncMap(SyncMap.fromConstantOffset(2, 8).withTerminalAnchor(300, 11));
    audio.start(10);
    ctx.run(3);
    expect(heard().map((h) => h.note)).toEqual([10.5]);
  });

  it("moves what is queued when the map changes, and keeps what sounds", () => {
    const { synth, audio, heard } = play([10.5, 10.8], 0);
    audio.start(10);
    ctx.run(0.6);
    synth.setSyncMap(SyncMap.fromConstantOffset(2.1, 300));
    ctx.run(1);
    expect(heard().map((h) => [h.note, h.late])).toEqual([[10.5, 0], [10.8, 100]]);
    expect(heard()[0].until - heard()[0].at).toBeGreaterThan(0.3);
  });

  it("joins a recording that is already playing", () => {
    const { synth, audio, detach, heard } = play([10.5, 11.5], 0);
    detach();
    audio.start(10);
    ctx.run(1);
    synth.attach(audio.real);
    ctx.run(1);
    expect(heard().map((h) => [h.note, h.late])).toEqual([[11.5, 0]]);
  });

  it("sounds a string note once when the position is corrected, and drops queued ones on pause", () => {
    const synth = new TrackSynth(ctx.real);
    synth.setSyncMap(map);
    synth.setNotes(notesAt(10.1, 10.32, 10.5, 11).map((n) => ({ ...n, technique: "hammer" as const })));
    const audio = new FakeAudio(ctx, 0.06);
    synth.attach(audio.real);
    audio.start(10);
    ctx.run(0.9);
    const last = audio.heardAt(10.5);
    audio.pause();
    ctx.run(1);
    expect(ctx.heardSamples()).toHaveLength(3);
    expect(ctx.heardSamples()[2]).toBeCloseTo(last, 2);
  });
});

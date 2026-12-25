import { describe, expect, it } from "vitest";

import { extractScoreTimeline } from "@/features/player/data/scoreTimeline";
import { extractTrackTab } from "@/features/player/data/trackSynth";
import { createCutTabBuilder, type CutTab } from "./cutTab";

async function gp(tex: string): Promise<Uint8Array> {
  const alphaTab = await import("@coderline/alphatab");
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
  return new alphaTab.exporter.Gp7Exporter().export(score, settings);
}

const barStarts = (cut: CutTab) => cut.timeline.bars.map((b) => b.scoreTimeSec);
const BASS = `\\track "Bass" \\staff {tabs} \\tuning (G2 D2 A1 E1)`;
const frets = (tab: Awaited<ReturnType<typeof extractTrackTab>>) =>
  tab.notes.map((n) => n.midi);

/** Bar n plays fret n on the E string (MIDI 28 + n), so a bar can be told from its notes. */
const bar = (n: number) => `:1 ${n}.4`;

/** The notes alphaTab plays, repeat marks followed. */
async function played(bytes: Uint8Array): Promise<number[]> {
  const alphaTab = await import("@coderline/alphatab");
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  const file = new alphaTab.midi.MidiFile();
  new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(file)).generate();
  return file.events.flatMap((e) =>
    e.type === alphaTab.midi.MidiEventType.NoteOn ? [(e as unknown as { noteKey: number }).noteKey] : [],
  );
}

/** What stands in each bar of each staff, in text. */
async function written(bytes: Uint8Array): Promise<string[][]> {
  const alphaTab = await import("@coderline/alphatab");
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
  return score.tracks.flatMap((t) =>
    t.staves.map((staff) =>
      staff.bars.map((b) =>
        b.voices
          .filter((v) => !v.isEmpty)
          .map((v) =>
            v.beats
              .map((x) => `${x.duration}:${x.notes.map((n) => n.realValue).sort().join("+") || "r"}`)
              .join(" "),
          )
          .join(" / "),
      ),
    ),
  );
}

describe("createCutTabBuilder", () => {
  it("puts the bars in the cut's order, a part used twice included", async () => {
    const song = await gp(`\\tempo 120 ${BASS} ${[0, 1, 2, 3, 4, 5].map(bar).join(" | ")}`);
    const builder = await createCutTabBuilder(song);
    expect(builder.barCount).toBe(6);
    const cut = await builder.build([
      { name: "Chorus", startBar: 4, endBar: 6 },
      { name: "Verse", startBar: 0, endBar: 1 },
      { name: "Chorus", startBar: 4, endBar: 6 },
    ]);
    const tab = await extractTrackTab(cut.bytes, 0);
    expect(frets(tab)).toEqual([32, 33, 28, 32, 33]);
    expect(tab.sections).toEqual([
      { fromBar: 1, name: "Chorus" },
      { fromBar: 3, name: "Verse" },
      { fromBar: 4, name: "Chorus" },
    ]);
    expect(barStarts(cut)).toEqual([0, 2, 4, 6, 8].map((t) => expect.closeTo(t)));
    expect(cut.timeline.endSec).toBeCloseTo(10);
  });

  it("writes repeats and endings out", async () => {
    const song = await gp(
      `\\tempo 120 ${BASS} \\ro ${bar(0)} | \\ae 1 ${bar(1)} | \\ae 2 \\rc 2 ${bar(2)} | ${bar(3)}`,
    );
    const whole = await extractScoreTimeline(song);
    const played = whole.bars.map((b) => b.barIndex);
    const builder = await createCutTabBuilder(song);
    expect(builder.barCount).toBe(played.length);
    const cut = await builder.build([{ name: "All", startBar: 0, endBar: played.length }]);
    const timeline = await extractScoreTimeline(cut.bytes);
    expect(timeline.hasRepeats).toBe(false);
    expect(frets(await extractTrackTab(cut.bytes, 0))).toEqual(played.map((b) => 28 + b));
  });

  it("gives every bar the tempo it has in the song", async () => {
    // 120, then 60 from bar 2, then 240 halfway through bar 4.
    const song = await gp(
      `\\tempo 120 ${BASS} ${bar(0)} | \\tempo 60 ${bar(1)} | ${bar(2)} | \\tempo (240 "" 0.5) ${bar(3)} | ${bar(4)}`,
    );
    const whole = await extractScoreTimeline(song);
    const length = (i: number) =>
      (whole.bars[i + 1]?.scoreTimeSec ?? whole.endSec) - whole.bars[i].scoreTimeSec;
    const builder = await createCutTabBuilder(song);
    const order = [2, 4, 0, 3, 1];
    const cut = await builder.build(order.map((b) => ({ name: `${b}`, startBar: b, endBar: b + 1 })));
    const got = order.map((_, i) => (barStarts(cut)[i + 1] ?? cut.timeline.endSec) - barStarts(cut)[i]);
    order.forEach((b, i) => expect(got[i]).toBeCloseTo(length(b), 3));
    expect(length(2)).toBeCloseTo(4);
    expect(length(3)).toBeCloseTo(2.5);
  });

  it("keeps a tie inside a part, and plays the note when what it was tied to is gone", async () => {
    const song = await gp(`\\tempo 120 ${BASS} :1 5.4 | -.4 | 7.4`);
    const builder = await createCutTabBuilder(song);
    const kept = await builder.build([{ name: "a", startBar: 0, endBar: 2 }]);
    expect(frets(await extractTrackTab(kept.bytes, 0))).toEqual([33]);
    const parted = await builder.build([
      { name: "c", startBar: 2, endBar: 3 },
      { name: "b", startBar: 1, endBar: 2 },
    ]);
    expect(frets(await extractTrackTab(parted.bytes, 0))).toEqual([35, 33]);
  });

  it("drops a hammer-on and a slide that led out of a part, and keeps those inside", async () => {
    const song = await gp(
      `\\tempo 120 ${BASS} :2 3.4{h} 5.4{sl} | 7.4{h} 8.4 | :1 1.4 | 2.4`,
    );
    const builder = await createCutTabBuilder(song);
    const techniques = async (parts: Array<[number, number]>) => {
      const { bytes } = await builder.build(
        parts.map(([startBar, endBar]) => ({ name: "p", startBar, endBar })),
      );
      return (await extractTrackTab(bytes, 0)).notes.map((n) => n.technique ?? "-");
    };
    const alone = await techniques([[0, 1], [2, 3]]);
    const whole = await techniques([[0, 2], [2, 3]]);
    expect(whole).toEqual(["-", "hammer", "slide", "hammer", "-"]);
    expect(alone).toEqual(["-", "hammer", "-"]);
  });

  it("keeps a pickup bar its own length in the middle of a cut", async () => {
    const song = await gp(`\\tempo 120 ${BASS} \\ac :4 3.4 | ${bar(1)} | ${bar(2)}`);
    const whole = await extractScoreTimeline(song);
    expect(whole.bars[1].scoreTimeSec).toBeCloseTo(0.5);
    const builder = await createCutTabBuilder(song);
    const cut = await builder.build([
      { name: "b", startBar: 2, endBar: 3 },
      { name: "a", startBar: 0, endBar: 2 },
    ]);
    expect(barStarts(cut).map((t) => Math.round(t * 1000))).toEqual([0, 2000, 2500]);
  });

  it("keeps every track, staff and voice to itself", async () => {
    // Everything different per track, so a note in the wrong place shows.
    const song = await gp(
      `\\tempo 120
       \\track "Guitar" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) :4 1.1 2.1 3.1 r | :8 4.1 5.1 4.1 5.1 :2 6.1 | :1 7.1 | :2 (8.1 9.2) r
       \\track "Bass" \\staff {tabs} \\tuning (G2 D2 A1 E1) :1 11.4 | :2 12.4 r | :4 13.4 14.4 15.4 16.4 | :1 r
       \\track "Keys" \\staff {score} :1 C4 | :2 D4 E4 | :1 F4 | :1 G4 \\staff {score} \\clef F4 :2 C2 D2 | :1 E2 | :2 r F2 | :1 G2
       \\track "Two voices" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) \\voice :4 1.6 2.6 3.6 4.6 | :1 5.6 | :1 6.6 | :1 7.6 \\voice :1 r | :2 17.1 18.1 | :1 19.1 | :1 r`,
    );
    const cut = await (await createCutTabBuilder(song)).build([
      { name: "B", startBar: 1, endBar: 4 },
      { name: "A", startBar: 0, endBar: 2 },
    ]);
    const before = await written(song);
    expect(before).toHaveLength(5);
    expect(new Set(before.flat()).size).toBeGreaterThan(15);
    expect(await written(cut.bytes)).toEqual(before.map((bars) => [1, 2, 3, 0, 1].map((i) => bars[i])));
  });

  it("writes out a two-bar repeat mark whose bars aren't in the part", async () => {
    const song = await gp(
      `\\tempo 120 ${BASS} ${bar(0)} | ${bar(1)} | ${bar(10)} | ${bar(11)} | \\simile firstofdouble r | \\simile secondofdouble r | \\simile simple r | ${bar(5)}`,
    );
    const play = async (parts: Array<[number, number]>) => {
      const cut = await (await createCutTabBuilder(song)).build(
        parts.map(([startBar, endBar]) => ({ name: "x", startBar, endBar })),
      );
      return played(cut.bytes);
    };
    const whole = [28, 29, 38, 39, 38, 39, 39, 33];
    expect(await play([[0, 8]])).toEqual(whole);
    for (const parts of [[[0, 1], [4, 6]], [[4, 8]], [[5, 8]], [[3, 8]], [[6, 7], [2, 7]]] as Array<Array<[number, number]>>) {
      expect(await play(parts)).toEqual(parts.flatMap(([a, b]) => whole.slice(a, b)));
    }
  });

  it("keeps the instrument each bar is played with", async () => {
    const alphaTab = await import("@coderline/alphatab");
    const song = await gp(
      `\\tempo 120 \\track "Bass" \\instrument 33 \\staff {tabs} \\tuning (G2 D2 A1 E1) ${bar(0)} | 1.4{instrument 36} | ${bar(2)} | 3.4{instrument 34} | ${bar(4)}`,
    );
    const programs = (bytes: Uint8Array) => {
      const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
      const track = score.tracks[0];
      let now = track.playbackInfo.program;
      return track.staves[0].bars.map((b) => {
        for (const a of b.voices[0].beats[0].automations) {
          if (a.type === alphaTab.model.AutomationType.Instrument) now = a.value;
        }
        return now;
      });
    };
    const before = programs(song);
    expect(before.slice(1)).toEqual([36, 36, 34, 34]);
    const builder = await createCutTabBuilder(song);
    const order = [4, 2, 0, 2, 3, 1];
    const cut = await builder.build(order.map((b) => ({ name: `${b}`, startBar: b, endBar: b + 1 })));
    expect(programs(cut.bytes)).toEqual(order.map((b) => before[b]));
  });

  it("doesn't change what it reads", async () => {
    const song = await gp(`\\tempo 120 ${BASS} ${bar(0)} | ${bar(1)}`);
    const before = song.slice();
    const builder = await createCutTabBuilder(song);
    const part = [{ name: "x", startBar: 1, endBar: 2 }];
    const first = await builder.build(part);
    await builder.build([{ name: "y", startBar: 0, endBar: 2 }]);
    const again = await builder.build(part);
    expect(song).toEqual(before);
    expect(barStarts(again)).toEqual(barStarts(first));
    expect(frets(await extractTrackTab(again.bytes, 0))).toEqual([29]);
  });
});

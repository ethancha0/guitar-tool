import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as at from "@coderline/alphatab";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { separateInstruments } from "./channels.mjs";

let dir;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "gp-to-midi-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function readScore(tex) {
  const importer = new at.importer.AlphaTexImporter();
  importer.initFromString(tex, new at.Settings());
  return importer.readScore();
}

/** Run the real script on a tab written in alphaTex. */
function convert(tex) {
  const gp = path.join(dir, "score.gp");
  writeFileSync(gp, new at.exporter.Gp7Exporter().export(readScore(tex), new at.Settings()));
  execFileSync("node", ["align/gp-to-midi.mjs", gp, dir]);
  return {
    ...JSON.parse(readFileSync(path.join(dir, "bars.json"), "utf8")),
    notes: readMidi(readFileSync(path.join(dir, "score.mid"))),
  };
}

/** Every note in a MIDI file: when it starts, and the instrument it is played with. */
function readMidi(file) {
  const division = file.readUInt16BE(12);
  const events = [];
  for (let at = 14; at < file.length; ) {
    const end = at + 8 + file.readUInt32BE(at + 4);
    let p = at + 8;
    let tick = 0;
    let status = 0;
    const varInt = () => {
      let n = 0;
      for (;;) {
        const byte = file[p++];
        n = n * 128 + (byte & 127);
        if (byte < 128) return n;
      }
    };
    while (p < end) {
      tick += varInt();
      if (file[p] >= 128) status = file[p++];
      const kind = status >> 4;
      if (status === 0xff || kind === 15) {
        const type = status === 0xff ? file[p++] : -1;
        const length = varInt();
        if (type === 0x51) events.push({ tick, tempo: file.readUIntBE(p, 3) });
        p += length;
        continue;
      }
      const [a, b] = [file[p], file[p + 1]];
      p += kind === 12 || kind === 13 ? 1 : 2;
      const channel = status & 15;
      if (kind === 12) events.push({ tick, channel, program: a });
      if (kind === 9 && b > 0) events.push({ tick, channel, key: a });
    }
    at = end;
  }
  const programs = new Map();
  const notes = [];
  let [sec, last, tempo] = [0, 0, 500000];
  for (const e of events.sort((x, y) => x.tick - y.tick || ("key" in x) - ("key" in y))) {
    sec += ((e.tick - last) / division) * (tempo / 1e6);
    last = e.tick;
    if (e.tempo) tempo = e.tempo;
    else if ("program" in e) programs.set(e.channel, e.program);
    else notes.push({ sec, key: e.key, plays: e.channel === 9 ? "drums" : programs.get(e.channel) });
  }
  return notes;
}

const near = (actual, expected) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((sec, i) => expect(Math.abs(sec - expected[i])).toBeLessThan(0.001));
};

describe("beats", () => {
  // One tempo was used for the whole bar, so the beats after a change were misplaced.
  it("land on the notes when the tempo changes inside a bar", () => {
    const { beats, notes, bars, endSec } = convert(`\\tempo 120
.
3.3.4 3.3.4 3.3.4{tempo 60} 3.3.4 | 3.3.4 3.3.4 3.3.4 3.3.4 |
3.3.4 3.3.4{tempo 100} 3.3.4 3.3.4{tempo 140} | 3.3.4 3.3.4 3.3.4 3.3.4 |`);
    expect(beats.slice(0, 5)).toEqual([0, 0.5, 1, 2, 3]);
    near(beats, notes.map((n) => n.sec));
    near(bars.map((b) => b.startSec), [0, 3, 7, 7 + 1 + 1.2 + 60 / 140]);
    expect(endSec).toBeGreaterThan(beats.at(-1));
  });

  it("stop where a pickup bar does", () => {
    const { beats, notes } = convert(`\\tempo 120
.
\\ac 3.3.4 | 3.3.4 3.3.4 3.3.4 3.3.4 | 3.3.4 3.3.4 3.3.4 3.3.4 |`);
    near(beats, notes.map((n) => n.sec));
  });
});

/** Tracks numbered the way alphaTab does it: two channels each, drums on 9. */
function band(programs) {
  let next = 0;
  const channel = () => (next === 9 ? (next += 2) - 1 : next++);
  return programs.map((program) => ({
    isPercussion: program === "drums",
    playbackInfo:
      program === "drums"
        ? { program: 0, primaryChannel: 9, secondaryChannel: 9 }
        : { program, primaryChannel: channel(), secondaryChannel: channel() },
  }));
}
const channels = (tracks) => tracks.map((t) => t.playbackInfo.primaryChannel % 16);

describe("separateInstruments", () => {
  it("leaves a tab without a clash as it is", () => {
    const tracks = band([33, 27, 29, "drums"]);
    expect(separateInstruments(tracks)).toBe(false);
    expect(tracks).toEqual(band([33, 27, 29, "drums"]));
  });

  // Track 9 and up shared a channel with an earlier one: another instrument was heard.
  it("gives each of 13 instruments its own channel, and drums theirs", () => {
    const tracks = band([27, 29, 30, "drums", 48, 52, 61, 73, 80, 4, 25, 33, 119]);
    expect(separateInstruments(tracks)).toBe(true);
    expect(new Set(channels(tracks)).size).toBe(13);
    expect(channels(tracks)[3]).toBe(9);
    for (const t of tracks) {
      expect(t.playbackInfo.secondaryChannel).toBe(t.playbackInfo.primaryChannel);
    }
  });

  it("lets only the same instrument share when there are more tracks than channels", () => {
    const programs = [...Array(12).keys()].flatMap((p) => [p + 40, p + 40]);
    programs.push(33, "drums");
    const tracks = band(programs);
    separateInstruments(tracks);
    const plays = new Map();
    channels(tracks).forEach((channel, i) => {
      if (!plays.has(channel)) plays.set(channel, programs[i]);
      expect(plays.get(channel)).toBe(programs[i]);
    });
  });

  it("never puts another instrument on the bass's channel", () => {
    // Two from every family of instruments but the basses, then a bass.
    const others = [...Array(16).keys()].flatMap((f) => (f === 4 ? [] : [f * 8, f * 8 + 1]));
    const tracks = band([...others, 33]);
    separateInstruments(tracks);
    const used = channels(tracks);
    const bass = used.pop();
    expect(used).not.toContain(bass);
    expect([...used, bass]).not.toContain(9);
  });
});

it("plays every track of a big tab with its own instrument", () => {
  const programs = [27, 29, 30, 48, 52, 61, 73, 80, 4, 25, 105, 35];
  const tex = `\\tempo 120\n.\n${programs
    .map((p, i) => `\\track "${i}"\n\\instrument ${p}\n\\tuning (E4 B3 G3)\n${i + 1}.3.1 |`)
    .join("\n")}`;
  const { notes } = convert(tex);
  // The fret says which track a note is from.
  const byKey = [...notes].sort((a, b) => a.key - b.key);
  expect(byKey.map((n) => n.plays)).toEqual(programs);
});

// The rendering's finger bass starts 18 ms late, and took the map of a bass-only tab with it.
it("plays any bass with one that sounds on time, and leaves the rest alone", () => {
  const { notes } = convert(`\\tempo 120
.
\\track "Bass"
\\instrument 33
\\tuning (G2 D2 A1 E1)
1.4.1 | 2.4.1{instrument 36} |
\\track "Guitar"
\\instrument 29
\\tuning (E4 B3 G3)
3.3.1 | 4.3.1 |`);
  expect(notes.sort((a, b) => a.key - b.key).map((n) => n.plays)).toEqual([35, 35, 29, 29]);
});

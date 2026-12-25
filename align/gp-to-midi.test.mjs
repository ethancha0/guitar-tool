import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as at from "@coderline/alphatab";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

/** When every note in a MIDI file starts. */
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
      if (kind === 9 && file[p + 1] > 0) events.push({ tick, key: file[p] });
      p += kind === 12 || kind === 13 ? 1 : 2;
    }
    at = end;
  }
  const notes = [];
  let [sec, last, tempo] = [0, 0, 500000];
  for (const e of events.sort((x, y) => x.tick - y.tick || ("key" in x) - ("key" in y))) {
    sec += ((e.tick - last) / division) * (tempo / 1e6);
    last = e.tick;
    if (e.tempo) tempo = e.tempo;
    else notes.push({ sec, key: e.key });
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

import { describe, expect, it } from "vitest";
import random from "./fixtures/random-note-model.json";
import { NOTE_CLASSES, noteStyle, parseNoteModel } from "./noteModel";

/** The same made-up string as `scripts/bass-model/export.py` writes its answer for. */
function string(sr: number): Float32Array {
  const x = new Float32Array(sr);
  const from = Math.floor(0.3 * 22050) / 22050;
  for (let i = Math.ceil(from * sr); i < sr; i++) {
    const t = i / sr - from;
    let s = 0;
    for (let h = 1; h <= 12; h++) s += Math.sin(2 * Math.PI * 55 * h * t) / h;
    x[i] = 0.3 * Math.exp(-3 * t) * s;
  }
  return x;
}

describe("note model", () => {
  const model = parseNoteModel(random)!;

  // Weights are random: this checks the maths, not what it hears.
  it("gives the same answer as the training code, at any sample rate", () => {
    const python = [0.02868, 0.06209, 0.08869, 0.65429, 0.00567, 0.11206, 0.04851];
    for (const sr of [22050, 44100, 48000]) {
      const got = noteStyle(model, string(sr), sr, Math.floor(0.3 * 22050) / 22050);
      NOTE_CLASSES.forEach((c, i) => expect(Math.abs(got[c] - python[i])).toBeLessThan(0.02));
    }
  });

  it("copes with a note at the very edge of the sound", () => {
    const x = string(48000);
    for (const at of [0, 0.99]) expect(Object.values(noteStyle(model, x, 48000, at)).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });

  it("turns down a file that isn't a whole model", () => {
    expect(parseNoteModel(null)).toBeNull();
    expect(parseNoteModel({ ...random, classes: ["finger"] })).toBeNull();
    expect(parseNoteModel({ ...random, out: random.outBias })).toBeNull();
    expect(parseNoteModel({ ...random, convs: random.convs.slice(1) })).toBeNull();
  });
});

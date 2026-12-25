import { describe, expect, it } from "vitest";
import { encodeWav } from "./wav";

const int24 = (b: Uint8Array, o: number) => ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) << 8) >> 8;

describe("encodeWav", () => {
  it("writes float samples as 24-bit, with the padding byte an odd size needs", () => {
    const w = encodeWav([new Float32Array([0, 1, -1, 0.5, 3])], 48000);
    const dv = new DataView(w.buffer);
    expect(dv.getUint16(34, true)).toBe(24);
    expect(dv.getUint16(32, true)).toBe(3);
    expect(dv.getUint32(28, true)).toBe(144000);
    expect(dv.getUint32(40, true)).toBe(15);
    expect(w.length).toBe(60);
    expect(dv.getUint32(4, true)).toBe(52);
    expect([0, 1, 2, 3, 4].map((i) => int24(w, 44 + i * 3))).toEqual([0, 8388607, -8388607, 4194304, 8388607]);
  });

  it("interleaves two channels", () => {
    const w = encodeWav([new Float32Array([0.5, 0]), new Float32Array([-0.5, 1])], 44100);
    const dv = new DataView(w.buffer);
    expect(dv.getUint16(22, true)).toBe(2);
    expect([0, 1, 2, 3].map((i) => int24(w, 44 + i * 3))).toEqual([4194304, -4194303, 0, 8388607]);
  });

  it("adds far less noise to a quiet take than 16 bits did", () => {
    const x = Float32Array.from({ length: 48000 }, (_, i) => 10 ** (-30 / 20) * Math.sin(i * 0.0107));
    const w = encodeWav([x], 48000);
    const noiseDb = (back: (i: number) => number) =>
      10 * Math.log10(x.reduce((s, v, i) => s + (back(i) - v) ** 2, 0) / x.length);
    expect(noiseDb((i) => int24(w, 44 + i * 3) / 0x7fffff)).toBeLessThan(-140);
    expect(noiseDb((i) => Math.round(x[i] * 32767) / 32767)).toBeGreaterThan(-103);
  });
});

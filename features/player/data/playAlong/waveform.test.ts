import { describe, expect, it } from "vitest";
import { MIN_BAR, waveformPeaks } from "./waveform";

describe("waveformPeaks", () => {
  it("gives one bar per stretch, the loudest at full height", () => {
    const s = new Float32Array(400);
    s[50] = 0.25;
    s[150] = -0.5;
    s[250] = 0.125;
    const bars = waveformPeaks(s, 4);
    expect(bars).toHaveLength(4);
    expect(bars[0]).toBeCloseTo(0.5, 3);
    expect(bars[1]).toBe(1);
    expect(bars[2]).toBeCloseTo(0.25, 3);
    expect(bars[3]).toBe(MIN_BAR);
  });

  it("reads float samples the same way", () => {
    const s = new Float32Array([0, 0.2, 0, 0.4]);
    expect(waveformPeaks(s, 2)).toEqual([0.5, 1]);
  });

  it("draws silence and empty takes at the minimum height", () => {
    expect(waveformPeaks(new Float32Array(100), 3)).toEqual([MIN_BAR, MIN_BAR, MIN_BAR]);
    expect(waveformPeaks(new Float32Array(0), 2)).toEqual([MIN_BAR, MIN_BAR]);
  });

  it("copes with more bars than samples", () => {
    expect(waveformPeaks(new Float32Array([0.5, 1]), 4)).toHaveLength(4);
  });
});

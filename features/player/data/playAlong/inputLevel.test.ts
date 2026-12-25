import { describe, expect, it } from "vitest";
import { AVERAGE, ChannelPicker, isTooLoud, LOUDEST, TOO_LOUD } from "./inputLevel";

const BLOCK = 128 / 48000;
/** Seconds of the same peaks. */
function feed(p: ChannelPicker, peaks: number[], sec: number, hold = false) {
  let c = p.choice;
  for (let t = 0; t < sec; t += BLOCK) c = p.push(peaks, BLOCK, hold);
  return c;
}

describe("ChannelPicker", () => {
  it("follows the input the bass is on", () => {
    expect(feed(new ChannelPicker(), [0.4, 0.001], 0.1)).toBe(0);
    expect(feed(new ChannelPicker(), [0.001, 0.4], 0.1)).toBe(1);
  });
  it("joins two inputs that both have it, and a mic heard on both", () => {
    expect(feed(new ChannelPicker(), [0.4, 0.3], 0.1)).toBe(AVERAGE);
    expect(feed(new ChannelPicker(), [0.2, 0.2], 0.1)).toBe(AVERAGE);
  });
  it("takes a quiet bass, and an input with one channel", () => {
    expect(feed(new ChannelPicker(), [0.0002, 10 ** (-30 / 20)], 0.1)).toBe(1);
    expect(feed(new ChannelPicker(), [0.3], 0.1)).toBe(0);
  });
  it("waits for playing: hum on the empty input decides nothing", () => {
    const p = new ChannelPicker();
    expect(feed(p, [0.0005, 0.005], 5)).toBe(LOUDEST);
    expect(feed(p, [0.3, 0.005], 0.1)).toBe(0);
  });
  it("keeps its choice through silence", () => {
    const p = new ChannelPicker();
    feed(p, [0.3, 0.0001], 0.1);
    expect(feed(p, [0.0001, 0.0001], 60)).toBe(0);
  });
  it("never changes its choice during a take", () => {
    const p = new ChannelPicker();
    feed(p, [0.3, 0.0001], 0.1);
    expect(feed(p, [0.0001, 0.5], 30, true)).toBe(0);
    expect(feed(p, [0.0001, 0.5], 1)).toBe(1);
  });
  it("still makes a first choice when a take starts before any playing", () => {
    expect(feed(new ChannelPicker(), [0.3, 0.0001], 0.1, true)).toBe(0);
  });
  it("notices the cable moved to the other input", () => {
    const p = new ChannelPicker();
    feed(p, [0.3, 0.0001], 0.1);
    expect(feed(p, [0.0001, 0.3], 15)).toBe(1);
  });
});

describe("isTooLoud", () => {
  it("is set by a flattened top, not by loud playing or one stray sample", () => {
    expect(isTooLoud(new Float32Array([0, 0.98, 0.98, 0]))).toBe(false);
    expect(isTooLoud(new Float32Array([0, 1, 0, -1]))).toBe(false);
    expect(isTooLoud(new Float32Array([0, -1, -1, 0]))).toBe(true);
    expect(TOO_LOUD).toBeCloseTo(0.9886, 4);
  });
});

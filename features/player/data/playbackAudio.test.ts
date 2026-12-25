import { afterEach, describe, expect, it, vi } from "vitest";
import { isMp3, toPlaybackAudio, wavBlob } from "./playbackAudio";

const decode = vi.hoisted(() => vi.fn());
vi.mock("./waveform", () => ({ decodeAudio: decode }));

/** Stand-in for a decoded AudioBuffer (node has no Web Audio). */
function pcm(channels: number[][] | Float32Array[], sampleRate = 44_100): AudioBuffer {
  const data = channels.map((c) => Float32Array.from(c));
  return {
    numberOfChannels: data.length,
    length: data[0].length,
    sampleRate,
    duration: data[0].length / sampleRate,
    getChannelData: (c: number) => data[c],
  } as unknown as AudioBuffer;
}

const ID3 = [0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0];
const M4A = [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70];
const file = (bytes: number[], type = "") => new Blob([new Uint8Array(bytes)], { type });

describe("isMp3", () => {
  const head = (...b: number[]) => isMp3(new Uint8Array(b));
  it("knows an mp3 with or without a tag in front", () => {
    expect(head(...ID3)).toBe(true);
    for (const second of [0xfb, 0xfa, 0xf3, 0xf2, 0xe3]) expect(head(0xff, second, 0x90)).toBe(true);
  });
  it("leaves every format alone that jumps exactly", () => {
    expect(head(...M4A)).toBe(false);
    expect(head(0x1a, 0x45, 0xdf, 0xa3)).toBe(false); // webm
    expect(head(0x52, 0x49, 0x46, 0x46)).toBe(false); // wav
    expect(head(0x66, 0x4c, 0x61, 0x43)).toBe(false); // flac
    expect(head(0xff, 0xf1, 0x50)).toBe(false); // raw AAC
    expect(head()).toBe(false);
  });
});

describe("wavBlob", () => {
  const read = async (b: Blob) => new DataView(await b.arrayBuffer());

  it("writes stereo as a browser expects it, left and right in turn", async () => {
    const v = await read(wavBlob(pcm([[0, 0.5, -1], [1, -0.5, 0]], 48_000)));
    const text = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => v.getUint8(o + i)));
    expect([text(0), text(8), text(36)]).toEqual(["RIFF", "WAVE", "data"]);
    expect(v.byteLength).toBe(44 + 3 * 2 * 2);
    expect(v.getUint32(4, true)).toBe(v.byteLength - 8);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48_000);
    expect(v.getUint32(28, true)).toBe(48_000 * 4);
    expect(v.getUint16(32, true)).toBe(4);
    expect(v.getUint32(40, true)).toBe(12);
    const samples = Array.from({ length: 6 }, (_, i) => v.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 32767, 16384, -16383, -32767, 0]);
  });

  it("cuts what an mp3 decodes to over full scale instead of wrapping it round", async () => {
    const v = await read(wavBlob(pcm([[1.57, -1.28]])));
    expect([v.getInt16(44, true), v.getInt16(46, true)]).toEqual([32767, -32767]);
  });

  it("joins a long recording without a seam", async () => {
    const n = (1 << 20) + 3;
    const ramp = Float32Array.from({ length: n }, (_, i) => (i % 1000) / 1000);
    const v = await read(wavBlob(pcm([ramp])));
    expect(v.byteLength).toBe(44 + n * 2);
    for (const i of [0, 999, (1 << 20) - 1, 1 << 20, n - 1]) {
      expect(v.getInt16(44 + i * 2, true)).toBe(Math.round(((i % 1000) / 1000) * 32767));
    }
  });
});

describe("toPlaybackAudio", () => {
  afterEach(() => {
    decode.mockReset();
    vi.restoreAllMocks();
  });

  it("plays an mp3 from a decoded copy, and knows its exact length", async () => {
    decode.mockResolvedValue(pcm([new Float32Array(88_200)]));
    const out = await toPlaybackAudio(file(ID3, "audio/mpeg"));
    expect(out.blob.type).toBe("audio/wav");
    expect(out.blob.size).toBe(44 + 88_200 * 2);
    expect(out.durationSec).toBe(2);
  });

  it("goes by what the file is, not by what it is called", async () => {
    decode.mockResolvedValue(pcm([[0]]));
    expect((await toPlaybackAudio(file(ID3, "audio/mp4"))).blob.type).toBe("audio/wav");
    const m4a = file(M4A, "audio/mpeg");
    expect((await toPlaybackAudio(m4a)).blob).toBe(m4a);
  });

  it("hands anything else back untouched, with a type if it had none", async () => {
    const m4a = file(M4A, "audio/mp4");
    expect(await toPlaybackAudio(m4a)).toEqual({ blob: m4a, durationSec: null });
    expect((await toPlaybackAudio(file(M4A))).blob.type).toBe("audio/mpeg");
    expect(decode).not.toHaveBeenCalled();
  });

  it("still plays an mp3 it can't decode", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    decode.mockRejectedValue(new Error("bad frame"));
    const mp3 = file(ID3, "audio/mpeg");
    expect(await toPlaybackAudio(mp3)).toEqual({ blob: mp3, durationSec: null });
  });

  it("doesn't decode a file too long to hold in memory", async () => {
    const huge = new Blob([new Uint8Array(ID3), new Uint8Array(25_000_000)], { type: "audio/mpeg" });
    expect((await toPlaybackAudio(huge)).blob).toBe(huge);
    expect(decode).not.toHaveBeenCalled();
  });
});

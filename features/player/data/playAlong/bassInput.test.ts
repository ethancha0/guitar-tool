import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nodes: Array<{ port: { onmessage: unknown } }> = [];
const joint = () => ({ connect: (x: unknown) => x, disconnect: () => {}, gain: { value: 1 } });
const ctx = {
  sampleRate: 48000,
  audioWorklet: { addModule: async () => {} },
  resume: async () => {},
  createMediaStreamSource: joint,
  createGain: joint,
  destination: {},
};
vi.mock("@/features/player/data/audioEngine", () => ({ getAudioContext: () => ctx }));
const { BassInput } = await import("./bassInput");

let opened: Array<{ stopped: boolean; ready: () => void }>;
beforeEach(() => {
  opened = [];
  nodes.length = 0;
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null as unknown, postMessage: () => {} };
      constructor() {
        nodes.push(this);
      }
      connect = (x: unknown) => x;
      disconnect = () => {};
    },
  );
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () =>
        new Promise((resolve) => {
          const me = { stopped: false, ready: () => {} };
          const track = { stop: () => (me.stopped = true), getSettings: () => ({}), addEventListener: () => {} };
          me.ready = () => resolve({ getAudioTracks: () => [track], getTracks: () => [track] });
          opened.push(me);
        }),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
const opts = { deviceId: "", channel: "both" as const };

describe("opening the bass input", () => {
  it("opened twice at once, only the newest stream is kept", async () => {
    const input = new BassInput();
    const a = input.start(opts as Parameters<typeof input.start>[0]);
    const b = input.start(opts as Parameters<typeof input.start>[0]);
    opened[1].ready();
    await b;
    opened[0].ready();
    await a;
    expect(opened.map((o) => o.stopped)).toEqual([true, false]);
    expect(nodes).toHaveLength(1);
    expect(input.active).toBe(true);
  });
  it("stopped while opening, nothing is left running", async () => {
    const input = new BassInput();
    const a = input.start(opts as Parameters<typeof input.start>[0]);
    await input.stop();
    opened[0].ready();
    await a;
    expect(opened[0].stopped).toBe(true);
    expect(input.active).toBe(false);
  });
});

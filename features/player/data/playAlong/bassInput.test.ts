import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nodes: Array<{ port: { onmessage: unknown } }> = [];
let told: number[] = [];
const joint = () => ({ connect: (x: unknown) => x, disconnect: () => {}, gain: { value: 1 } });
const ctx = {
  sampleRate: 48000,
  audioWorklet: { addModule: async () => {} },
  resume: async () => {},
  createMediaStreamSource: joint,
  createGain: joint,
  destination: {},
  outputLatency: 0.012,
};
/** Where it isn't (iPhones), the song goes through the context too. */
let settable = true;
vi.mock("@/features/player/data/audioEngine", () => ({ getAudioContext: () => ctx, mediaVolumeIsSettable: () => settable }));
const { BassInput } = await import("./bassInput");

let opened: Array<{ stopped: boolean; ready: () => void }>;
beforeEach(() => {
  opened = [];
  nodes.length = 0;
  told = [];
  settable = true;
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = { onmessage: null as unknown, postMessage: (m: { channel: number }) => void told.push(m.channel) };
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

describe("the delay until it has been measured", () => {
  it("doesn't count Bluetooth's, which holds up the song as well", async () => {
    const input = new BassInput();
    const opening = input.start(opts as Parameters<typeof input.start>[0]);
    opened[0].ready();
    await opening;
    // 10 ms of input where the browser doesn't say.
    ctx.outputLatency = 0.012;
    expect(input.estimatedLatencySec).toBeCloseTo(0.022);
    ctx.outputLatency = 0.22;
    expect(input.estimatedLatencySec).toBeCloseTo(0.04);
    settable = false;
    expect(input.estimatedLatencySec).toBeCloseTo(0.23);
  });
});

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

describe("which input is used", () => {
  async function openAuto() {
    const input = new BassInput();
    const started = input.start({ deviceId: "", channel: "auto" });
    opened[0].ready();
    await started;
    const hear = nodes[0].port.onmessage as (e: { data: unknown }) => void;
    let time = 0;
    const blocks = (peaks: number[], n = 20) => {
      for (let i = 0; i < n; i++, time += 128 / 48000) hear({ data: { time, samples: new Float32Array(128), peaks } });
    };
    return { input, blocks };
  }

  it("finds the bass on input 2, and tells the worklet once", async () => {
    const { blocks } = await openAuto();
    blocks([0.001, 0.002]);
    expect(told).toEqual([-2]);
    blocks([0.001, 0.4]);
    expect(told).toEqual([-2, 1]);
  });
  it("doesn't change it while a take is being kept", async () => {
    const { input, blocks } = await openAuto();
    blocks([0.4, 0.001]);
    let recording = true;
    input.holdChannelWhile(() => recording);
    blocks([0.4, 0.4]);
    expect(told).toEqual([-2, 0]);
    recording = false;
    blocks([0.4, 0.4]);
    expect(told).toEqual([-2, 0, -1]);
  });
  it("says when the input in use is too loud, not the other one", async () => {
    const { input, blocks } = await openAuto();
    blocks([0.4, 0.001]);
    input.holdChannelWhile(() => true);
    blocks([0.4, 1]);
    expect(input.tooLoud).toBe(false);
    blocks([1, 0.001], 1);
    expect(input.tooLoud).toBe(true);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_IDLE_DROP_MS, LiveVoice, type LiveVoiceOptions } from "./liveVoice";

vi.mock("@/features/player/data/playAlong/bassInput", () => ({
  listInputDevices: async () => [
    { deviceId: "bass", label: "Scarlett Solo" },
    { deviceId: "mic", label: "MacBook Pro Microphone" },
  ],
}));

/** A stand-in for the browser and the provider: no network, no sound. */
let sent: Array<Record<string, unknown>>;
let channel: { readyState: string; onmessage: ((m: { data: string }) => void) | null; send: (s: string) => void };
let pc: FakePeer;
let loud: number;
let answers: { post: () => Response; patch: () => Response };
let reports: number[];
let autoStart: boolean;
const speakers: Array<{ volume: number }> = [];

class FakePeer {
  iceGatheringState = "complete";
  connectionState = "new";
  localDescription = { sdp: "v=0 offer" };
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  closed = false;
  constructor() {
    pc = this;
  }
  createDataChannel(label: string) {
    expect(label).toBe("oai-events");
    channel = { readyState: "open", onmessage: null, send: (s) => void sent.push(JSON.parse(s)) };
    return channel;
  }
  addTrack() {}
  addEventListener() {}
  async createOffer() {
    return {};
  }
  async setLocalDescription() {}
  async setRemoteDescription() {
    this.ontrack?.({ streams: [{}], track: {} });
    if (autoStart) event({ type: "session.started" });
  }
  close() {
    this.closed = true;
  }
}
const event = (e: object) => channel.onmessage?.({ data: JSON.stringify(e) });

const micTrack = { stop: vi.fn() };
let getUserMedia: ReturnType<typeof vi.fn>;
let options: LiveVoiceOptions;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  loud = 0;
  reports = [];
  autoStart = true;
  speakers.length = 0;
  answers = {
    post: () => Response.json({ id: "live_1", sdp: "v=0 answer", startSeconds: 15 }),
    patch: () => Response.json({ leftUsd: 20 }),
  };
  getUserMedia = vi.fn(async () => ({ getAudioTracks: () => [micTrack], getTracks: () => [micTrack] }));
  vi.stubGlobal("window", { setInterval, clearInterval, addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("RTCPeerConnection", FakePeer);
  vi.stubGlobal(
    "Audio",
    class {
      volume = 1;
      constructor() {
        speakers.push(this);
      }
      play = async () => {};
    },
  );
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "POST") return answers.post();
    const res = answers.patch();
    if (res.ok) reports.push((JSON.parse(String(init.body)) as { seconds: number }).seconds);
    return res;
  });
  options = {
    audio: {
      createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
      createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: (b: Float32Array) => b.fill(loud) }),
    } as unknown as AudioContext,
    bassId: "bass",
    micId: "",
    personality: "friend",
    context: "",
    onPhrase: vi.fn(),
    onInterim: vi.fn(),
    onSpeaking: vi.fn(),
    onSaid: vi.fn(),
    onCaption: vi.fn(),
    onSpent: vi.fn(),
    onClosed: vi.fn(),
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const ofType = (t: string) => sent.filter((e) => e.type === t);

describe("the live voice", () => {
  it("listens to the talking mic with echo cancellation, never the bass", async () => {
    await LiveVoice.open(options);
    expect(getUserMedia.mock.calls[0][0].audio).toMatchObject({ deviceId: { exact: "mic" }, echoCancellation: true });
  });

  it("says why when it can't start, and lets the mic go", async () => {
    answers.post = () => Response.json({ error: "This month's $30 limit is used up." }, { status: 402 });
    await expect(LiveVoice.open(options)).rejects.toThrow("limit is used up");
    expect(micTrack.stop).toHaveBeenCalled();
    expect(pc.closed).toBe(true);
  });

  it("a connection that dies while opening fails the start, once", async () => {
    autoStart = false;
    const open = LiveVoice.open(options);
    const failed = expect(open).rejects.toThrow("couldn't connect");
    await wait(0);
    pc.connectionState = "failed";
    pc.onconnectionstatechange?.();
    await failed;
    expect(options.onClosed).not.toHaveBeenCalled();
  });

  it("answers a hand-over with its id, and waits until the line was heard", async () => {
    const v = await LiveVoice.open(options);
    event({ type: "session.input_transcript.delta", delta: "teach me slides" });
    event({ type: "session.delegation.created", delegation: { id: "d1" } });
    await wait(800);
    expect(options.onPhrase).toHaveBeenCalledWith({ text: "teach me slides", delegation: "d1", repeat: false });

    v.answer("d1");
    v.feed("Slide from 2 to 4.");
    let heard = false;
    void v.flush().then(() => (heard = true));
    expect(ofType("session.commentary.append")).toEqual([expect.objectContaining({ content: "Slide from 2 to 4.", delegation_id: "d1" })]);
    await wait(500);
    loud = 0.1;
    await wait(1000);
    expect(heard).toBe(false);
    expect(v.speakingRef.current).toBe(true);
    loud = 0;
    await wait(1000);
    expect(heard).toBe(true);
    // The id is used once.
    void v.speak("Clean.");
    expect(ofType("session.commentary.append")[1].delegation_id).toBeNull();
  });

  it("a line it never says is said another way, and the count-in waits for that", async () => {
    let spoken: (() => void) | null = null;
    const say = vi.fn((_text: string) => new Promise<void>((r) => (spoken = r)));
    const v = await LiveVoice.open({ ...options, unsaid: { say, stop: vi.fn() } });
    let heard = false;
    void v.speak("Clean. Again at 75.").then(() => (heard = true));
    // Standby after 20 s without talk: the line is sent, and nothing comes out.
    await wait(4000);
    expect(say).not.toHaveBeenCalled();
    await wait(1500);
    expect(say).toHaveBeenCalledWith("Clean. Again at 75.");
    expect(v.speakingRef.current).toBe(true);
    // If it wakes up late, it isn't heard on top of the other voice.
    expect(speakers[0].volume).toBe(0);
    expect(heard).toBe(false);
    spoken!();
    await wait(100);
    expect(heard).toBe(true);
    expect(v.speakingRef.current).toBe(false);
  });

  it("a line it does say isn't said twice", async () => {
    const say = vi.fn(async () => {});
    const v = await LiveVoice.open({ ...options, unsaid: { say, stop: vi.fn() } });
    void v.speak("Clean.");
    await wait(500);
    loud = 0.1;
    await wait(1000);
    loud = 0;
    await wait(8000);
    expect(say).not.toHaveBeenCalled();
  });

  it("paused by the provider: said the other way at once, and hushing stops it", async () => {
    const stop = vi.fn();
    const say = vi.fn(() => new Promise<void>(() => {}));
    const v = await LiveVoice.open({ ...options, unsaid: { say, stop } });
    event({ type: "session.paused" });
    void v.speak("One note didn't come through.");
    await wait(100);
    expect(say).toHaveBeenCalledWith("One note didn't come through.");
    // It is told what was said, without being asked to say it.
    expect(ofType("session.commentary.append")).toEqual([]);
    expect(ofType("session.thinking.append").at(-1)).toMatchObject({ content: expect.stringContaining("One note didn't come through.") });
    v.hush();
    expect(stop).toHaveBeenCalled();
    // Awake again: back to its own voice.
    event({ type: "session.resumed" });
    void v.speak("Clean.");
    expect(ofType("session.commentary.append")).toHaveLength(1);
  });

  it("an older hand-over is let go when a newer one is answered", async () => {
    const v = await LiveVoice.open(options);
    v.answer("d1");
    v.answer("d2");
    expect(ofType("session.thinking.append")).toEqual([expect.objectContaining({ delegation_id: "d1" })]);
  });

  it("is silent while the click runs, and when playing starts over it", async () => {
    const v = await LiveVoice.open(options);
    v.hold(true);
    loud = 0.1;
    await wait(200);
    expect(speakers[0].volume).toBe(0);
    expect(options.onSpeaking).not.toHaveBeenCalled();
    loud = 0;
    await wait(1000);
    v.hold(false);
    loud = 0.1;
    await wait(200);
    expect(speakers[0].volume).toBe(1);
    v.hush();
    expect(speakers[0].volume).toBe(0);
    expect(v.speakingRef.current).toBe(false);
    loud = 0;
    await wait(1000);
    expect(speakers[0].volume).toBe(1);
  });

  it("tells its own small talk apart from our lines", async () => {
    const v = await LiveVoice.open(options);
    const talk = async (text: string) => {
      loud = 0.1;
      event({ type: "session.output_transcript.delta", delta: text });
      await wait(200);
      loud = 0;
      await wait(1000);
    };
    await talk("A fret is the metal strip.");
    void v.speak("Clean.");
    await talk("Clean.");
    expect(vi.mocked(options.onSaid).mock.calls).toEqual([
      ["A fret is the metal strip.", true],
      ["Clean.", false],
    ]);
  });

  it("reports each second once, then the rest on closing", async () => {
    const v = await LiveVoice.open(options);
    event({ type: "session.usage.updated", usage: { seconds: 60 } });
    await wait(60_100);
    expect(reports).toEqual([45]);
    event({ type: "session.usage.updated", usage: { seconds: 70 } });
    const closed = v.close();
    expect(sent.at(-1)!.type).toBe("session.close");
    event({ type: "session.closed", usage: { seconds: 72 }, reason: "close_requested" });
    await closed;
    expect(reports).toEqual([45, 12]);
    expect(options.onClosed).not.toHaveBeenCalled();
    expect(micTrack.stop).toHaveBeenCalled();
  });

  it("stops at the cap, and when the cost can't be reported", async () => {
    answers.patch = () => Response.json({ leftUsd: 0.01 });
    await LiveVoice.open(options);
    await wait(62_000);
    expect(options.onClosed).toHaveBeenCalledWith("cap");

    vi.mocked(options.onClosed).mockClear();
    answers.patch = () => new Response("", { status: 500 });
    await LiveVoice.open(options);
    await wait(125_000);
    expect(options.onClosed).not.toHaveBeenCalled();
    // Kept awake by talk, so only the failed reports can end it.
    event({ type: "session.input_transcript.delta", delta: "hm" });
    await wait(62_000);
    expect(options.onClosed).toHaveBeenCalledWith("cap");
  });

  it("goes quiet after three minutes without a word", async () => {
    await LiveVoice.open(options);
    await wait(100_000);
    event({ type: "session.input_transcript.delta", delta: "nice" });
    await wait(LIVE_IDLE_DROP_MS - 5000);
    expect(options.onClosed).not.toHaveBeenCalled();
    await wait(10_000);
    expect(options.onClosed).toHaveBeenCalledWith("idle");
    expect(pc.closed).toBe(true);
  });

  it("a dropped connection is reported as lost", async () => {
    await LiveVoice.open(options);
    pc.connectionState = "failed";
    pc.onconnectionstatechange?.();
    await wait(0);
    expect(options.onClosed).toHaveBeenCalledWith("lost");
  });
});

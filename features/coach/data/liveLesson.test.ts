import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "./exercise";
import type { LiveVoiceOptions } from "./liveVoice";
import type { LiveEvent, LiveRequest } from "./protocol";
import { claudeSays, open, sleep, type Lesson } from "./testing/lesson";
import { openWorld, world } from "./testing/world";

/** Live mode in the real session, with a stand-in for the voice itself. */
const live = vi.hoisted(() => ({ o: null as unknown as LiveVoiceOptions, said: [] as string[], settled: [] as string[] }));
vi.mock("react", async () => await import("./testing/miniReact"));
vi.mock("@/features/player/data/audioEngine", async () => {
  const { audioContext } = await import("./testing/world");
  return { getAudioContext: () => audioContext, unlockAudio: () => audioContext, playLikeASong: () => undefined, playsThroughContext: () => false };
});
vi.mock("./coachApi", async () => {
  const { world } = await import("./testing/world");
  return {
    loadUsage: async () => ({ liveAllowed: true, monthUsd: 0, capUsd: 30 }),
    reviewSession: async () => null,
    streamCoach: async (req: LiveRequest, on: (e: LiveEvent) => void, signal?: AbortSignal) => {
      world.asked.push(req);
      await world.claude(req, (e) => void (signal?.aborted || on(e)));
    },
  };
});
vi.mock("./noteModel", async (real) => ({ ...(await real<typeof import("./noteModel")>()), loadNoteModel: async () => null }));
vi.mock("./handTracker", () => ({ captureFrame: () => null, trackHands: () => () => {} }));
vi.mock("./liveVoice", () => {
  class LiveVoice {
    speakingRef = { current: false };
    seconds = 0;
    private text = "";
    static async open(o: LiveVoiceOptions) {
      live.o = o;
      return new LiveVoice();
    }
    feed(t: string) {
      this.text += t;
    }
    async flush() {
      const t = this.text.trim();
      this.text = "";
      if (!t) return;
      live.said.push(t);
      await new Promise((r) => setTimeout(r, 1000));
    }
    speak(t: string) {
      this.feed(t);
      return this.flush();
    }
    settle(id: string) {
      live.settled.push(id);
    }
    hush() {}
    hold() {}
    note() {}
    answer() {}
    async close() {}
  }
  return { LiveVoice, LiveVoiceError: class extends Error {} };
});

const line: Exercise = { label: "Line", bpm: 80, reps: 2, beatsPerBar: 4, notes: [0, 3, 5, 7].map((fret, i) => ({ string: 2, fret, beat: i, beats: 1, technique: "pluck" as const })) };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  openWorld();
  Object.assign(live, { said: [], settled: [] });
});
afterEach(() => vi.useRealTimers());

async function inTheCountIn(): Promise<Lesson> {
  claudeSays("Play this.", { type: "exercise", exercise: line });
  const l = open({ voiceMicId: "mic" });
  await sleep(100);
  void l.coach.start();
  await sleep(100);
  l.coach.goLive();
  for (let t = 0; l.coach.phase !== "countin"; t += 10) {
    if (t > 30_000) throw new Error(`no count-in: ${l.coach.phase}, ${l.coach.voiceMode}`);
    await sleep(10);
  }
  expect(l.coach.voiceMode).toBe("live");
  live.said = [];
  return l;
}

describe("talking in the count-in, live", () => {
  it("something not handed over leaves the count-in alone", async () => {
    const l = await inTheCountIn();
    live.o.onPhrase({ text: "Oh, this is the hard bit", delegation: null, repeat: false });
    await sleep(100);
    expect(l.coach.phase).toBe("countin");
    expect(live.said).toEqual([]);
  });
  it("“okay, let me redo it” counts in again, at once and without Claude", async () => {
    const l = await inTheCountIn();
    await sleep(1500);
    const before = l.coach.beat!;
    live.o.onPhrase({ text: "Okay, let me redo it", delegation: null, repeat: false });
    await sleep(50);
    expect(l.coach.phase).toBe("countin");
    expect(l.coach.beat!).toBeLessThan(before);
    // The voice hands it over a moment later: already done.
    live.o.onPhrase({ text: "Okay, let me redo it", delegation: "d1", repeat: true });
    expect(live.settled).toEqual(["d1"]);
    expect(live.said).toEqual([]);
    expect(world.asked).toHaveLength(1);
  });
  it("a question handed over is still answered, and the count-in comes back", async () => {
    const l = await inTheCountIn();
    claudeSays("Fret three.");
    live.o.onPhrase({ text: "wait which fret is that", delegation: null, repeat: false });
    live.o.onPhrase({ text: "wait which fret is that", delegation: "d2", repeat: true });
    await sleep(2500);
    expect(live.said).toContain("Fret three.");
    await sleep(3000);
    expect(l.coach.phase).toBe("countin");
  });
});

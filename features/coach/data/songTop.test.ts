import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveEvent, LiveRequest } from "./protocol";
import { claudeSays, open, playAlone, say, sleep, take, type Lesson } from "./testing/lesson";
import { openWorld, world } from "./testing/world";

/** The song's recording, with a stand-in for the sound: when it began, and from where. */
const rec = vi.hoisted(() => ({ missing: null as string | null, began: [] as Array<{ startSec: number; ratio: number }>, first: [] as number[] }));
vi.mock("react", async () => await import("./testing/miniReact"));
vi.mock("@/features/player/data/audioEngine", async () => {
  const { audioContext } = await import("./testing/world");
  return { getAudioContext: () => audioContext, unlockAudio: () => audioContext, playLikeASong: () => undefined, playsThroughContext: () => false };
});
vi.mock("./coachApi", async () => {
  const { world } = await import("./testing/world");
  return {
    loadUsage: async () => ({ liveAllowed: false, monthUsd: 0, capUsd: 30 }),
    reviewSession: async () => null,
    streamCoach: async (req: LiveRequest, on: (e: LiveEvent) => void, signal?: AbortSignal) => {
      world.asked.push(req);
      await world.claude(req, (e) => void (signal?.aborted || on(e)));
    },
  };
});
vi.mock("./noteModel", async (real) => ({ ...(await real<typeof import("./noteModel")>()), loadNoteModel: async () => null }));
vi.mock("./handTracker", () => ({ captureFrame: () => null, trackHands: () => () => {} }));
vi.mock("./backing", async (real) => ({
  ...(await real<typeof import("./backing")>()),
  SongBacking: {
    load: async () =>
      rec.missing ?? {
        dispose() {},
        begin(startSec: number, ratio: number) {
          const i = rec.began.push({ startSec, ratio }) - 1;
          return { tick: (t: number) => ((rec.first[i] ??= t), true), stop() {} };
        },
      },
  },
}));

/** Four bars of intro without bass, then eight bars of verse. 100 bpm: a bar is 2.4 s. */
const song = {
  id: "s1",
  title: "Song",
  tab: {
    barCount: 12, stringCount: 4, trackName: "Bass", timeSignatures: [], sections: [{ fromBar: 1, name: "Intro" }, { fromBar: 5, name: "Verse" }],
    notes: Array.from({ length: 32 }, (_, i) => ({ string: 2, fret: [0, 3, 5, 7][i % 4], scoreTime: 9.6 + i * 0.6, scoreDuration: 0.6, technique: "pluck", pos: { bar: 4 + Math.floor(i / 4), voice: 0, beat: i % 4 }, meta: { occurrence: 1, bpm: 100, timeSig: [4, 4], beatInBar: i % 4, durationBeats: 1 } })),
  },
} as unknown as Parameters<Lesson["coach"]["setSong"]>[0];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  openWorld();
  Object.assign(rec, { missing: null, began: [], first: [] });
});
afterEach(() => vi.useRealTimers());

async function songLesson(setup = {}): Promise<Lesson> {
  claudeSays("Good.");
  const l = open(setup);
  await sleep(50);
  l.coach.setMode("tab");
  l.coach.setSong(song);
  await sleep(200);
  void l.coach.start();
  await sleep(3000);
  return l;
}
const countIn = async (l: Lesson) => {
  for (let t = 0; l.coach.phase !== "countin"; t += 10) {
    if (t > 20_000) throw new Error(`no count-in: ${l.coach.phase}, ${l.coach.caption}`);
    await sleep(10);
  }
};
/** Bars from the first sound to their first note. */
const leadOf = async (l: Lesson) => {
  await countIn(l);
  await sleep(100);
  const bars = -l.coach.beat! / 4;
  return Math.floor(bars + 0.05);
};

describe("the song from the top", () => {
  it.each(["play the song from the top", "um play the music so I can hear it better so um also start with the intro I think having a runway"])("“%s” plays the whole intro, without asking Claude", async (words) => {
    const l = await songLesson();
    await say(words);
    expect(await leadOf(l)).toBe(4);
    expect(world.asked).toHaveLength(0);
    expect(l.coach.section).toMatchObject({ fromBar: 5, toBar: 12, speedPercent: 100 });
    expect(rec.began).toEqual([{ startSec: expect.closeTo(9.6, 3), ratio: 1 }]);
    expect(world.said.at(-1)).toMatch(/come in at Verse/);
  });
  it("counts what they play when the bass comes in, and leads in shorter the next time", async () => {
    const l = await songLesson();
    l.coach.fromTop();
    await take(l);
    expect(l.coach.lastTake?.measurements.match?.summary.clean).toBe(true);
    expect(await leadOf(l)).toBe(2);
    await say("from the top");
    await sleep(500);
    expect(await leadOf(l)).toBe(4);
  });
  it("works at the speed they name, and when they start on their own cue", async () => {
    const l = await songLesson({ onCue: true });
    await say("play the song from the top at 75 percent");
    expect(await leadOf(l)).toBe(4);
    expect(l.coach.exercise!.bpm).toBe(75);
  });
  it("says why when there's no recording, and doesn't count in silence", async () => {
    rec.missing = "No recording.";
    const l = await songLesson();
    await say("play the song from the top");
    await sleep(6000);
    expect(world.said.at(-1)).toBe("No recording.");
    expect(l.coach.phase).toBe("listening");
  });
  it("Claude can start it too", async () => {
    const l = await songLesson();
    claudeSays("Here it is.", { type: "music", top: true });
    await say("put on that thing the singer does");
    expect(await leadOf(l)).toBe(4);
  });
  it("the singer in the mic doesn't stop the song", async () => {
    const l = await songLesson({ headphones: false });
    l.coach.fromTop();
    await countIn(l);
    await say("tell me why you had to go");
    expect(l.coach.phase).toBe("countin");
    await say("stop");
    expect(l.coach.phase).toBe("listening");
  });
});

describe("whose move it is", () => {
  it("counts them in after a take they began too early", async () => {
    const l = await songLesson();
    l.coach.answerOpening("focus");
    await countIn(l);
    await take(l);
    for (let t = 0; !l.coach.countInComing && t < 10_000; t += 10) await sleep(10);
    expect(l.coach.countInComing).toBe(true);
    claudeSays("Steadier.");
    const takes = world.asked.length;
    await playAlone(l, l.coach.exercise!);
    await sleep(3000);
    expect(world.asked.length + world.said.length).toBeGreaterThan(takes);
    await countIn(l);
    expect(l.coach.countInComing).toBe(false);
  });
});

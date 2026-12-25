import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "./exercise";
import type { SongPlan } from "./songPlan";
import { claudeIsDown, claudeSays, lesson, open, playAlone, right, say, sleep, take, whenSaying, wrongAt, type Lesson } from "./testing/lesson";
import { openWorld, world } from "./testing/world";
import type { LiveEvent, LiveRequest } from "./protocol";

vi.mock("react", async () => await import("./testing/miniReact"));
vi.mock("@/features/player/data/audioEngine", async () => {
  const { audioContext } = await import("./testing/world");
  return { getAudioContext: () => audioContext, unlockAudio: () => audioContext, playLikeASong: () => undefined, playsThroughContext: () => false };
});
vi.mock("./coachApi", async () => {
  const { world } = await import("./testing/world");
  return {
    loadUsage: async () => null,
    reviewSession: async () => null,
    streamCoach: async (req: LiveRequest, on: (e: LiveEvent) => void, signal?: AbortSignal, closed?: () => void) => {
      world.asked.push(req);
      await world.claude(req, (e) => void (signal?.aborted || on(e)));
      closed?.();
    },
  };
});
const run = vi.hoisted(() => ({ began: [] as Array<{ startSec: number; ratio: number }>, stopped: 0, heard: 0, why: null as string | null }));
vi.mock("./backing", async (real) => ({
  ...(await real<typeof import("./backing")>()),
  CLICK_UNDER_MUSIC: 0.35,
  SongBacking: {
    load: async () =>
      run.why ?? {
        begin: (startSec: number, ratio: number) => {
          run.began.push({ startSec, ratio });
          return { tick: (t: number) => t >= 0 && !!++run.heard, stop: () => void run.stopped++ };
        },
        dispose() {},
      },
  },
}));
vi.mock("./noteModel", async (real) => ({ ...(await real<typeof import("./noteModel")>()), loadNoteModel: async () => null }));
vi.mock("./handTracker", () => ({
  captureFrame: () => "data:x",
  trackHands: (_: unknown, on: (h: unknown) => void) => {
    const id = setInterval(() => on({ at: performance.now(), hands: [{ points: Array.from({ length: 21 }, () => ({ x: 1, y: 1, z: 0 })), score: 1 }], width: 640, height: 480 }), 66);
    return () => clearInterval(id);
  },
}));

const line: Exercise = {
  label: "Line",
  bpm: 80,
  reps: 2,
  beatsPerBar: 4,
  notes: [0, 3, 5, 2, 0, 3, 5, 7].map((fret, i) => ({ string: 2, fret, beat: i / 2, beats: 0.5, technique: "pluck" as const })),
};
const isLoop = (ex: Exercise | null) => /^Hard notes/.test(ex?.label ?? "");
const said = () => world.said.join(" ");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  openWorld();
  Object.assign(run, { began: [], stopped: 0, heard: 0, why: null });
});
afterEach(() => vi.useRealTimers());

/** The same wrong note twice: the coach announces the loop. */
async function intoTheLoop(l: Lesson) {
  await take(l, wrongAt(4));
  await take(l, wrongAt(4));
}

describe("a mistake that comes back", () => {
  it("is looped, slower, and a clean loop leads back to the whole thing", async () => {
    const l = await lesson(line);
    await intoTheLoop(l);
    const loop = await take(l);
    expect(isLoop(loop)).toBe(true);
    expect(loop!.bpm).toBe(70);
    expect(await take(l)).toMatchObject({ label: "Line", bpm: 80 });
    // Said by the browser: Claude only opened the lesson.
    expect(world.asked).toHaveLength(1);
  });
  it.each([["one-word mode", true], ["Claude being down", false]])("doesn't keep them in the loop for ever with %s", async (_, verdictOnly) => {
    const l = await lesson(line, { verdictOnly });
    if (!verdictOnly) claudeIsDown();
    await intoTheLoop(l);
    const played: Array<Exercise | null> = [];
    for (let i = 0; i < 4; i++) played.push(await take(l, wrongAt(1)));
    expect(played.map(isLoop)).toEqual([true, true, true, false]);
    expect(played[3]).toMatchObject({ label: "Line", bpm: 70 });
  });
  it("still gets its loop, and the way back, when the coach would look at their hands", async () => {
    const l = await lesson(line, {}, true);
    // Every fourth take in quiet mode is a look, starting with the first: 0 is a look, 4 would be the second mistake.
    claudeSays("Fine.", { type: "exercise", exercise: line });
    await take(l);
    await take(l);
    claudeSays("Nice hands.", { type: "exercise", exercise: line });
    await take(l);
    await intoTheLoop(l);
    expect(isLoop(await take(l))).toBe(true);
    expect((await take(l))?.label).toBe("Line");
  });
  it("puts the whole exercise back when the lesson ends in the loop", async () => {
    const l = await lesson(line);
    await intoTheLoop(l);
    await sleep(4000);
    void l.coach.end();
    await sleep(8000);
    expect(l.coach.phase).toBe("off");
    expect(l.coach.exercise?.label).toBe("Line");
  });
});

describe("cutting the coach off", () => {
  it.each(["again please", "show me"])("%s: the next click has the new speed all the same", async (words) => {
    const l = await lesson(line);
    await take(l);
    await whenSaying(/^Clean/);
    await say(words);
    expect((await take(l))?.bpm).toBe(85);
  });
  it("a question about a verdict that slowed them down keeps it slower", async () => {
    const l = await lesson(line);
    await take(l, (e) => (e.index % 2 ? { midi: e.midi + 1 } : {}));
    await whenSaying(/./);
    claudeSays("The second one.");
    await say("which fret was that");
    expect((await take(l))?.bpm).toBeLessThan(80);
  });
  it("a new speed doesn't bring the example back", async () => {
    const l = await lesson(line);
    await take(l);
    const shown = world.shown;
    await take(l);
    await take(l);
    expect(world.shown).toBe(shown);
  });
  it("in one-word mode doesn't lose the next speed either", async () => {
    const l = await lesson(line, { verdictOnly: true });
    await take(l);
    await sleep(100);
    l.coach.again();
    expect((await take(l))?.bpm).toBe(85);
  });
  it("by playing the old line again isn't an attempt at the loop they haven't seen", async () => {
    const l = await lesson(line);
    await intoTheLoop(l);
    await whenSaying(/loop|Only that bit/);
    await playAlone(l, line);
    expect(isLoop(await take(l))).toBe(true);
    // Nobody judged it: Claude only opened the lesson.
    expect(world.asked).toHaveLength(1);
  });
});

describe("without the click", () => {
  const long: Exercise = { ...line, label: "Whole", bpm: 60, reps: 1, notes: [0, 3, 5, 7].map((fret, i) => ({ string: 2, fret, beat: i * 4, beats: 4, technique: "pluck" as const })) };
  it("a little noodling over the coach doesn't hold up the count-in", async () => {
    const l = await lesson(long);
    await take(l);
    await whenSaying(/^Clean/);
    for (const midi of [40, 41, 43]) {
      l.bass.pluck(midi, 100);
      await sleep(150);
    }
    const from = performance.now();
    for (let t = 0; l.coach.phase !== "countin" && t < 20_000; t += 10) await sleep(10);
    expect(performance.now() - from).toBeLessThan(4000);
  });
});

describe("starting on their own cue", () => {
  it("never counts in by itself: playing is the start, and the lesson goes on from there", async () => {
    const l = await lesson(line, { onCue: true });
    await sleep(20_000);
    expect(l.coach.phase).toBe("listening");
    await playAlone(l, line);
    await sleep(6000);
    expect(said()).toMatch(/Clean\./);
    // Judged here, at their own tempo: no wait for Claude, no new speed, and it waits again.
    expect(world.asked).toHaveLength(1);
    expect(l.coach.exercise?.bpm).toBe(80);
    expect(await take(l, right, 10_000)).toBeNull();
    await say("go");
    expect(l.coach.phase).toBe("countin");
  });
  it("can be asked for out loud, and taken back", async () => {
    const l = await lesson(line);
    await say("let me start on my own");
    await sleep(15_000);
    expect(l.coach).toMatchObject({ phase: "listening", onCue: true });
    await say("count me in every time");
    expect((await take(l))?.label).toBe("Line");
  });
});

describe("the count-in", () => {
  const countInOf = async (l: Lesson) => {
    while (l.coach.phase !== "countin") await sleep(10);
    const from = performance.now();
    while (l.coach.phase === "countin") await sleep(4);
    return performance.now() - from;
  };
  it.each([["on time", 0, 1], ["missed", null, 2]])("after a first note that was %s", async (_, ms, bars) => {
    const l = await lesson(line);
    await take(l, (e) => (e.index === 0 && e.rep === 0 && ms === null ? null : {}));
    expect(Math.round((await countInOf(l)) / ((4 * 60_000) / l.coach.exercise!.bpm))).toBe(bars);
  });
});

describe("a song", () => {
  const song = {
    id: "s1",
    title: "Song",
    tab: {
      barCount: 4, stringCount: 4, trackName: "Bass", timeSignatures: [], sections: [{ fromBar: 1, name: "Intro" }, { fromBar: 3, name: "Verse" }],
      notes: Array.from({ length: 32 }, (_, i) => ({ string: 2, fret: line.notes[i % 8].fret + (i >= 16 ? 1 : 0), scoreTime: i * 0.3, scoreDuration: 0.3, technique: "pluck", pos: { bar: Math.floor(i / 8), voice: 0, beat: i % 8 }, meta: { occurrence: 1, bpm: 100, timeSig: [4, 4], beatInBar: (i % 8) / 2, durationBeats: 0.5 } })),
    },
  } as unknown as Parameters<Lesson["coach"]["setSong"]>[0];
  async function songLesson(camera = false) {
    const l = open({}, camera);
    await sleep(50);
    l.coach.setMode("tab");
    l.coach.setSong(song);
    await sleep(200);
    l.coach.plan!.update((p: SongPlan) => ({ ...p, goal: { parts: [1], speed: 100, by: "2099-02-01", setOn: "2026-12-24", had: 0 } }));
    await sleep(50);
    void l.coach.start();
    await sleep(100);
    return l;
  }
  it.each([false, true])("comes back to its bars after the loop, and they count (camera %s)", async (camera) => {
    claudeSays("Good.");
    const l = await songLesson(camera);
    let whole: Exercise | null = null;
    if (camera) {
      claudeSays("Nice hands.", { type: "section", section: { fromBar: 1, toBar: 2, speedPercent: 60 } });
      await take(l);
    }
    whole = await take(l, wrongAt(4));
    const bars = l.coach.section;
    await take(l, wrongAt(4));
    // With the camera this is where the fourth take, the next look at their hands, would fall.
    if (camera) expect(isLoop(await take(l, wrongAt(1)))).toBe(true);
    claudeSays("That's right now.");
    expect(isLoop(await take(l, right))).toBe(true);
    expect((await take(l))?.label).toBe(whole!.label);
    expect(l.coach.section).toEqual(bars);
    expect(Object.keys(l.coach.plan!.now().plan.bars).length).toBeGreaterThan(0);
  });
  it("a part and a speed start at once, without Claude", async () => {
    const l = await songLesson();
    await say("can we do the verse at seventy-five percent speed");
    await sleep(200);
    expect(l.coach.section).toMatchObject({ fromBar: 3, toBar: 4, speedPercent: 75 });
    expect(world.asked).toHaveLength(0);
    expect((await take(l))?.bpm).toBe(75);
  });
  it("says and shows what passing takes, once", async () => {
    const l = await songLesson();
    expect(l.coach.goal).toMatchObject({ what: "Intro", dots: null });
    expect(l.coach.goal!.how).toMatch(/goal 100/);
    await take(l);
    await take(l);
    expect(said().match(/Every clean take/g)).toHaveLength(1);
  });
  it("plays its recording from the section's first bar, at the click's speed", async () => {
    const l = await songLesson();
    await say("can we do the verse at 50 percent with the music");
    await sleep(100);
    expect(l.coach.music).toBe(true);
    await take(l);
    expect(run.began).toHaveLength(1);
    expect(run.began[0].startSec).toBeCloseTo(4.8);
    expect(run.began[0].ratio).toBeCloseTo(0.5);
    expect([run.heard > 0, run.stopped]).toEqual([true, 1]);
    await say("turn off the music");
    await take(l);
    expect(run.began).toHaveLength(1);
  });
  it("says why there's no music, and the lesson goes on with the click", async () => {
    run.why = "This song has no recording here, so there's no music to play.";
    const l = await songLesson();
    await say("bring in the music");
    await sleep(300);
    expect(said()).toMatch(/no recording/);
    expect(l.coach.musicNote).toBe(run.why);
    expect(await take(l)).not.toBeNull();
  });
});

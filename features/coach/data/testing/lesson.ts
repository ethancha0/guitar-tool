/**
 * A whole lesson without a browser: the real `useCoachSession` and `useVoice`, with a pretend
 * page, clock, speaker, microphone, bass and Claude around them. Only for tests. It shows what is
 * said, counted in and asked, in order. It says nothing about sound, latency or a real mic.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { vi } from "vitest";
import { DEFAULT_SETUP, type CoachSetup } from "../coachStore";
import { expandExercise, type Exercise, type ExpectedNote } from "../exercise";
import type { LiveEvent, LiveRequest } from "../protocol";
import { useCoachSession } from "../useCoachSession";
import { Host } from "./miniReact";
import { world } from "./world";

export const sleep = (ms: number) => vi.advanceTimersByTimeAsync(ms);

class Bass {
  deviceId = "bass";
  level = 0;
  private readonly heard: Record<string, Set<(x: any) => void>> = { samples: new Set(), pluck: new Set(), unclear: new Set(), onset: new Set() };
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private on(what: string, f: (x: any) => void) {
    this.heard[what].add(f);
    return () => void this.heard[what].delete(f);
  }
  onSamples = (f: (x: any) => void) => this.on("samples", f);
  onPluck = (f: (x: any) => void) => this.on("pluck", f);
  onUnclear = (f: (x: any) => void) => this.on("unclear", f);
  onOnset = (f: (x: any) => void) => this.on("onset", f);
  /** `null`: a sound nobody could name. */
  pluck(midi: number | null, ringMs = 300) {
    const time = performance.now() / 1000;
    this.level = 0.5;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => (this.level = 0), ringMs);
    this.heard.onset.forEach((f) => f(time));
    setTimeout(() => (midi === null ? this.heard.unclear.forEach((f) => f(time)) : this.heard.pluck.forEach((f) => f({ time, midi, cents: 0, kind: "pluck" }))), 30);
  }
}

export interface Lesson {
  coach: ReturnType<typeof useCoachSession>;
  bass: Bass;
}

export function open(setup: Partial<CoachSetup> = {}, camera = false): Lesson {
  const bass = new Bass();
  const video = camera ? { videoWidth: 640, videoHeight: 480 } : null;
  const deps: any = { input: bass, inputLive: true, latencySec: () => 0, setup: { ...DEFAULT_SETUP, level: "some", ...setup }, video: () => video, cameraLive: camera };
  const host = new Host(() => useCoachSession(deps));
  return { bass, get coach() { return host.result; } };
}

/** What Claude says next, and does. */
export const claudeSays = (say: string, ...events: LiveEvent[]) => {
  world.claude = async (_: LiveRequest, on: (e: LiveEvent) => void) => {
    await new Promise((r) => setTimeout(r, 800));
    [{ type: "text", delta: say } as const, { type: "text_end" } as const, ...events, { type: "done", model: "x", costUsd: 0 } as const].forEach(on);
  };
};
export const claudeIsDown = () => {
  world.claude = async (_: LiveRequest, on: (e: LiveEvent) => void) => on({ type: "error", message: "down" });
};

/** A lesson that opens with this exercise. */
export async function lesson(ex: Exercise, setup: Partial<CoachSetup> = {}, camera = false): Promise<Lesson> {
  claudeSays("Play this.", { type: "exercise", exercise: ex });
  const l = open(setup, camera);
  await sleep(100);
  void l.coach.start();
  await sleep(100);
  return l;
}

type How = (e: ExpectedNote) => { midi?: number; ms?: number } | null;
export const right: How = () => ({});
export const wrongAt = (index: number): How => (e) => (e.index === index ? { midi: e.midi + 1 } : {});

/** Waits for the next count-in and plays what it counts in. Null when none comes. */
export async function take(l: Lesson, how: How = right, maxWaitMs = 30_000): Promise<Exercise | null> {
  for (let t = 0; l.coach.phase !== "countin"; t += 10) {
    if (t > maxWaitMs) return null;
    await sleep(10);
  }
  const ex = l.coach.exercise!;
  while (l.coach.phase === "countin") await sleep(4);
  const from = performance.now();
  for (const e of expandExercise(ex)) {
    const h = how(e);
    if (!h) continue;
    const at = from + e.timeMs + (h.ms ?? 0);
    if (at > performance.now()) await sleep(at - performance.now());
    if (l.coach.phase !== "playing") break;
    l.bass.pluck(h.midi ?? e.midi, Math.min(e.lengthMs, 400));
  }
  while (l.coach.phase === "playing") await sleep(10);
  return ex;
}

/** Plays `ex` from now, with no click. */
export async function playAlone(l: Lesson, ex: Exercise): Promise<void> {
  const from = performance.now();
  for (const e of expandExercise(ex)) {
    const at = from + e.timeMs;
    if (at > performance.now()) await sleep(at - performance.now());
    l.bass.pluck(e.midi, 250);
  }
}

/** The player talks. */
export async function say(words: string): Promise<void> {
  world.ears?.hear(words, false);
  await sleep(250);
  world.ears?.hear(words, true);
  await sleep(10);
}

/** Lets the coach get this far into what it's saying. */
export async function whenSaying(words: RegExp): Promise<void> {
  for (let t = 0; !words.test(world.said.at(-1) ?? ""); t += 10) {
    if (t > 60_000) throw new Error(`It never said ${words}. Said: ${world.said.join(" | ")}`);
    await sleep(10);
  }
  await sleep(300);
}

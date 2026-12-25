"use client";

/**
 * Makes a song's versions in the background: reads the bass part, asks the
 * server for one passage after another, and puts the answers together.
 *
 * It goes on while the player moves around the app. A reload stops it, but
 * finished passages are kept, so trying again only pays for the rest.
 */

import { useSyncExternalStore } from "react";
import { getImportedSong } from "@/features/library/data/songStore";
import { partKey, type Bar, type BassPart, type Level, type SongVersions } from "./bars";
import { ruleEasy, settleVersion } from "./easyRules";
import { isVersionsReply, type VersionsFailure, type VersionsReply, type VersionsRequest } from "./protocol";
import type { SongBass } from "./parts";
import { rateOriginal, tidyVersion } from "./rules";
import { planSections, slicePart, type Section } from "./sections";
import { loadDrafts, loadVersions, saveDrafts, saveVersions, type Drafts } from "./versionStore";

/** Passages asked for at the same time. */
const AT_ONCE = 4;
/** How long to wait when Claude says there were too many requests, and how often. */
const LIMITED_WAIT_MS = 45_000;
const LIMITED_TRIES = 4;
/** A passage shorter than this is not cut in two when it takes too long. */
const SPLIT_FROM_BARS = 8;

export type JobFailure = VersionsFailure | "offline";

/** After one of these, asking for the next passage would end the same way. */
const FINAL: ReadonlySet<JobFailure> = new Set<JobFailure>(["no_key", "signed_out", "limit", "offline"]);

export interface VersionsJob {
  state: "running" | "failed";
  levels: Level[];
  /** Passages finished, and in all. Zero in all while the tab is being read. */
  done: number;
  total: number;
  usd: number;
  reason?: JobFailure;
}

/** The song a job works on. */
export interface VersionsSong {
  id: string;
  title: string | null;
  artist: string | null;
}

const jobs = new Map<string, VersionsJob>();
const stops = new Map<string, AbortController>();
const listeners = new Set<() => void>();

function setJob(songId: string, job: VersionsJob | null): void {
  if (job) jobs.set(songId, job);
  else jobs.delete(songId);
  listeners.forEach((l) => l());
}

/** Which passage of which tab a draft is for. */
const draftId = (key: string, { from, to }: Section, levels: Level[]) => `${key}|${from}-${to}|${levels.join()}`;

type Failure = { reason: JobFailure; usd: number };

async function askServer(body: VersionsRequest, signal: AbortSignal): Promise<VersionsReply | Failure> {
  let res: Response;
  let answer: unknown;
  try {
    res = await fetch("/api/versions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    answer = await res.json().catch((err) => {
      // Cut off on the way here, not an error page.
      if (!(err instanceof SyntaxError)) throw err;
      return null;
    });
  } catch {
    return { reason: "offline", usd: 0 };
  }
  if (isVersionsReply(answer, body.levels, body.part.bars.length)) return answer;
  const { reason, usd } = (answer ?? {}) as Partial<Failure>;
  return { reason: reason ?? (res.status === 504 ? "timeout" : "failed"), usd: usd ?? 0 };
}

type Range = Pick<Section, "from" | "to">;

/**
 * Asks for one passage, and for its two halves when the whole takes Claude too
 * long: asking for the same again would only run out of time again.
 */
async function askPassage(
  request: (range: Range) => VersionsRequest,
  { from, to }: Range,
  signal: AbortSignal,
): Promise<VersionsReply | Failure> {
  const whole = await askServer(request({ from, to }), signal);
  if (!("reason" in whole) || whole.reason !== "timeout" || to - from < SPLIT_FROM_BARS) return whole;
  const middle = from + Math.ceil((to - from) / 8) * 4;
  const halves = await Promise.all([
    askServer(request({ from, to: middle }), signal),
    askServer(request({ from: middle, to }), signal),
  ]);
  const [first, second] = halves;
  const usd = whole.usd + first.usd + second.usd;
  if ("reason" in first) return { ...first, usd };
  if ("reason" in second) return { ...second, usd };
  const reply: VersionsReply = { levels: {}, replaced: {}, usd };
  for (const level of Object.keys(first.levels) as Level[]) {
    reply.levels[level] = [...first.levels[level]!, ...second.levels[level]!];
    const later = (second.replaced[level] ?? []).map((k) => k + middle - from);
    reply.replaced[level] = [...(first.replaced[level] ?? []), ...later];
  }
  return reply;
}

/** The passages put together again as whole versions of the song. */
export function assemble(
  part: BassPart,
  sections: Section[],
  replies: VersionsReply[],
  levels: Level[],
): Pick<SongVersions, "levels" | "replaced"> {
  const easy = ruleEasy(part);
  const made: Pick<SongVersions, "levels" | "replaced"> = { levels: {}, replaced: {} };
  for (const level of levels) {
    const bars: Bar[] = part.bars.map(() => []);
    const replaced = new Set<number>();
    sections.forEach(({ from }, i) => {
      replies[i].levels[level]?.forEach((bar, k) => (bars[from + k] = bar));
      replies[i].replaced[level]?.forEach((k) => replaced.add(from + k));
    });
    // Each passage was checked on its own, so the joins between them were not.
    const settled = settleVersion(level, tidyVersion(bars, part), part, easy);
    settled.replaced.forEach((bar) => replaced.add(bar));
    made.levels[level] = settled.bars;
    if (replaced.size) made.replaced[level] = [...replaced].sort((a, b) => a - b).map((bar) => bar + 1);
  }
  return made;
}

/** Saves new versions over the old ones, keeping the levels that were not made again. */
async function keep(
  song: VersionsSong,
  { track, part }: SongBass,
  made: Pick<SongVersions, "levels" | "replaced">,
  usd: number | null,
): Promise<void> {
  const key = partKey(part);
  const before = await loadVersions(song.id);
  const old = before?.part === key && before.track === track ? before : null;
  const replaced = { ...old?.replaced };
  for (const level of Object.keys(made.levels) as Level[]) delete replaced[level];
  const levels = { ...old?.levels, ...made.levels };
  const spent = old?.usd ?? null;
  await saveVersions(
    song.id,
    { v: 1, madeAt: Date.now(), track, part: key, levels, replaced: { ...replaced, ...made.replaced }, usd: usd === null ? spent : (spent ?? 0) + usd },
    Boolean(getImportedSong(song.id)?.persisted),
  );
}

/** Has Claude write these versions of a song. Does nothing while the song has a job already. */
export async function makeVersions(song: VersionsSong, bass: SongBass, levels: Level[]): Promise<void> {
  if (jobs.get(song.id)?.state === "running" || !levels.length) return;
  const stop = new AbortController();
  stops.set(song.id, stop);
  setJob(song.id, { state: "running", levels, done: 0, total: 0, usd: 0 });
  try {
    await runJob(song, bass, levels, stop.signal);
  } catch (err) {
    console.error("[versions] the job failed", err);
    if (!stop.signal.aborted) setJob(song.id, { ...jobs.get(song.id)!, state: "failed", reason: "failed" });
  }
}

/** Stops a running job. The passages it finished are kept for the next try. */
export function stopVersionsJob(songId: string): void {
  stops.get(songId)?.abort();
  setJob(songId, null);
}

async function runJob(song: VersionsSong, bass: SongBass, levels: Level[], signal: AbortSignal): Promise<void> {
  const { part } = bass;
  const key = partKey(part);
  const sections = planSections(part);
  const wanted = sections.filter((s) => s.same === null);
  const drafts: Drafts = await loadDrafts(song.id);
  const queue = wanted.filter((s) => !drafts[draftId(key, s, levels)]);
  const tries = new Map<Section, number>();
  const rated = rateOriginal(part);

  let wasted = 0;
  let missed: JobFailure | undefined;
  const report = (state: VersionsJob["state"] = "running") => {
    const done = wanted.flatMap((s) => drafts[draftId(key, s, levels)] ?? []);
    const usd = done.reduce((sum, reply) => sum + reply.usd, wasted);
    if (signal.aborted) return usd;
    setJob(song.id, { state, levels, done: done.length, total: wanted.length, usd, reason: missed });
    return usd;
  };
  report();

  const request = (range: Range): VersionsRequest => ({
    title: song.title,
    artist: song.artist,
    part: slicePart(part, range),
    from: range.from + 1,
    total: part.bars.length,
    levels,
    rated,
  });
  const work = async () => {
    for (let section = queue.shift(); section && !signal.aborted; section = queue.shift()) {
      const answer = await askPassage(request, section, signal);
      if ("levels" in answer) {
        drafts[draftId(key, section, levels)] = answer;
        await saveDrafts(song.id, drafts);
        report();
        continue;
      }
      wasted += answer.usd;
      const tried = (tries.get(section) ?? 0) + 1;
      tries.set(section, tried);
      if (answer.reason === "rate_limited" && tried < LIMITED_TRIES) {
        await new Promise((resolve) => setTimeout(resolve, LIMITED_WAIT_MS));
        queue.push(section);
        continue;
      }
      missed = answer.reason;
      if (FINAL.has(answer.reason)) queue.length = 0;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (signal.aborted) return;

  const replies = sections.map((s) => drafts[draftId(key, s.same === null ? s : sections[s.same], levels)]);
  if (replies.some((reply) => !reply)) {
    missed ??= "failed";
    report("failed");
    return;
  }
  missed = undefined;
  await keep(song, bass, assemble(part, sections, replies, levels), report());
  await saveDrafts(song.id, null);
  setJob(song.id, null);
}

/** The free Easy version, made by rule on this device. */
export async function makeSimpleEasy(song: VersionsSong, bass: SongBass): Promise<void> {
  await keep(song, bass, { levels: { easy: ruleEasy(bass.part) }, replaced: {} }, null);
}

/**
 * What making versions costs, in dollars, from low to high. How much is written
 * is known well; how much Claude thinks first is a guess until real requests
 * have been counted.
 */
export function estimateUsd(part: BassPart, levels: Level[]): [low: number, high: number] {
  const bars = planSections(part).reduce((sum, { from, to, same }) => (same === null ? sum + to - from : sum), 0);
  const written = bars * levels.reduce((sum, level) => sum + TOKENS_PER_BAR[level], 0);
  const usd = (written * USD_PER_MILLION) / 1e6;
  return [usd * 1.5, usd * 4];
}

const TOKENS_PER_BAR: Record<Level, number> = { easy: 58, medium: 80, hard: 113, solo: 89 };
const USD_PER_MILLION = 20;

// --- React binding -------------------------------------------------------------

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/** The song's job, while it runs or after it failed. */
export function useVersionsJob(songId: string): VersionsJob | undefined {
  return useSyncExternalStore(
    subscribe,
    () => jobs.get(songId),
    () => undefined,
  );
}

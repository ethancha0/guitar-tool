"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { PanelSection } from "@/components/ui/PanelSection";
import { cn } from "@/lib/cn";
import { LEVELS, LEVEL_NAMES, type Level, type SongVersions } from "../data/bars";
import { levelOfPart, partOfLevel, type SongBass } from "../data/parts";
import { levelsFor, rateOriginal } from "../data/rules";
import {
  estimateUsd,
  makeSimpleEasy,
  makeVersions,
  stopVersionsJob,
  useVersionsJob,
  type JobFailure,
  type VersionsJob,
  type VersionsSong,
} from "../data/versionsJob";

const FAILURES: Record<JobFailure, string> = {
  no_key: "Claude isn’t set up on this server, so only a simple Easy can be made.",
  signed_out: "Sign in to have Claude write versions.",
  limit: "This month’s limit for Claude is used up.",
  timeout: "Claude took too long to answer.",
  rate_limited: "Claude is too busy right now. Try again in a few minutes.",
  refusal: "Claude declined to write versions of this song.",
  failed: "Something went wrong while making the versions.",
  offline: "The server can’t be reached. Check your connection.",
};

/** Easier and harder versions of the song's bass: pick one, or have them made. */
export function VersionsPanel({
  song,
  bass,
  versions,
  shownPart,
  onShow,
  onClose,
}: {
  song: VersionsSong;
  /** The bass that versions are made from, or null when the tab has none. */
  bass: SongBass | null;
  /** The versions the song has. Null when none fit this tab. */
  versions: SongVersions | null;
  shownPart: number;
  onShow: (part: number) => void;
  onClose: () => void;
}) {
  const job = useVersionsJob(song.id);
  const shownLevel = levelOfPart(shownPart);

  if (!bass) {
    return (
      <Panel title="Versions" onClose={onClose}>
        <PanelSection title="No bass found">
          <p className="text-sm text-ink-muted">
            This tab has no bass part to make easier or harder versions of.
          </p>
        </PanelSection>
      </Panel>
    );
  }

  const own = rateOriginal(bass.part);
  const wanted = levelsFor(bass.part);
  const made = LEVELS.filter((level) => versions?.levels[level]);
  // Claude has written these; before that there is at most the simple Easy.
  const written = versions !== null && versions.usd !== null;
  const again = shownLevel && made.includes(shownLevel) ? [shownLevel] : wanted;
  const kept = shownLevel ? (versions?.replaced[shownLevel] ?? []) : [];

  return (
    <Panel title="Versions" onClose={onClose}>
      {made.length > 0 && (
        <PanelSection
          title="Version shown"
          footer={
            kept.length > 0
              ? `${sayBars(kept)} of ${LEVEL_NAMES[shownLevel!]} didn’t pass the checks, so ${kept.length === 1 ? "a plainer bar stands" : "plainer bars stand"} in.`
              : undefined
          }
        >
          <div className="-mx-2 -my-2">
            <VersionRow label="Original" shown={shownPart === bass.track} onClick={() => onShow(bass.track)} />
            {made.map((level) => (
              <VersionRow
                key={level}
                label={LEVEL_NAMES[level]}
                shown={shownLevel === level}
                onClick={() => onShow(partOfLevel(level))}
              />
            ))}
          </div>
        </PanelSection>
      )}

      {job?.state === "running" ? (
        <Running job={job} onStop={() => stopVersionsJob(song.id)} />
      ) : (
        <PanelSection
          title={written ? "Make again" : "Written by Claude"}
          footer={written ? `These cost ${dollars(versions.usd!)} to make.` : undefined}
        >
          {job && (
            <p role="alert" className="rounded-md bg-accent-wash px-3.5 py-2.5 text-[13px] leading-[18px] text-accent">
              {FAILURES[job.reason ?? "failed"]}
              {job.done > 0 && ` ${job.done} of ${job.total} passages are done and won’t be paid for again.`}
            </p>
          )}
          {!written && (
            <p className="text-sm">
              {sayLevels(wanted)} of this bass part. The original stays as it is.
              {own !== "hard" && ` It is already ${own}, so there is no ${own} one to make.`}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Button
              variant={written ? "secondary" : "default"}
              className="w-full"
              onClick={() => void makeVersions(song, bass, job?.levels ?? again)}
            >
              {job
                ? "Try again"
                : !written
                  ? "Make versions"
                  : again.length === 1
                    ? `Make ${LEVEL_NAMES[again[0]]} again`
                    : "Make all again"}
            </Button>
            {!made.includes("easy") && own !== "easy" && (
              <Button variant="plain" className="w-full" onClick={() => void makeSimpleEasy(song, bass)}>
                Only a simple Easy, free
              </Button>
            )}
          </div>
          <p className="text-[13px] leading-[18px] text-ink-muted">
            {sayEstimate(estimateUsd(bass.part, job?.levels ?? again))} You can keep playing meanwhile.
          </p>
        </PanelSection>
      )}
    </Panel>
  );
}

function VersionRow({ label, shown, onClick }: { label: string; shown: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={shown}
      onClick={onClick}
      className={cn(
        "press press-row flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-[15px] hover:bg-ink/[0.05] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
        shown && "font-semibold",
      )}
    >
      {label}
      {shown && <Check className="h-[18px] w-[18px] shrink-0 text-accent" />}
    </button>
  );
}

function Running({ job, onStop }: { job: VersionsJob; onStop: () => void }) {
  return (
    <PanelSection
      title="Claude is writing"
      footer="This goes on while you play or open another page of the app, and stops when you close or reload it. Finished passages are kept."
    >
      <div className="flex items-center justify-between gap-3">
        <p role="status" className="text-sm tabular-nums">
          {job.total ? `${job.done} of ${job.total} passages done` : "Reading the tab"}
        </p>
        <Button variant="secondary" size="sm" onClick={onStop}>
          Stop
        </Button>
      </div>
      <div
        role="progressbar"
        aria-label="Versions"
        aria-valuemin={0}
        aria-valuemax={job.total || 1}
        aria-valuenow={job.done}
        className="h-1 overflow-hidden rounded-full bg-track"
      >
        <span
          className="block h-full rounded-full bg-ink transition-[width] duration-500"
          style={{ width: `${job.total ? (100 * job.done) / job.total : 0}%` }}
        />
      </div>
    </PanelSection>
  );
}

const dollars = (usd: number) => `$${usd.toFixed(2)}`;

const sayEstimate = ([low, high]: [number, number]) =>
  `Takes a few minutes and costs about ${dollars(low)} to ${dollars(high)}.`;

const and = (words: string[]) =>
  words.length < 2 ? words.join() : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/** "An easy, a medium, a hard and a solo version" */
function sayLevels(levels: Level[]): string {
  const said = and(levels.map((level) => `${level === "easy" ? "an" : "a"} ${level}`));
  return `${said[0].toUpperCase()}${said.slice(1)} version`;
}

/** "Bar 4", "Bars 4, 9 and 12–14" */
function sayBars(bars: number[]): string {
  const runs: [number, number][] = [];
  for (const bar of bars) {
    const last = runs[runs.length - 1];
    if (last && bar === last[1] + 1) last[1] = bar;
    else runs.push([bar, bar]);
  }
  const said = and(runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)));
  return `${bars.length === 1 ? "Bar" : "Bars"} ${said}`;
}

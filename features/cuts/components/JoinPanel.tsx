"use client";

import { ArrowLeft, ArrowRight, Play, Trash2, WandSparkles } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  CROSSFADE_LIMIT_MS,
  DEFAULT_JOIN,
  NUDGE_LIMIT_MS,
  TIMING_LIMIT_MS,
  type JoinSettings,
} from "../data/cutTypes";
import type { CutTimeline } from "../data/cutTimeline";
import type { JoinScore, Rating } from "../data/joinScore";
import { Stepper } from "./Stepper";

const FACTORS = [
  ["key", "Key"],
  ["tempo", "Tempo"],
  ["loudness", "Loudness"],
  ["harmony", "Harmony"],
] as const;
const RATING: Record<Rating, string> = { good: "Good", ok: "Fair", rough: "Rough", unknown: "Unknown" };

const signed = (ms: number, less: string, more: string) =>
  ms === 0 ? "0 ms" : `${Math.abs(ms)} ms ${ms < 0 ? less : more}`;

/** One part of the cut: where it goes, and how it is joined to the one before. */
export function JoinPanel({
  timeline,
  index,
  score,
  onMove,
  onRemove,
  onJoin,
  onPreview,
  onAutoNudge,
  children,
}: {
  timeline: CutTimeline;
  index: number;
  /** Null for a part with no join before it. */
  score: JoinScore | null;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onJoin: (change: Partial<JoinSettings>) => void;
  onPreview: () => void;
  onAutoNudge: () => void;
  /** Below the controls. */
  children?: React.ReactNode;
}) {
  const part = timeline.parts[index];
  const before = timeline.parts[index - 1];
  const join = timeline.joins.find((j) => j.entry === index);
  const { nudgeMs, timingMs, crossfadeMs } = part.entry.join;
  const changed = nudgeMs !== 0 || timingMs !== 0 || crossfadeMs !== DEFAULT_JOIN.crossfadeMs;

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-ink/[0.045] px-4 py-3.5 dark:bg-ink/[0.07]">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto min-w-0 truncate text-[15px] font-semibold">
          {before ? `${before.section.name} → ${part.section.name}` : `Starts with ${part.section.name}`}
        </h3>
        <Button variant="secondary" size="iconSm" aria-label="Move earlier in the cut" title="Move earlier" disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <Button variant="secondary" size="iconSm" aria-label="Move later in the cut" title="Move later" disabled={index === timeline.parts.length - 1} onClick={() => onMove(1)}>
          <ArrowRight className="h-4 w-4" />
        </Button>
        <Button variant="secondary" size="iconSm" aria-label={`Remove ${part.section.name} from the cut`} title="Remove" onClick={onRemove}>
          <Trash2 className="h-4 w-4" />
        </Button>
        {join && (
          <Button size="sm" onClick={onPreview}>
            <Play className="h-3.5 w-3.5 fill-current" /> Preview join
          </Button>
        )}
      </div>
      {score && (
        <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          {FACTORS.map(([key, label]) => (
            <div key={key} className="flex items-baseline gap-2">
              <dt className="w-[76px] shrink-0 text-ink-muted">{label}</dt>
              <dd className={cn("min-w-0", score[key].rating === "rough" && "font-semibold text-accent")}>
                {RATING[score[key].rating]}
                <span className={score[key].rating === "rough" ? undefined : "text-ink-muted"}>: {score[key].reason}</span>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {join?.seamless ? (
        <p className="text-sm text-ink-muted">
          The song itself plays these two in a row, so there is no join to hear.
        </p>
      ) : (
        <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
          <Stepper
            label={join ? "Switch" : "Start"}
            detail={
              join
                ? "When one part hands over to the next. The beat stays put."
                : "Start a little before the bar line, to catch a pickup."
            }
            value={nudgeMs}
            format={(v) => signed(v, "early", "late")}
            step={10}
            min={-NUDGE_LIMIT_MS}
            max={join ? NUDGE_LIMIT_MS : 0}
            onChange={(v) => onJoin({ nudgeMs: v })}
          />
          {join && (
            <>
              <Stepper
                label="Next part"
                detail="Brings it in early or late, if its beat is out."
                value={timingMs}
                format={(v) => signed(v, "early", "late")}
                step={5}
                min={-TIMING_LIMIT_MS}
                max={TIMING_LIMIT_MS}
                onChange={(v) => onJoin({ timingMs: v })}
              />
              <Stepper
                label="Crossfade"
                value={crossfadeMs}
                format={(v) => `${v} ms`}
                step={10}
                min={0}
                max={CROSSFADE_LIMIT_MS}
                onChange={(v) => onJoin({ crossfadeMs: v })}
              />
            </>
          )}
          <div className="flex min-h-11 items-center gap-2">
            {join && (
              <Button variant="secondary" size="sm" title="Find the cleanest place to switch near the bar line" onClick={onAutoNudge}>
                <WandSparkles className="h-4 w-4" /> Auto-nudge
              </Button>
            )}
            {changed && (
              <Button variant="plain" size="sm" onClick={() => onJoin(DEFAULT_JOIN)}>
                Reset
              </Button>
            )}
          </div>
        </div>
      )}
      {children}
    </div>
  );
}

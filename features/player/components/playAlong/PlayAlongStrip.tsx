"use client";

import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import { centsText, VERDICT_WORD, verdictDetail } from "@/features/player/data/playAlong/describe";
import { midiName } from "@/features/player/data/playAlong/describe";
import {
  useInputMeter,
  type InputStatus,
  type LastResult,
} from "@/features/player/data/playAlong/usePlayAlong";
import type { Attempt } from "@/features/player/data/playAlong/coach";
import { cn } from "@/lib/cn";

const BARS = 12;

function dotClass(v: LastResult["verdict"] | undefined): string {
  switch (v) {
    case "perfect":
    case "good":
      return "bg-mark-mint";
    case "early":
    case "late":
      return "bg-mark-yellow";
    case "wrong":
      return "bg-mark-pink rounded-[2px]";
    default:
      return "bg-ink-muted/60";
  }
}

/**
 * The small live readout above the score: input level, the note you are
 * playing and how in tune it is, the last verdict, and running numbers. Kept
 * flat and quiet because the eyes belong on the notes coming up.
 */
export function PlayAlongStrip({
  input,
  status,
  lastResult,
  stats,
  lastPass,
  wrongTrack,
  needsTiming,
  canReview,
  onReview,
  onOpenSetup,
  onShowBass,
}: {
  input: BassInput;
  status: InputStatus;
  lastResult: LastResult | null;
  stats: { streak: number; accuracy: number; judged: number; steady: number };
  /** The latest loop pass, if any. */
  lastPass: Attempt | null;
  /** The shown part is not the bass: offer to switch. */
  wrongTrack: boolean;
  /** This input's delay was never measured: offer to. */
  needsTiming: boolean;
  /** Playback has stopped and there is a take to hear. */
  canReview: boolean;
  onReview: () => void;
  onOpenSetup: () => void;
  onShowBass: () => void;
}) {
  const { level, reading } = useInputMeter(input, status === "live");
  const lit = Math.min(BARS, Math.round(Math.min(1, level * 2.2) * BARS));
  const cents = reading?.cents ?? 0;
  const needle = 50 + Math.max(-50, Math.min(50, cents)) ;
  const low = stats.steady < 0.4;

  return (
    <section
      aria-label="Play along"
      className="glass pointer-events-auto mx-auto flex min-h-14 max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-1 rounded-full px-5 py-1.5 text-sm"
    >
      <button
        type="button"
        onClick={onOpenSetup}
        className="press flex h-11 items-center gap-3 rounded-full pr-2 text-ink focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label={status === "live" ? "Input is live. Change your setup" : "No input. Set up your bass"}
      >
        <span aria-hidden className="flex items-center gap-[3px]">
          {Array.from({ length: BARS }, (_, i) => (
            <span
              key={i}
              className={cn("h-[18px] w-[3px] rounded-sm", i < lit ? "bg-ink" : "bg-track")}
            />
          ))}
        </span>
        <span>{status === "live" ? "Input" : status === "starting" ? "Opening…" : "Set up"}</span>
      </button>

      <div className="flex items-center gap-3">
        <span className="w-12 text-xl font-bold tracking-[-0.02em]">
          {reading ? midiName(reading.midi) : "–"}
        </span>
        <span aria-hidden className="relative hidden h-[18px] w-24 sm:block">
          <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-track" />
          <span className="absolute left-1/2 top-[2px] h-[14px] w-[2px] -translate-x-1/2 rounded-full bg-ink-muted" />
          {reading && (
            <span
              className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink"
              style={{ left: `${needle}%` }}
            />
          )}
        </span>
        <span className="hidden w-[92px] whitespace-nowrap text-[13px] text-ink-muted sm:block">
          {reading ? centsText(cents) : ""}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 basis-[220px] items-center gap-2.5" role="status" aria-live="polite">
        <span aria-hidden className={cn("h-2.5 w-2.5 shrink-0 rounded-full", dotClass(lastResult?.verdict))} />
        <span className="font-semibold">
          {lastResult ? VERDICT_WORD[lastResult.verdict] : "Listening"}
        </span>
        <span className="truncate text-ink-muted">
          {wrongTrack
            ? ""
            : lastResult
              ? verdictDetail(lastResult)
              : "Play the first note"}
        </span>
        {wrongTrack && (
          <button
            type="button"
            onClick={onShowBass}
            className="press rounded-full px-3 py-1 text-accent hover:bg-accent/[0.07]"
          >
            This part is not the bass. Show the bass
          </button>
        )}
        {needsTiming && !wrongTrack && (
          <button
            type="button"
            onClick={onOpenSetup}
            className="press whitespace-nowrap rounded-full px-3 py-1 text-accent hover:bg-accent/[0.07]"
          >
            Measure your timing
          </button>
        )}
        {lastPass && !wrongTrack && (
          <span className="truncate text-ink-muted">
            Last pass {Math.round(lastPass.summary.accuracy * 100)}%
            {lastPass.rampedTo ? `, back up to ${lastPass.rampedTo}%` : ""}
          </span>
        )}
      </div>

      {canReview && (
        <button
          type="button"
          onClick={onReview}
          className="press h-9 whitespace-nowrap rounded-full bg-ink px-4 font-semibold text-paper focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Review take
        </button>
      )}

      <dl className="flex items-center gap-5 text-[13px]">
        <div className="flex items-center gap-2">
          <dt className="text-ink-muted">Steady</dt>
          <dd className="m-0">
            <span
              role="img"
              aria-label={`Steady, ${Math.round(stats.steady * 100)} percent`}
              className="block h-1 w-16 overflow-hidden rounded-full bg-track"
            >
              <span
                className={cn("block h-full rounded-full", low ? "bg-mark-yellow" : "bg-ink")}
                style={{ width: `${Math.round(stats.steady * 100)}%` }}
              />
            </span>
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-ink-muted">Streak</dt>
          <dd className="m-0 min-w-5 font-semibold">{stats.streak}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-ink-muted">Accuracy</dt>
          <dd className="m-0 min-w-9 font-semibold">
            {stats.judged ? `${Math.round(stats.accuracy * 100)}%` : "–"}
          </dd>
        </div>
      </dl>
    </section>
  );
}

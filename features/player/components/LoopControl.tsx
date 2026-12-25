"use client";

import { useEffect, useState } from "react";
import { Minus, Plus, Repeat, X } from "lucide-react";
import { Button, engagedKey } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { BarRange } from "@/features/player/data/loopRange";

interface LoopControlProps {
  looping: boolean;
  onToggle: () => void;
  /** The section being looped, or null while the whole song is the loop. */
  range: BarRange | null;
  onRangeChange: (range: BarRange) => void;
  onClear: () => void;
  /** Bar numbers the score actually has, for clamping the inputs. */
  firstBar: number;
  lastBar: number;
  disabled?: boolean;
}

/**
 * Loop toggle plus the bar range it loops over.
 *
 * The range is normally set by dragging across the score (alphaTab's own
 * selection, which reports back through `playbackRangeChanged`; on a touch
 * screen, hold first: `useTouchBarSelect`); these inputs
 * exist so it can be typed exactly and nudged bar by bar without re-dragging.
 */
export function LoopControl({
  looping,
  onToggle,
  range,
  onRangeChange,
  onClear,
  firstBar,
  lastBar,
  disabled,
}: LoopControlProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-center rounded-full",
        looping && "bg-accent-wash text-accent",
        range && !looping && "bg-ink/[0.07]",
      )}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={
          range
            ? `Loop bars ${range.startBar} to ${range.endBar}`
            : "Toggle loop"
        }
        title="Loop. Drag across the score to pick a section."
        aria-pressed={looping}
        disabled={disabled}
        className={cn(
          looping && engagedKey,
          (looping || range) && "hover:bg-transparent",
        )}
        onClick={onToggle}
      >
        <Repeat className="h-5 w-5" strokeWidth={1.75} />
      </Button>

      {/* On phones this is a row of its own: `LoopBars`. */}
      {range && (
        <div className="hidden items-center text-sm font-semibold md:flex">
          <BarInput
            label="Loop start bar"
            value={range.startBar}
            min={firstBar}
            max={range.endBar}
            onCommit={(v) => onRangeChange({ ...range, startBar: v })}
          />
          <span aria-hidden>–</span>
          <BarInput
            label="Loop end bar"
            value={range.endBar}
            min={range.startBar}
            max={lastBar}
            onCommit={(v) => onRangeChange({ ...range, endBar: v })}
          />
        </div>
      )}
      {range && (
        <button
          type="button"
          aria-label="Clear loop section"
          title="Clear loop section"
          onClick={onClear}
          className="press hidden h-11 w-9 place-items-center rounded-full md:grid focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** The looped bars on a phone: first and last, each typed or stepped. */
export function LoopBars({
  range,
  onRangeChange,
  onClear,
  firstBar,
  lastBar,
  disabled,
  className,
}: Omit<LoopControlProps, "looping" | "onToggle" | "range"> & {
  range: BarRange;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Loop bars"
      className={cn(
        "flex items-center justify-between text-accent",
        className,
      )}
    >
      <BarStepper
        label="Loop start bar"
        value={range.startBar}
        min={firstBar}
        max={range.endBar}
        onCommit={(v) => onRangeChange({ ...range, startBar: v })}
        disabled={disabled}
      />
      <span className="text-sm">to</span>
      <BarStepper
        label="Loop end bar"
        value={range.endBar}
        min={range.startBar}
        max={lastBar}
        onCommit={(v) => onRangeChange({ ...range, endBar: v })}
        disabled={disabled}
      />
      <button
        type="button"
        aria-label="Clear loop section"
        onClick={onClear}
        className="press -mr-2 grid h-11 w-9 place-items-center rounded-full focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function BarStepper(props: React.ComponentProps<typeof BarInput>) {
  const { label, value, min, max, onCommit, disabled } = props;
  const step = (by: 1 | -1) => (
    <button
      type="button"
      aria-label={`${label}: ${by > 0 ? "later" : "earlier"}`}
      disabled={disabled || (by > 0 ? value >= max : value <= min)}
      onClick={() => onCommit(value + by)}
      className="press grid h-11 w-9 place-items-center rounded-full focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent disabled:opacity-30"
    >
      {by > 0 ? <Plus className="h-4 w-4" strokeWidth={2.25} /> : <Minus className="h-4 w-4" strokeWidth={2.25} />}
    </button>
  );
  return (
    <div className="flex items-center rounded-full bg-accent-wash">
      {step(-1)}
      {/* 16px text: iOS zooms the page into anything smaller. */}
      <BarInput {...props} className="w-8 text-base font-semibold" />
      {step(1)}
    </div>
  );
}

/**
 * A bar number that only commits on blur/Enter — typing "12" over a "3" passes
 * through an intermediate "1", and committing that would move the loop (and
 * seek playback) mid-keystroke.
 */
function BarInput({
  label,
  value,
  min,
  max,
  onCommit,
  className,
  disabled,
}: {
  className?: string;
  disabled?: boolean;
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const parsed = Number.parseInt(draft, 10);
    if (Number.isNaN(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label={label}
      value={draft}
      disabled={disabled}
      min={min}
      max={max}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className={cn(
        "h-8 w-9 rounded-md bg-transparent text-center text-inherit [appearance:textfield] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        className,
      )}
    />
  );
}

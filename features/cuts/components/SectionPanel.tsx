"use client";

import { useEffect, useState } from "react";
import { Check, Pause, Play, SplitSquareHorizontal, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { SongSection } from "../data/cutTypes";
import { barsDuration, type SongGrid } from "../data/songGrid";
import { formatTime } from "./SectionBlock";
import { Stepper } from "./Stepper";

/** The section being edited. */
export function SectionPanel({
  section,
  grid,
  usedIn,
  listening,
  onListen,
  onChange,
  onSplit,
  onConfirm,
  onDelete,
}: {
  section: SongSection;
  grid: SongGrid;
  /** How many places in cuts use it, which go with it. */
  usedIn: number;
  listening: boolean;
  onListen: () => void;
  onChange: (change: { name?: string; startBar?: number; endBar?: number }) => void;
  onSplit: (atBar: number) => void;
  onConfirm: () => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(section.name);
  useEffect(() => setName(section.name), [section.id, section.name]);
  const length = section.endBar - section.startBar;
  const save = () => name.trim() && name !== section.name && onChange({ name });

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-ink/[0.045] px-4 py-3.5 dark:bg-ink/[0.07]">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Section name"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          className="h-9 w-48 flex-1 md:max-w-xs"
        />
        <span className="mr-auto text-sm text-ink-muted">
          {length} {length === 1 ? "bar" : "bars"}, {formatTime(barsDuration(grid, section.startBar, section.endBar))}
        </span>
        <Button variant="secondary" size="sm" onClick={onListen}>
          {listening ? <Pause className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current" />}
          {listening ? "Stop" : "Listen"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={length < 2}
          title="Split in two at the middle bar line"
          onClick={() => onSplit(section.startBar + Math.ceil(length / 2))}
        >
          <SplitSquareHorizontal className="h-4 w-4" /> Split
        </Button>
        {section.draft && (
          <Button size="sm" onClick={onConfirm}>
            <Check className="h-4 w-4" /> Keep
          </Button>
        )}
        <Button
          variant="secondary"
          size="iconSm"
          aria-label={`Delete ${section.name}`}
          title={usedIn ? `Delete, and take it out of your cuts (${usedIn})` : "Delete"}
          onClick={onDelete}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
        <Stepper
          label="First bar"
          value={section.startBar + 1}
          format={String}
          step={1}
          min={1}
          max={section.endBar}
          onChange={(v) => onChange({ startBar: v - 1 })}
        />
        <Stepper
          label="Last bar"
          value={section.endBar}
          format={String}
          step={1}
          min={section.startBar + 1}
          max={grid.bars.length}
          onChange={(v) => onChange({ endBar: v })}
        />
      </div>
    </div>
  );
}

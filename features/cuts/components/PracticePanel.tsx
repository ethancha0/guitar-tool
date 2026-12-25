"use client";

import { Repeat, Square } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { SwitchRow } from "@/components/ui/Switch";
import type { PracticePlan } from "../data/practiceLoop";
import { Stepper } from "./Stepper";

const percent = (v: number) => `${v}%`;

/** Loops the bars around a join, getting faster if asked. */
export function PracticePanel({
  plan,
  running,
  speed,
  onChange,
  onToggle,
}: {
  plan: PracticePlan;
  running: boolean;
  /** Now playing, percent. */
  speed: number;
  onChange: (change: Partial<PracticePlan>) => void;
  onToggle: () => void;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-rule pt-3">
      <div className="flex min-h-9 items-center gap-3">
        <h4 className="text-sm font-semibold">Practise this join</h4>
        <span role="status" className="mr-auto text-sm text-ink-muted">
          {running && `Now at ${speed}%${speed >= plan.targetPercent ? ", your target" : ""}`}
        </span>
        <Button size="sm" variant={running ? "default" : "secondary"} onClick={onToggle}>
          {running ? <Square className="h-3.5 w-3.5 fill-current" /> : <Repeat className="h-4 w-4" />}
          {running ? "Stop the loop" : "Loop it"}
        </Button>
      </div>
      {/* Changes are for the next loop, so they wait while one runs. */}
      <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
        <Stepper label="Bars each side" value={plan.bars} format={String} step={1} min={1} max={8} disabled={running} onChange={(bars) => onChange({ bars })} />
        <SwitchRow label="Count in every time" checked={plan.countIn} disabled={running} onChange={() => onChange({ countIn: !plan.countIn })} />
        <Stepper label="Start speed" value={plan.startPercent} format={percent} step={5} min={25} max={150} disabled={running} onChange={(startPercent) => onChange({ startPercent })} />
        <Stepper label="Target speed" value={plan.targetPercent} format={percent} step={5} min={25} max={150} disabled={running} onChange={(targetPercent) => onChange({ targetPercent })} />
        <Stepper label="Faster by" value={plan.stepPercent} format={(v) => (v ? `${v}%` : "Off")} step={1} min={0} max={25} disabled={running} onChange={(stepPercent) => onChange({ stepPercent })} />
        <Stepper label="After" value={plan.passesPerStep} format={(v) => `${v} ${v === 1 ? "time" : "times"}`} step={1} min={1} max={16} disabled={running} onChange={(passesPerStep) => onChange({ passesPerStep })} />
      </div>
    </div>
  );
}

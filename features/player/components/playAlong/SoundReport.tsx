"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { DRILLS } from "@/features/drills/data/drills";
import type { SoundTip } from "@/features/player/data/playAlong/soundTip";
import {
  CHECK_NAME,
  CHECKS,
  checkTrouble,
  type Check,
  type NoteSound,
  type TakeAnalysis,
} from "@/features/player/data/playAlong/takeAnalysis";
import { cn } from "@/lib/cn";
import { GRADE_COLOR, TargetBoxes, type CompareLine } from "./TargetBoxes";


const WHY_NOT: Record<NonNullable<TakeAnalysis["soundWhyNot"]>, string> = {
  "few-notes": "Volume and length need at least 8 notes.",
  noisy: "Volume and length are hidden: other sound got into the input. Use the interface, not a microphone, or headphones for the click.",
};

/** A note's measurements in plain words, shown once it is tapped. */
export function noteNumbers(n: NoteSound): string[] {
  const out: string[] = [];
  if (n.offsetMs === null) out.push("not heard");
  else {
    const ms = Math.round(n.offsetMs);
    out.push(Math.abs(ms) <= 5 ? "right on time" : `${Math.abs(ms)} ms ${ms < 0 ? "early" : "late"}`);
  }
  if (n.grades.volume !== null && n.levelDb !== null) {
    const db = Math.round(n.levelDb);
    out.push(db === 0 ? "usual loudness" : `${Math.abs(db)} dB ${db < 0 ? "quieter" : "louder"} than usual`);
  }
  if (n.grades.length !== null && n.lengthRatio !== null) {
    out.push(n.rangOver ? "rang into the next note" : `held ${Math.round(n.lengthRatio * 100)}% of its length`);
  }
  if (n.clipped) out.push("too loud going in");
  return out;
}

function CheckChip({ check, analysis, focus }: { check: Check; analysis: TakeAnalysis; focus: boolean }) {
  const s = analysis.checks[check];
  const n = s.green + s.yellow + s.red;
  const trouble = checkTrouble(s);
  const tone = !n ? null : trouble <= 0.12 ? "green" : trouble <= 0.3 ? "yellow" : "red";
  return (
    <div className={cn("flex min-w-[112px] flex-1 flex-col rounded-lg bg-ink/[0.05] px-3 py-2", !focus && "opacity-70")}>
      <span className="flex items-center gap-1.5 text-[13px] text-ink-muted">
        <span
          aria-hidden
          className="h-2 w-2 rounded-full"
          style={{ background: tone ? GRADE_COLOR[tone] : "rgb(var(--track))" }}
        />
        {CHECK_NAME[check]}
      </span>
      <span className="text-[17px] font-semibold">
        {n ? `${Math.round((100 * s.green) / n)}% good` : "Not measured"}
      </span>
    </div>
  );
}

/**
 * A take's sound grades: one line per check, the tip, and the target boxes.
 * Shared by drills and Review take.
 */
export function SoundReport({
  analysis,
  tip,
  focusChecks = CHECKS,
  selected,
  onSelect,
  noteLabel,
  playheadSec,
  compare,
  compareOn,
  onCompareToggle,
  extra,
  showDrillLink = true,
}: {
  analysis: TakeAnalysis;
  tip: SoundTip;
  /** Checks that matter most here; the rest are shown dimmer. */
  focusChecks?: readonly Check[];
  selected: NoteSound | null;
  onSelect: (n: NoteSound) => void;
  noteLabel: (n: NoteSound) => string;
  playheadSec?: number | null;
  /** The take before, when there is one to compare with. */
  compare?: CompareLine | null;
  compareOn?: boolean;
  onCompareToggle?: () => void;
  extra?: React.ReactNode;
  showDrillLink?: boolean;
}) {
  const ordered = [...CHECKS].sort((a, b) => Number(focusChecks.includes(b)) - Number(focusChecks.includes(a)));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {ordered.map((c) => (
          <CheckChip key={c} check={c} analysis={analysis} focus={focusChecks.includes(c)} />
        ))}
      </div>

      <div>
        <p className="text-[17px] font-semibold leading-6">{tip.headline}</p>
        <p className="text-[15px] leading-[22px] text-ink-muted">{tip.summary}</p>
        {showDrillLink && tip.drill && (
          <Link
            href={`/drills/${tip.drill}`}
            className="press mt-2 inline-flex h-9 items-center gap-1.5 rounded-full bg-ink/[0.07] px-4 text-sm font-semibold hover:bg-ink/10"
          >
            Open the {DRILLS[tip.drill].title} drill
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
        {!analysis.soundReliable && analysis.soundWhyNot && (
          <p className="mt-2 text-[13px] leading-[18px] text-ink-muted">{WHY_NOT[analysis.soundWhyNot]}</p>
        )}
        {extra}
      </div>

      <TargetBoxes
        analysis={analysis}
        selectedId={selected?.id ?? null}
        onSelect={onSelect}
        playheadSec={playheadSec}
        compare={compareOn ? compare : null}
        noteLabel={noteLabel}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="min-h-[22px] text-[15px] leading-[22px]">
          {selected ? (
            <>
              <span className="font-semibold">{noteLabel(selected)}:</span> {noteNumbers(selected).join(", ")}
            </>
          ) : (
            <span className="text-ink-muted">Tap a box to see that note’s numbers and hear it.</span>
          )}
        </p>
        {compare && onCompareToggle && (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={!!compareOn} onChange={onCompareToggle} className="h-4 w-4 accent-[rgb(var(--accent))]" />
            Show the take before
          </label>
        )}
      </div>
    </div>
  );
}

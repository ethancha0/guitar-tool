"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import type { SongSection } from "../data/cutTypes";
import type { SongFacts } from "../data/joinScore";
import type { SongGrid } from "../data/songGrid";
import { suggestCuts, type CutTarget, type Suggestion } from "../data/suggestCuts";
import { blockClass, blockStyle, formatTime } from "./SectionBlock";
import { Stepper } from "./Stepper";

const TV_SEC = 90;
type Choice = "tv" | "chorus" | "own";

/** Cuts to start from. Taking one adds it as a new cut, to edit like any other. */
export function SuggestPanel({
  sections,
  hueOf,
  grid,
  facts,
  onUse,
  onClose,
}: {
  sections: readonly SongSection[];
  hueOf: (sectionId: string) => number;
  grid: SongGrid;
  facts: SongFacts;
  onUse: (suggestion: Suggestion) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<Choice>("tv");
  const [seconds, setSeconds] = useState(60);
  const { list, note } = useMemo(() => {
    const target: CutTarget =
      choice === "chorus" ? { type: "chorus" } : { type: "length", seconds: choice === "tv" ? TV_SEC : seconds };
    return suggestCuts(sections, grid, facts, target);
  }, [choice, seconds, sections, grid, facts]);
  const byId = new Map(sections.map((s) => [s.id, s]));

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-ink/[0.045] px-4 py-3.5 dark:bg-ink/[0.07]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="text-[15px] font-semibold">Suggest a cut</h3>
        <Select
          aria-label="What kind of cut"
          value={choice}
          options={[
            { value: "tv", label: "TV size, about 90 s" },
            { value: "chorus", label: "Chorus only" },
            { value: "own", label: "My own length" },
          ]}
          onChange={setChoice}
        />
        {choice === "own" && (
          <Stepper label="Length" value={seconds} format={(v) => formatTime(v)} step={10} min={20} max={600} onChange={setSeconds} />
        )}
        <Button variant="ghost" size="iconSm" aria-label="Close the suggestions" className="ml-auto" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      {note && <p className="text-sm text-ink-muted">{note}</p>}
      <ul className="flex flex-col gap-3">
        {list.map((s) => (
          <li key={s.sectionIds.join()} className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <div className="min-w-0 flex-1 basis-72">
              <div className="flex gap-0.5" aria-hidden>
                {s.sectionIds.map((id) => {
                  const section = byId.get(id)!;
                  const bars = section.endBar - section.startBar;
                  return (
                    <span
                      key={id}
                      className={`${blockClass()} h-8 px-1.5 text-xs`}
                      style={{ ...blockStyle(hueOf(id)), flexGrow: bars, flexBasis: 0 }}
                    >
                      <span className="truncate">{section.name}</span>
                    </span>
                  );
                })}
              </div>
              <p className="mt-1 text-sm">
                <span className="font-semibold">{formatTime(s.seconds)}</span>{" "}
                <span className="text-ink-muted">{s.why}</span>
                {s.rough && <span className="font-medium text-accent"> Rough join: {s.rough}.</span>}
              </p>
            </div>
            <Button size="sm" onClick={() => onUse(s)}>
              Use this
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { soundTip } from "@/features/player/data/playAlong/soundTip";
import type { NoteSound, TakeAnalysis } from "@/features/player/data/playAlong/takeAnalysis";
import type { Take, TakeNote } from "@/features/player/data/playAlong/takes";
import { SoundReport } from "./SoundReport";
import { compareLine } from "./TargetBoxes";

/** "Bar 5, beat 3": where a note sits in the written bar. */
export function songNoteLabel(n: TakeNote | undefined): string {
  if (!n) return "This note";
  const beat = Math.floor(n.note.meta.beatInBar) + 1;
  const and = n.note.meta.beatInBar % 1 >= 0.5 ? " and" : "";
  return n.note.bar ? `Bar ${n.note.bar}, beat ${beat}${and}` : `Beat ${beat}${and}`;
}

/**
 * Review take's sound grades: timing, volume and length for the take being
 * reviewed, with the target boxes. Tapping a box plays that note, like tapping
 * it on the score.
 */
export function SongSoundPanel({
  take,
  analysis,
  previous,
  selected,
  onNote,
  playheadSec,
}: {
  take: Take;
  analysis: TakeAnalysis | null;
  /** The take before, for the dashed line. */
  previous: TakeAnalysis | null;
  selected: TakeNote | null;
  onNote: (n: TakeNote) => void;
  playheadSec: number | null;
}) {
  const [open, setOpen] = useState(true);
  const [compareOn, setCompareOn] = useState(false);
  const byId = useMemo(() => new Map(take.notes.map((n) => [n.note.id, n])), [take]);
  const tip = useMemo(() => (analysis ? soundTip(analysis) : null), [analysis]);
  const compare = useMemo(
    () => (analysis && previous ? compareLine(previous, analysis) : null),
    [analysis, previous],
  );
  const selectedSound: NoteSound | null =
    (selected && analysis?.notes.find((n) => n.id === selected.note.id)) || null;

  return (
    <section
      aria-label="How it sounded"
      className="glass pointer-events-auto mx-auto mt-2 max-h-[52dvh] max-w-[1240px] overflow-y-auto rounded-[24px] px-4 py-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">
          {analysis ? `How it sounded: ${analysis.greenPct}% of notes good` : "Listening back…"}
        </h2>
        <Button
          variant="ghost"
          size="iconSm"
          aria-expanded={open}
          aria-label={open ? "Hide how it sounded" : "Show how it sounded"}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </Button>
      </div>
      {open && analysis && tip && (
        <div className="pt-3">
          <SoundReport
            analysis={analysis}
            tip={tip}
            selected={selectedSound}
            onSelect={(n) => {
              const note = byId.get(n.id);
              if (note) onNote(note);
            }}
            noteLabel={(n) => songNoteLabel(byId.get(n.id))}
            playheadSec={playheadSec}
            compare={compare}
            compareOn={compareOn}
            onCompareToggle={() => setCompareOn((v) => !v)}
          />
        </div>
      )}
    </section>
  );
}

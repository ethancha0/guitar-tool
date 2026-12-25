"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ImportSongDialog } from "@/features/library/components/ImportSongDialog";
import type { TabDamage } from "@/lib/songsterr/origin";

const MESSAGES: Record<TabDamage, { title: string; detail: string }> = {
  repeats: {
    title: "This tab lost its repeats.",
    detail: "That happened when it was imported from Songsterr.",
  },
  timing: {
    title: "Some notes in this tab come late.",
    detail: "Its grace notes were misread when it was imported from Songsterr.",
  },
  unknown: {
    title: "This tab may have lost its repeats.",
    detail: "That could happen when it was imported from Songsterr.",
  },
};

/** Offers to fetch a tab again that was damaged when it was imported (`tabDamage`). */
export function TabDamageNotice({
  damage,
  song,
  onLooking,
}: {
  damage: TabDamage;
  song: { id: string; title: string; artist: string };
  /** The player opened or closed the search for the new tab, which lives in here. */
  onLooking: (looking: boolean) => void;
}) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  return (
    <div
      role="status"
      className="glass pointer-events-auto flex max-w-[min(92vw,560px)] items-center gap-3 rounded-[22px] py-2 pl-4 pr-1.5 text-[13px] leading-[18px]"
    >
      <span className="min-w-0">
        <span className="font-semibold">{MESSAGES[damage].title}</span>{" "}
        <span className="text-ink-muted">{MESSAGES[damage].detail}</span>
      </span>
      <ImportSongDialog
        replaces={song}
        onOpenChange={onLooking}
        trigger={
          <Button variant="plain" size="sm" className="shrink-0">
            Get it again
          </Button>
        }
      />
      <Button
        variant="ghost"
        size="iconSm"
        aria-label="Hide"
        onClick={() => setHidden(true)}
        className="shrink-0"
      >
        <X className="h-4 w-4" strokeWidth={2} />
      </Button>
    </div>
  );
}

"use client";

import { Select } from "@/components/ui/Select";
import type { SongCut } from "../data/cutTypes";

/** What is on screen: one of the tab's parts for the whole song, or a cut. */
export type Shown = { track: number } | { cutId: string };

/** A cut in the player. */
export const cutHref = (songId: string, cutId: string) =>
  `/player/${encodeURIComponent(songId)}?cut=${encodeURIComponent(cutId)}`;

const valueOf = (shown: Shown) => ("cutId" in shown ? `cut:${shown.cutId}` : `track:${shown.track}`);

/**
 * The menu beside the back button in the player: the tab's parts for the whole song, then
 * its cuts. An empty cut has no tab to show, so it is left out.
 */
export function PartMenu({
  trackNames,
  cuts,
  shown,
  onTrack,
  onCut,
}: {
  trackNames: readonly string[];
  cuts: readonly SongCut[];
  shown: Shown;
  onTrack: (index: number) => void;
  onCut: (id: string) => void;
}) {
  const playable = cuts.filter((c) => c.entries.length > 0);
  const targets: Array<{ to: Shown; label: string; group?: string }> = [
    ...trackNames.map((label, track) => ({
      to: { track },
      label,
      group: playable.length ? "Whole song" : undefined,
    })),
    ...playable.map((c) => ({ to: { cutId: c.id }, label: c.name, group: "Cuts" })),
  ];
  return (
    <Select
      variant="glass"
      aria-label="Part"
      value={valueOf(shown)}
      onChange={(value) => {
        const to = targets.find((t) => valueOf(t.to) === value)?.to;
        if (!to) return;
        if ("cutId" in to) onCut(to.cutId);
        else onTrack(to.track);
      }}
      options={targets.map(({ to, label, group }) => ({ value: valueOf(to), label, group }))}
      className="hidden md:inline-flex [&>button]:h-12"
    />
  );
}

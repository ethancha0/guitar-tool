import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";

/** Colours of a section's block. The lightness follows the theme, see `globals.css`. */
export const blockStyle = (hue: number): CSSProperties =>
  ({
    "--h": hue,
    backgroundColor: "oklch(var(--section-l) var(--section-c) var(--h))",
  }) as CSSProperties;

export const blockClass = (opts: { draft?: boolean; selected?: boolean } = {}) =>
  cn(
    "press flex min-w-0 select-none items-center overflow-hidden rounded-[10px] px-2 text-left text-[13px] font-semibold leading-4 text-ink focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-1 focus-visible:outline-accent",
    opts.draft && "border-2 border-dashed border-ink/40 opacity-80",
    opts.selected && "ring-[3px] ring-ink ring-offset-1 ring-offset-paper",
  );

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

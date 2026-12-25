"use client";

import { cn } from "@/lib/cn";

const METER_BARS = 24;

export const TOO_LOUD_TEXT = "Too loud. Turn the gain down on your interface.";

/** The input's level as bars, and in words. */
export function InputLevel({
  level,
  live,
  tooLoud = false,
  className,
}: {
  level: number;
  live: boolean;
  tooLoud?: boolean;
  className?: string;
}) {
  const lit = live ? Math.round(Math.min(1, level * 2.2) * METER_BARS) : 0;
  return (
    <div className={cn("flex items-center gap-3 text-sm", className)}>
      <span aria-hidden className="flex shrink-0 gap-[3px]">
        {Array.from({ length: METER_BARS }, (_, i) => (
          <span key={i} className={cn("h-5 w-[3px] rounded-sm", i < lit ? (tooLoud ? "bg-accent" : "bg-ink") : "bg-track")} />
        ))}
      </span>
      <span className={cn("min-w-[76px]", tooLoud && live && "leading-5 text-accent")} role="status">
        {!live ? "Opening…" : tooLoud ? TOO_LOUD_TEXT : lit > 10 ? "Good level" : lit > 2 ? "A bit quiet" : "No signal"}
      </span>
    </div>
  );
}

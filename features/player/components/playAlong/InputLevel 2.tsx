"use client";

import { cn } from "@/lib/cn";

const METER_BARS = 24;

/** The input's level as bars, and in words. */
export function InputLevel({ level, live, className }: { level: number; live: boolean; className?: string }) {
  const lit = live ? Math.round(Math.min(1, level * 2.2) * METER_BARS) : 0;
  return (
    <div className={cn("flex items-center gap-3 text-sm", className)}>
      <span aria-hidden className="flex gap-[3px]">
        {Array.from({ length: METER_BARS }, (_, i) => (
          <span key={i} className={cn("h-5 w-[3px] rounded-sm", i < lit ? "bg-ink" : "bg-track")} />
        ))}
      </span>
      <span className="min-w-[76px]" role="status">
        {!live ? "Opening…" : lit > 10 ? "Good level" : lit > 2 ? "A bit quiet" : "No signal"}
      </span>
    </div>
  );
}

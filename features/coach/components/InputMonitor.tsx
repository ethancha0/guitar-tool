"use client";

import { useEffect, useState } from "react";
import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import { useInputMeter } from "@/features/player/data/playAlong/usePlayAlong";
import { cn } from "@/lib/cn";
import { noteName } from "../data/exercise";

const BARS = 16;
/** How long a heard note stays lit. */
const SHOW_MS = 1500;

interface Heard {
  label: string;
  at: number;
}

/**
 * What the coach hears from the bass right now: the level, the last note it
 * named, and how many notes it picked up in the last few seconds. So the
 * player can see the input is working without opening the measurements.
 */
export function InputMonitor({ input, live }: { input: BassInput; live: boolean }) {
  const { level } = useInputMeter(input, live);
  const [heard, setHeard] = useState<Heard | null>(null);
  const [recent, setRecent] = useState<number[]>([]);
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!live) return;
    const push = (label: string) => {
      const at = performance.now();
      setHeard({ label, at });
      setRecent((r) => [...r.filter((t) => at - t < 5000), at]);
    };
    const offs = [
      input.onPluck((e) => {
        if (e.midi === null) return push("?");
        push(`${noteName(e.midi)}${Math.floor(e.midi / 12) - 1}`);
      }),
      input.onUnclear(() => push("?")),
    ];
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => {
      offs.forEach((off) => off());
      window.clearInterval(id);
    };
  }, [input, live]);

  const lit = Math.round(Math.min(1, level * 2.2) * BARS);
  const fresh = heard && now - heard.at < SHOW_MS;
  const count = recent.filter((t) => now - t < 5000).length;

  return (
    <div className="flex items-center gap-3 text-sm" aria-label="Bass input">
      <span className="font-semibold">Bass</span>
      <span aria-hidden className="flex gap-[2px]">
        {Array.from({ length: BARS }, (_, i) => (
          <span key={i} className={cn("h-3.5 w-[3px] rounded-sm", i < lit ? "bg-ink" : "bg-track")} />
        ))}
      </span>
      <span className={cn("min-w-[3ch] font-mono text-[15px] tabular-nums transition-opacity", fresh ? "opacity-100" : "opacity-30")}>
        {heard?.label ?? "–"}
      </span>
      <span className="text-ink-muted" role="status">
        {!live ? "Input not open" : count ? `${count} note${count === 1 ? "" : "s"} in the last 5 s` : lit > 2 ? "Sound, but no notes yet" : "Silent"}
      </span>
    </div>
  );
}

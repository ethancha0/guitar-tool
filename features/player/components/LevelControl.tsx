"use client";

import { Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SymbolSwap } from "@/components/ui/SymbolSwap";
import { Slider } from "@/components/ui/Slider";

/** One channel: name, level, and a mute button that keeps the level. */
export function LevelControl({
  label,
  volume,
  muted,
  onVolume,
  onMuteToggle,
  disabled,
}: {
  label: string;
  /** 0–1 */
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMuteToggle: () => void;
  disabled?: boolean;
}) {
  // A muted slider sits at 0, so moving it has to unmute or it would snap back.
  const changeLevel = (v: number) => {
    if (muted && v > 0) onMuteToggle();
    onVolume(v);
  };
  const Icon = muted ? VolumeX : Volume2;
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-sm leading-5">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 text-ink-muted">
          {muted ? "Muted" : `${Math.round(volume * 100)}%`}
        </span>
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
          aria-pressed={muted}
          disabled={disabled}
          onClick={onMuteToggle}
          className="-ml-3"
        >
          <SymbolSwap id={muted ? "muted" : "on"}>
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </SymbolSwap>
        </Button>
        <Slider
          min={0}
          max={1}
          step={0.01}
          value={muted ? 0 : volume}
          disabled={disabled}
          onChange={(e) => changeLevel(Number(e.target.value))}
          aria-label={`${label} level`}
        />
      </div>
    </div>
  );
}

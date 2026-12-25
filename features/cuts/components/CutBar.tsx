"use client";

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import { Slider } from "@/components/ui/Slider";
import { SpeedStepper } from "@/features/player/components/SpeedStepper";
import { clampSpeed, SPEED_PERCENT_STEP, speedToPercent } from "@/features/player/data/playbackSpeed";
import type { CutTransport } from "../data/cutTransport";
import type { CutPlayerState } from "../data/useCutPlayer";
import { formatTime } from "./SectionBlock";

/** Play, seek and speed for the cut. */
export function CutBar({
  transport,
  state,
  duration,
  onToggle,
  playRef,
  children,
}: {
  transport: CutTransport;
  state: CutPlayerState;
  duration: number;
  onToggle: () => void;
  playRef?: React.Ref<HTMLButtonElement>;
  children?: React.ReactNode;
}) {
  const [scrub, setScrub] = useState<number | null>(null);
  const percent = speedToPercent(state.rate);
  const empty = duration <= 0;
  const shown = scrub ?? Math.min(state.position, duration);
  const drop = () => {
    if (scrub !== null) transport.seek(scrub);
    setScrub(null);
  };
  const speed = (by: number) => {
    transport.setRate(clampSpeed((percent + by) / 100));
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule bg-paper px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 md:px-5">
      <Button
        ref={playRef}
        size="icon"
        className="h-12 w-12"
        aria-label={state.playing ? "Pause" : "Play the cut"}
        disabled={empty}
        onClick={onToggle}
      >
        <PlayPauseSymbol playing={state.playing} />
      </Button>
      <span className="w-[88px] text-center text-sm text-ink-muted max-md:mr-auto">
        {formatTime(shown)} / {formatTime(duration)}
      </span>
      <Slider
        scrub
        aria-label="Position in the cut"
        className="min-w-[120px] flex-1 max-md:order-first max-md:basis-full"
        min={0}
        max={Math.max(0.01, duration)}
        step={0.01}
        value={shown}
        disabled={empty}
        onChange={(e) => setScrub(Number(e.target.value))}
        onPointerUp={drop}
        onKeyUp={drop}
        onBlur={drop}
      />
      <SpeedStepper
        percent={percent}
        disabled={empty || state.looping}
        onSlower={() => speed(-SPEED_PERCENT_STEP)}
        onFaster={() => speed(SPEED_PERCENT_STEP)}
      />
      {children}
    </div>
  );
}

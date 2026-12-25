"use client";

import { Play } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { Slider } from "@/components/ui/Slider";
import {
  DEFAULT_SYNTH_TONE,
  SOUND_NAME,
  SYNTH_SOUNDS,
  type SynthTone,
} from "@/features/player/data/synthTone";
import type { SynthToneState } from "@/features/player/data/useSynthTone";

const SLIDERS: ReadonlyArray<{ key: keyof SynthTone; label: string }> = [
  { key: "brightness", label: "Brightness" },
  { key: "low", label: "Low end" },
  { key: "attack", label: "Attack" },
  { key: "grit", label: "Grit" },
];

/** How the synth sounds: the way it's played, then the tone. */
export function SynthToneControls({
  state,
  onSample,
  sampleDisabled,
}: {
  state: SynthToneState;
  /** Plays a few notes in this sound. */
  onSample: () => void;
  sampleDisabled?: boolean;
}) {
  const { sound, settled, tone, setSound, setTone } = state;
  const changed = SLIDERS.some(({ key }) => tone[key] !== DEFAULT_SYNTH_TONE[key]);
  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span className="min-w-0">
          Played with
          {sound === "auto" && (
            <span className="block text-[13px] leading-[18px] text-ink-muted">
              From the tab: {SOUND_NAME[settled]}
            </span>
          )}
        </span>
        <Select
          aria-label="Synth sound"
          variant="plain"
          value={sound}
          options={SYNTH_SOUNDS}
          onChange={setSound}
        />
      </div>
      {settled !== "plain" &&
        SLIDERS.map(({ key, label }) => {
          const name = key === "attack" && settled === "slap" ? "Slap and pop attack" : label;
          const value = `${Math.round(tone[key] * 100)}%`;
          return (
            <label key={key} className="block">
              <span className="flex items-center justify-between text-sm leading-5">
                <span>{name}</span>
                <span className="text-ink-muted">{value}</span>
              </span>
              <Slider
                min={0}
                max={1}
                step={0.05}
                value={tone[key]}
                onChange={(e) => setTone({ ...tone, [key]: Number(e.target.value) })}
                aria-label={name}
                aria-valuetext={value}
              />
            </label>
          );
        })}
      <div className="-mx-2 flex flex-wrap items-center justify-between gap-1">
        <Button variant="ghost" size="sm" onClick={onSample} disabled={sampleDisabled}>
          <Play className="h-4 w-4" />
          Hear it
        </Button>
        {settled !== "plain" && changed && (
          <Button variant="ghost" size="sm" onClick={() => setTone(DEFAULT_SYNTH_TONE)} className="text-ink-muted">
            Reset tone
          </Button>
        )}
      </div>
    </>
  );
}

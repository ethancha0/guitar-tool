"use client";

import { Check, ChevronRight, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { PanelSection } from "@/components/ui/PanelSection";
import { Select } from "@/components/ui/Select";
import { Slider } from "@/components/ui/Slider";
import { SwitchRow } from "@/components/ui/Switch";
import { cn } from "@/lib/cn";
import type { ScoreAppearance, StoredMetronome } from "@/features/library/data/songStore";
import {
  SPEED_PERCENT_MIN,
  SPEED_PERCENT_STEP,
  SPEED_SLIDER_MAX,
} from "@/features/player/data/playbackSpeed";
import { AudioOffsetControl } from "./AudioOffsetControl";
import { LevelControl } from "./LevelControl";
import { SynthToneControls } from "./SynthToneControls";
import type { SynthToneState } from "@/features/player/data/useSynthTone";
import {
  mediaVolumeIsSettable,
  useAudioContextState,
} from "@/features/player/data/audioEngine";

export interface MixerTrack {
  index: number;
  name: string;
  /** 0–1.5 volume multiplier. */
  volume: number;
  muted: boolean;
  soloed: boolean;
}

interface MixerProps {
  /** Speed label (can exceed 100%) and slider position (capped at 100%). */
  speedPercent: number;
  speedSliderPercent: number;
  onSpeedPercent: (percent: number) => void;
  speedDisabled?: boolean;
  tabOnly: boolean;
  onTabOnlyToggle: () => void;
  tabOnlyDisabled?: boolean;
  /** The counting line ("1 & 2 &") under the tab. */
  showCounts: boolean;
  onShowCountsToggle: () => void;
  scoreAppearance: ScoreAppearance;
  /** Colours as drawn now, which follow the theme until one is picked. */
  scoreColors: Pick<
    ScoreAppearance,
    "sheetColor" | "inkColor" | "staffLineColor" | "barNumberColor"
  >;
  onScoreAppearance: (appearance: ScoreAppearance) => void;
  onScoreAppearanceReset: () => void;
  /** A bar of metronome clicks before playback starts. */
  countIn: boolean;
  onCountInToggle: () => void;
  countInDisabled?: boolean;
  /** The click during the song. */
  metronome: StoredMetronome;
  onMetronome: (next: StoredMetronome) => void;
  /** Beats per minute the player hears at the playhead, speed included. */
  heardBpm: number | null;
  offsetMs: number;
  onOffsetChange: (nextMs: number) => void;
  onOffsetReset: () => void;
  onAutoAlign: () => void;
  autoAligning?: boolean;
  hasBacking: boolean;
  /** Moving the tab against the recording. Not on a cut, which goes by the whole song's. */
  canMoveTab: boolean;
  backing: number;
  backingMuted: boolean;
  onBacking: (v: number) => void;
  onBackingMute: (muted: boolean) => void;
  /** Set when this browser has the song's recording without its bass. */
  noBass?: { on: boolean; toggle: () => void };
  /** Synthesized reference tone for the track currently shown in the tab. */
  hasSynth: boolean;
  synth: number;
  synthMuted: boolean;
  onSynth: (v: number) => void;
  onSynthMute: (muted: boolean) => void;
  synthTrackName?: string;
  /** How the synth sounds, and a few notes to hear it by. */
  synthTone: SynthToneState;
  onSynthSample: () => void;
  tracks: MixerTrack[];
  shownTrackIndex: number;
  onShowTrack: (index: number) => void;
  onClose: () => void;
  /** On a phone the playback bar has no room for the Recordings button, so it is here. */
  recordings?: { count: number; onOpen: () => void; onOptions?: () => void };
}

function SettingSlider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className="block">
      <span className="flex items-center justify-between text-sm leading-5">
        <span>{label}</span>
        <span className="text-ink-muted">{format(value)}</span>
      </span>
      <Slider
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        aria-valuetext={format(value)}
      />
    </label>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex h-11 cursor-pointer items-center justify-between gap-3 text-sm">
      {label}
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-12 cursor-pointer rounded-full border border-rule bg-transparent p-0 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
      />
    </label>
  );
}

const NUMBER_FONTS = ["Arial", "Serif", "Georgia", "Verdana"].map((font) => ({
  value: font,
  label: font,
}));

const times = (v: number) => `${v.toFixed(2).replace(/0$/, "")}×`;
const pixels = (v: number) => `${v} px`;

/**
 * Why the levels might not be doing anything.
 *
 * The synth and (on iOS) the recording both play through one `AudioContext`,
 * which browsers keep asleep until a user gesture wakes it — and which iOS
 * additionally parks in `interrupted` after a call or a screen lock. When that
 * happens the sliders move and nothing changes, which is impossible to guess
 * at; saying so beats leaving it silent.
 */
function AudioEngineNote() {
  const state = useAudioContextState();
  if (state === "running") return null;
  return (
    <p className="text-[13px] leading-[18px] text-accent" role="status">
      {state === "interrupted"
        ? "Audio was interrupted by the system. Press play to start it again."
        : "Audio hasn't started yet. Press play to wake it up."}
      {!mediaVolumeIsSettable() &&
        " On iOS the recording level runs through it too."}
    </p>
  );
}

/**
 * Levels, timing and score settings. A panel beside the score on desktop; on
 * phones a bottom sheet that also holds the transport controls that don't fit
 * in the bar.
 */
export function Mixer({
  speedPercent,
  speedSliderPercent,
  onSpeedPercent,
  speedDisabled,
  tabOnly,
  onTabOnlyToggle,
  tabOnlyDisabled,
  showCounts,
  onShowCountsToggle,
  scoreAppearance,
  scoreColors,
  onScoreAppearance,
  onScoreAppearanceReset,
  countIn,
  onCountInToggle,
  countInDisabled,
  metronome,
  onMetronome,
  heardBpm,
  offsetMs,
  onOffsetChange,
  onOffsetReset,
  onAutoAlign,
  autoAligning,
  hasBacking,
  canMoveTab,
  backing,
  backingMuted,
  onBacking,
  onBackingMute,
  noBass,
  hasSynth,
  synth,
  synthMuted,
  onSynth,
  onSynthMute,
  synthTrackName,
  synthTone,
  onSynthSample,
  tracks,
  shownTrackIndex,
  onShowTrack,
  onClose,
  recordings,
}: MixerProps) {
  // A picked colour is saved together with the ones on screen, so the palette
  // someone adjusted in dark mode stays the palette they were looking at.
  const setColor = (change: Partial<typeof scoreColors>) =>
    onScoreAppearance({ ...scoreAppearance, ...scoreColors, ...change });

  return (
    <Panel title="Mixer" onClose={onClose}>
      {recordings && (
        <div className="flex flex-col gap-2 pb-5 md:hidden">
          <button
            type="button"
            onClick={recordings.onOpen}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg bg-ink/[0.045] px-4 text-left text-sm focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent dark:bg-ink/[0.07]"
          >
            <span>Recordings</span>
            <span className="flex items-center gap-1 text-ink-muted">
              {recordings.count}
              <ChevronRight className="h-4 w-4" strokeWidth={2} />
            </span>
          </button>
          {recordings.onOptions && (
            <button
              type="button"
              onClick={recordings.onOptions}
              className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg bg-ink/[0.045] px-4 text-left text-sm focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-accent dark:bg-ink/[0.07]"
            >
              <span>Recording options</span>
              <ChevronRight className="h-4 w-4 text-ink-muted" strokeWidth={2} />
            </button>
          )}
        </div>
      )}
      {(hasBacking || hasSynth) && (
        <PanelSection title="Levels">
          {hasBacking && (
            <LevelControl
              label="Recording"
              volume={backing}
              muted={backingMuted}
              onVolume={onBacking}
              onMuteToggle={() => onBackingMute(!backingMuted)}
            />
          )}
          {noBass && <SwitchRow label="Without the bass" checked={noBass.on} onChange={noBass.toggle} />}
          {hasSynth && (
            <LevelControl
              label={synthTrackName ? `Synth: ${synthTrackName}` : "Synth"}
              volume={synth}
              muted={synthMuted}
              onVolume={onSynth}
              onMuteToggle={() => onSynthMute(!synthMuted)}
            />
          )}
          <AudioEngineNote />
        </PanelSection>
      )}

      {hasSynth && (
        <PanelSection
          title="Synth sound"
          footer="The tone is shared by every song. What it’s played with is saved with this one."
        >
          <SynthToneControls
            state={synthTone}
            onSample={onSynthSample}
            sampleDisabled={synthMuted || synth === 0}
          />
        </PanelSection>
      )}

      <PanelSection title="Playback">
        <SettingSlider
          label="Speed"
          min={SPEED_PERCENT_MIN}
          max={SPEED_SLIDER_MAX}
          step={SPEED_PERCENT_STEP}
          value={speedSliderPercent}
          format={() =>
            heardBpm ? `${speedPercent}% · ${Math.round(heardBpm)} BPM` : `${speedPercent}%`
          }
          onChange={onSpeedPercent}
          disabled={speedDisabled}
        />
        <div>
          <SwitchRow
            label="Count-in"
            detail="One bar of clicks first"
            checked={countIn}
            onChange={onCountInToggle}
            disabled={countInDisabled}
          />
          <SwitchRow
            label="Metronome"
            detail="A click on every beat, with the song"
            checked={metronome.on}
            onChange={() => onMetronome({ ...metronome, on: !metronome.on })}
          />
          {metronome.on && (
            <>
              <SwitchRow
                label="Click the 8th notes too"
                detail="A softer click on each “and”"
                checked={metronome.eighths}
                onChange={() => onMetronome({ ...metronome, eighths: !metronome.eighths })}
              />
              <div className="pb-2">
                <SettingSlider
                  label="Click volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={metronome.volume}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onMetronome({ ...metronome, volume: v })}
                />
              </div>
            </>
          )}
          <SwitchRow
            label="Tab only"
            checked={tabOnly}
            onChange={onTabOnlyToggle}
            disabled={tabOnlyDisabled}
          />
          <SwitchRow
            label="Count under the tab"
            detail="1 & 2 &, in bold where you pluck"
            checked={showCounts}
            onChange={onShowCountsToggle}
            disabled={tabOnlyDisabled}
          />
        </div>
      </PanelSection>

      {hasBacking && canMoveTab && (
        <PanelSection title="Timing">
          <AudioOffsetControl
            offsetMs={offsetMs}
            onChange={onOffsetChange}
            onReset={onOffsetReset}
            onAutoAlign={onAutoAlign}
            autoAligning={autoAligning}
          />
        </PanelSection>
      )}

      {tracks.length > 0 && (
        <PanelSection
          title="Part shown"
          footer="The synth plays the part shown."
        >
          <div className="-mx-2 -my-2">
            {tracks.map((track) => {
              const shown = track.index === shownTrackIndex;
              return (
                <button
                  key={track.index}
                  type="button"
                  aria-pressed={shown}
                  onClick={() => onShowTrack(track.index)}
                  className={cn(
                    "press press-row flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-[15px] hover:bg-ink/[0.05] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
                    shown && "font-semibold",
                  )}
                >
                  <span className="min-w-0 truncate">{track.name}</span>
                  {shown && (
                    <Check className="h-[18px] w-[18px] shrink-0 text-accent" />
                  )}
                </button>
              );
            })}
          </div>
        </PanelSection>
      )}

      <PanelSection
        title="Score"
        action={
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="Reset score appearance"
            title="Reset score appearance"
            onClick={onScoreAppearanceReset}
            className="-mr-2 text-ink-muted"
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
        }
      >
        <SettingSlider
          label="Zoom"
          min={0.75}
          max={2}
          step={0.05}
          value={scoreAppearance.scale}
          format={times}
          onChange={(scale) => onScoreAppearance({ ...scoreAppearance, scale })}
        />
        <SettingSlider
          label="Spacing"
          min={0.35}
          max={2}
          step={0.05}
          value={scoreAppearance.stretch}
          format={times}
          onChange={(stretch) =>
            onScoreAppearance({ ...scoreAppearance, stretch })
          }
        />
        <details className="group">
          <summary className="flex h-11 cursor-pointer list-none items-center justify-between rounded-md text-sm focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
            Numbers and colors
            <ChevronRight className="h-[18px] w-[18px] text-ink-muted transition-transform group-open:rotate-90" />
          </summary>
          <div className="flex flex-col gap-2.5 pt-2">
            <SettingSlider
              label="Tab numbers"
              min={10}
              max={22}
              step={1}
              value={scoreAppearance.tabNumberSize}
              format={pixels}
              onChange={(tabNumberSize) =>
                onScoreAppearance({ ...scoreAppearance, tabNumberSize })
              }
            />
            <SettingSlider
              label="Bar numbers"
              min={9}
              max={18}
              step={1}
              value={scoreAppearance.barNumberSize}
              format={pixels}
              onChange={(barNumberSize) =>
                onScoreAppearance({ ...scoreAppearance, barNumberSize })
              }
            />
            <div className="flex items-center justify-between gap-3 text-sm">
              Number font
              <Select
                variant="plain"
                aria-label="Number font"
                value={scoreAppearance.numberFontFamily}
                onChange={(numberFontFamily) =>
                  onScoreAppearance({ ...scoreAppearance, numberFontFamily })
                }
                options={NUMBER_FONTS}
              />
            </div>
            <div>
              <ColorField
                label="Sheet"
                value={scoreColors.sheetColor}
                onChange={(sheetColor) => setColor({ sheetColor })}
              />
              <ColorField
                label="Notes"
                value={scoreColors.inkColor}
                onChange={(inkColor) => setColor({ inkColor })}
              />
              <ColorField
                label="Staff lines"
                value={scoreColors.staffLineColor}
                onChange={(staffLineColor) => setColor({ staffLineColor })}
              />
              <ColorField
                label="Bar numbers"
                value={scoreColors.barNumberColor}
                onChange={(barNumberColor) => setColor({ barNumberColor })}
              />
            </div>
          </div>
        </details>
      </PanelSection>
    </Panel>
  );
}

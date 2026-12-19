"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { runCalibration } from "@/features/player/data/playAlong/calibrate";
import { centsText, midiName } from "@/features/player/data/playAlong/describe";
import {
  GOAL_MAX,
  PLAY_STYLES,
  PLAYER_LEVELS,
  type InputChannel,
  type PlayerLevel,
  type PlayStyle,
} from "@/features/player/data/playAlong/playAlongSettings";
import {
  TIMING_WINDOW_CONFIG,
  TIMING_WINDOWS,
  type TimingWindow,
} from "@/features/player/data/playAlong/playAlongSession";
import { STOP_MODES, type StopMode } from "@/features/player/data/playAlong/stability";
import {
  useInputMeter,
  type usePlayAlong,
} from "@/features/player/data/playAlong/usePlayAlong";
import { cn } from "@/lib/cn";

type PlayAlong = ReturnType<typeof usePlayAlong>;

const CHANNELS: { id: InputChannel; label: string }[] = [
  { id: "left", label: "Input 1" },
  { id: "right", label: "Input 2" },
  { id: "both", label: "Both" },
];
const STOP_LABEL: Record<StopMode, string> = {
  off: "Off",
  relaxed: "Relaxed",
  normal: "Normal",
  strict: "Strict",
};
const STOP_HELP: Record<StopMode, string> = {
  off: "Plays to the end, however it goes.",
  relaxed: "Ends the run only when most notes are slipping.",
  normal: "Ends the run when about half your recent notes slip.",
  strict: "Ends the run after a short rough patch.",
};
const LISTEN_OPTIONS: { id: "timing" | "notes"; label: string }[] = [
  { id: "timing", label: "Timing only" },
  { id: "notes", label: "Timing and notes" },
];
const LISTEN_HELP = {
  timing: "Any pluck on the beat counts, whichever note it is.",
  notes:
    "Plucks also need the right note. One it can’t make out still counts for its timing.",
};
const TIMING_LABEL: Record<TimingWindow, string> = {
  tight: "Tight",
  normal: "Normal",
  relaxed: "Relaxed",
  loose: "Loose",
};
function timingHelp(w: TimingWindow): string {
  const c = TIMING_WINDOW_CONFIG[w];
  const ms = (sec: number) => Math.round(sec * 1000);
  return `Perfect within ${ms(c.perfectSec)} ms of the beat, good within ${ms(c.goodSec)} ms, and counted up to ${ms(c.hitWindowSec)} ms off.`;
}
const METER_BARS = 24;

const LEVEL_LABEL: Record<PlayerLevel, string> = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};
const STYLE_LABEL: Record<PlayStyle, string> = { fingers: "Fingers", pick: "Pick", slap: "Slap" };

/** Like `Segmented`, but any number can be on (or none). */
function Toggles<T extends string>({
  label,
  values,
  options,
  onChange,
}: {
  label: string;
  values: readonly T[];
  options: { id: T; label: string }[];
  onChange: (v: T[]) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-2">
      {options.map((o) => {
        const on = values.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? values.filter((v) => v !== o.id) : [...values, o.id])}
            className={cn(
              "h-[38px] rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
              on ? "bg-ink text-paper" : "bg-fill text-ink-muted",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-full bg-fill p-[3px]">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "h-[38px] rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
            value === o.id ? "bg-segment text-ink shadow-sm" : "text-ink-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Pick the interface and channel, check the level, tune up, measure delay, and
 * choose how readily a run stops early. The input opens as soon as this does,
 * so the meter and tuner are live.
 */
export function PlayAlongSetupDialog({
  open,
  onOpenChange,
  pa,
  tuning,
  hasBacking,
  trackReady,
  onStart,
  purpose = "play-along",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pa: PlayAlong;
  /** Open-string MIDI numbers of the shown part, low to high. */
  tuning: number[];
  hasBacking: boolean;
  trackReady: boolean;
  onStart: () => void;
  /** Recording only needs the input and its timing, not the scoring choices. */
  purpose?: "play-along" | "record";
}) {
  const recordOnly = purpose === "record";
  const live = pa.inputStatus === "live";
  const { level, reading } = useInputMeter(pa.input, open && live);
  const [tuned, setTuned] = useState<Set<number>>(new Set());
  const [string, setString] = useState(0);
  const [clicks, setClicks] = useState<number | null>(null);
  const [calMessage, setCalMessage] = useState<string | null>(null);
  const opened = useRef(false);

  useEffect(() => {
    if (open && !opened.current && pa.inputStatus !== "live" && pa.inputStatus !== "starting") {
      void pa.openInput();
    }
    opened.current = open;
    if (!open) setTuned(new Set());
    // Only on open/close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The string being plucked follows the tuner; a string within 5 cents is done.
  useEffect(() => {
    if (!reading) return;
    const i = tuning.indexOf(reading.midi);
    if (i < 0) return;
    setString(i);
    if (Math.abs(reading.cents) <= 5) setTuned((t) => (t.has(i) ? t : new Set(t).add(i)));
  }, [reading, tuning]);

  const lit = Math.round(Math.min(1, level * 2.2) * METER_BARS);
  const key = pa.deviceKey();
  const saved = pa.settings.latencyMs[key];
  const measuring = clicks !== null;

  async function measure() {
    setCalMessage(null);
    setClicks(0);
    try {
      const r = await runCalibration(pa.input, setClicks);
      if (r.ok) {
        pa.updateSettings({ latencyMs: { ...pa.settings.latencyMs, [key]: r.offsetMs } });
      } else {
        setCalMessage(
          r.reason === "too-few"
            ? "We only heard a few plucks. Pluck any string right on each click and try again."
            : "The plucks were not steady enough to measure. Try again, right on each click.",
        );
      }
    } catch {
      setCalMessage("Could not play the clicks.");
    } finally {
      setClicks(null);
    }
  }

  const err = pa.inputError;
  const noInput = pa.inputStatus === "error";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-32px)] max-w-[600px] gap-6 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Set up your bass</DialogTitle>
          <DialogDescription>
            Plug your bass into your audio interface. Use the interface’s direct monitoring to hear
            yourself, since the app doesn’t play your bass back.
          </DialogDescription>
        </DialogHeader>

        {!hasBacking && (
          <p role="alert" className="rounded-lg bg-accent-wash px-4 py-3 text-[15px] text-accent">
            This song has no recording yet. Import one in the mixer, then{" "}
            {recordOnly ? "record" : "play along"}.
          </p>
        )}

        {noInput ? (
          <section role="alert" className="flex flex-col items-start gap-2.5 rounded-lg border border-rule p-5">
            <h3 className="text-[17px] font-semibold">
              {err?.kind === "denied" ? "The input is blocked" : "No audio input found"}
            </h3>
            <p className="text-[15px] leading-[22px] text-ink-muted">
              {err?.message ?? "Plug in your interface and look again."}
            </p>
            <Button onClick={() => void pa.openInput()}>Look again</Button>
          </section>
        ) : (
          <section className="flex flex-col gap-3">
            <h3 className="text-[17px] font-semibold">Input</h3>
            {pa.devices.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-rule">
                {pa.devices.map((d, i) => {
                  const on = (pa.settings.deviceId || pa.input.deviceId) === d.deviceId;
                  return (
                    <button
                      key={d.deviceId}
                      type="button"
                      aria-pressed={on}
                      onClick={() => void pa.selectDevice(d.deviceId)}
                      className={cn(
                        "flex min-h-[60px] w-full items-center justify-between gap-3 px-4 text-left text-[15px] focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-accent",
                        i > 0 && "border-t border-rule",
                        on && "font-semibold",
                      )}
                    >
                      <span className="min-w-0 truncate">{d.label}</span>
                      {on && <Check className="h-5 w-5 shrink-0 text-accent" strokeWidth={2.25} />}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Segmented
                label="Channel"
                value={pa.settings.channel}
                options={CHANNELS}
                onChange={pa.selectChannel}
              />
              <div className="flex items-center gap-3 text-sm">
                <span aria-hidden className="flex gap-[3px]">
                  {Array.from({ length: METER_BARS }, (_, i) => (
                    <span key={i} className={cn("h-5 w-[3px] rounded-sm", i < lit ? "bg-ink" : "bg-track")} />
                  ))}
                </span>
                <span className="min-w-[76px]" role="status">
                  {!live ? "Opening…" : lit > 10 ? "Good level" : lit > 2 ? "A bit quiet" : "No signal"}
                </span>
              </div>
            </div>
          </section>
        )}

        <section className={cn("flex flex-col gap-3.5", !live && "pointer-events-none opacity-40")}>
          <h3 className="text-[17px] font-semibold">Tuning</h3>
          <div className="flex items-center gap-6">
            <span className="w-[72px] text-5xl font-bold leading-[52px] tracking-[-0.032em]">
              {reading ? midiName(reading.midi).replace(/\d/, "") : "–"}
            </span>
            <div className="min-w-0 flex-1">
              <div aria-hidden className="relative h-6">
                <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-track" />
                <span className="absolute left-1/2 top-0.5 h-5 w-[2px] -translate-x-1/2 rounded-full bg-ink-muted" />
                {reading && (
                  <span
                    className={cn(
                      "absolute top-1 h-4 w-4 -translate-x-1/2 rounded-full",
                      Math.abs(reading.cents) <= 5 ? "bg-mark-mint" : "bg-ink",
                    )}
                    style={{ left: `${50 + Math.max(-50, Math.min(50, reading.cents)) * 0.9}%` }}
                  />
                )}
              </div>
              <p className="mt-1 text-center text-sm text-ink-muted" role="status">
                {reading ? centsText(reading.cents) : live ? "Pluck a string" : "Waiting for an input"}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="Strings">
            {tuning.map((m, i) => (
              <div
                key={i}
                aria-label={`${midiName(m)} string${tuned.has(i) ? ", in tune" : ""}`}
                className={cn(
                  "flex h-11 items-center justify-center gap-1.5 rounded-md text-[15px] font-semibold",
                  string === i && live ? "bg-segment" : "bg-fill",
                )}
              >
                {midiName(m).replace(/\d/, "")}
                {tuned.has(i) && <Check className="h-4 w-4 text-mark-mint" strokeWidth={2.5} />}
              </div>
            ))}
          </div>
        </section>

        <section className={cn("flex items-center justify-between gap-6", !live && "pointer-events-none opacity-40")}>
          <div className="min-w-0">
            <h3 className="text-[17px] font-semibold">
              {measuring ? `Pluck along, ${clicks} of 12` : "Timing"}
            </h3>
            <p className="mt-1 text-sm leading-5 text-ink-muted">
              {calMessage ??
                (measuring
                  ? "Any string, right on each click."
                  : saved !== undefined
                    ? `Your setup adds ${saved} ms. Scores already allow for it.`
                    : "Pluck along to 12 clicks to measure your setup.")}
            </p>
          </div>
          <Button variant="secondary" disabled={!live || measuring} onClick={() => void measure()} className="min-w-[148px]">
            {measuring ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {measuring ? "Listening" : saved !== undefined ? "Measure again" : "Measure"}
          </Button>
        </section>

        {!recordOnly && (
          <>
            <section className="flex flex-col gap-3">
              <div>
                <h3 className="text-[17px] font-semibold">Listen for</h3>
                <p className="mt-1 text-sm leading-5 text-ink-muted">
                  {LISTEN_HELP[pa.settings.checkNotes ? "notes" : "timing"]}
                </p>
              </div>
              <Segmented
                label="Listen for"
                value={pa.settings.checkNotes ? "notes" : "timing"}
                options={LISTEN_OPTIONS}
                onChange={(v) => pa.updateSettings({ checkNotes: v === "notes" })}
              />
            </section>

            <section className="flex flex-col gap-3">
              <div>
                <h3 className="text-[17px] font-semibold">Timing window</h3>
                <p className="mt-1 text-sm leading-5 text-ink-muted">
                  {timingHelp(pa.settings.timingWindow)}
                </p>
              </div>
              <Segmented
                label="Timing window"
                value={pa.settings.timingWindow}
                options={TIMING_WINDOWS.map((w) => ({ id: w, label: TIMING_LABEL[w] }))}
                onChange={(timingWindow) => pa.updateSettings({ timingWindow })}
              />
            </section>

            <section className="flex flex-col gap-3">
              <div>
                <h3 className="text-[17px] font-semibold">Stop early</h3>
                <p className="mt-1 text-sm leading-5 text-ink-muted">{STOP_HELP[pa.settings.stopMode]}</p>
              </div>
              <Segmented
                label="Stop early"
                value={pa.settings.stopMode}
                options={STOP_MODES.map((m) => ({ id: m, label: STOP_LABEL[m] }))}
                onChange={(stopMode) => pa.updateSettings({ stopMode })}
              />
            </section>

            <section className="flex flex-col gap-3">
              <div>
                <h3 className="text-[17px] font-semibold">Quick tips</h3>
                <p className="mt-1 text-sm leading-5 text-ink-muted">
                  {pa.settings.quickTips
                    ? "After each run, stop and loop, the coach says what to practise next."
                    : "Results only, no coaching tips."}
                </p>
              </div>
              <Segmented
                label="Quick tips after each run"
                value={pa.settings.quickTips ? "on" : "off"}
                options={[
                  { id: "on", label: "On" },
                  { id: "off", label: "Off" },
                ]}
                onChange={(v) => pa.updateSettings({ quickTips: v === "on" })}
              />
            </section>

            {pa.settings.quickTips && (
              <section className="flex flex-col gap-3">
                <div>
                  <h3 className="text-[17px] font-semibold">About me</h3>
                  <p className="mt-1 text-sm leading-5 text-ink-muted">
                    Optional. Helps the coach fit its advice to you.
                  </p>
                </div>
                <Toggles
                  label="Level"
                  values={pa.settings.profile.level ? [pa.settings.profile.level] : []}
                  options={PLAYER_LEVELS.map((l) => ({ id: l, label: LEVEL_LABEL[l] }))}
                  onChange={(v) =>
                    pa.updateSettings({
                      profile: {
                        ...pa.settings.profile,
                        // One level at a time: the newest pick wins, and tapping it again clears it.
                        level: v.find((l) => l !== pa.settings.profile.level) ?? null,
                      },
                    })
                  }
                />
                <Toggles
                  label="How you play"
                  values={pa.settings.profile.style}
                  options={PLAY_STYLES.map((s) => ({ id: s, label: STYLE_LABEL[s] }))}
                  onChange={(style) =>
                    pa.updateSettings({ profile: { ...pa.settings.profile, style } })
                  }
                />
                <Input
                  aria-label="Your goal"
                  placeholder="Your goal, e.g. tighter funk grooves"
                  maxLength={GOAL_MAX}
                  value={pa.settings.profile.goal}
                  onChange={(e) =>
                    pa.updateSettings({ profile: { ...pa.settings.profile, goal: e.target.value } })
                  }
                />
              </section>
            )}

          </>
        )}

        <DialogFooter className="border-t border-rule pt-5">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!live || !hasBacking || (!recordOnly && !trackReady)}
            onClick={onStart}
          >
            {recordOnly ? "Start recording" : "Start playing"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

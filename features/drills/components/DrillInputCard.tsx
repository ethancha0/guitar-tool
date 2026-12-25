"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useInputMeter } from "@/features/player/data/playAlong/usePlayAlong";
import type { InputChannel } from "@/features/player/data/playAlong/playAlongSettings";
import { TOO_LOUD_TEXT } from "@/features/player/components/playAlong/InputLevel";
import { cn } from "@/lib/cn";
import type { useDrillInput } from "../data/useDrillInput";

type DrillInput = ReturnType<typeof useDrillInput>;

export const CHANNELS: { value: InputChannel; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "left", label: "Input 1" },
  { value: "right", label: "Input 2" },
  { value: "both", label: "Both inputs" },
];
const METER_BARS = 20;

/** Pick the interface, check the level, and measure the timing. */
export function DrillInputCard({ d, disabled }: { d: DrillInput; disabled?: boolean }) {
  const live = d.status === "live";
  const { level, tooLoud } = useInputMeter(d.input, live);
  const lit = Math.round(Math.min(1, level * 2.2) * METER_BARS);

  // Open the input as soon as the page does, like the Play Along setup. Only if nothing
  // has yet: the coach moves this card once the input is ready, and opening it again there
  // made it not ready, which moved the card back, for ever.
  useEffect(() => {
    if (d.status === "off") void d.open();
    // Once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (d.status === "error") {
    return (
      <section role="alert" className="flex flex-col items-start gap-2.5 rounded-lg border border-rule p-4">
        <h2 className="text-[17px] font-semibold">
          {d.error?.kind === "denied" ? "The input is blocked" : "No audio input found"}
        </h2>
        <p className="text-[15px] leading-[22px] text-ink-muted">
          {d.error?.message ?? "Plug in your interface and look again."}
        </p>
        <Button onClick={() => void d.open()}>Look again</Button>
      </section>
    );
  }

  const deviceId = d.settings.deviceId || d.input.deviceId;
  const measuring = d.measuring !== null;
  return (
    <section className={cn("flex flex-col gap-3 rounded-lg border border-rule p-4", disabled && "pointer-events-none opacity-50")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[17px] font-semibold">Your bass</h2>
        {d.devices.length > 0 && (
          <Select
            aria-label="Input"
            value={d.devices.some((x) => x.deviceId === deviceId) ? deviceId : d.devices[0].deviceId}
            onChange={(id) => void d.selectDevice(id)}
            options={d.devices.map((x) => ({ value: x.deviceId, label: x.label }))}
          />
        )}
        <Select aria-label="Channel" value={d.settings.channel} onChange={d.selectChannel} options={CHANNELS} />
      </div>
      <div className="flex items-center gap-3 text-sm">
        <span aria-hidden className="flex gap-[3px]">
          {Array.from({ length: METER_BARS }, (_, i) => (
            <span key={i} className={cn("h-4 w-[3px] rounded-sm", i < lit ? "bg-ink" : "bg-track")} />
          ))}
        </span>
        <span role="status">{!live ? "Opening…" : tooLoud ? TOO_LOUD_TEXT : lit > 8 ? "Good level" : lit > 2 ? "A bit quiet" : "Pluck a string"}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm leading-5 text-ink-muted">
          {d.measureMessage ??
            (measuring
              ? `Pluck any string right on each click: ${d.measuring} of 12.`
              : d.savedLatencyMs !== undefined
                ? `Timing measured: your setup adds ${d.savedLatencyMs} ms, and grades allow for it.`
                : "Measure your timing once, so early and late are right.")}
        </p>
        <Button variant="secondary" size="sm" disabled={!live || measuring} onClick={() => void d.measure()}>
          {measuring && <Loader2 className="h-4 w-4 animate-spin" />}
          {measuring ? "Listening" : d.savedLatencyMs !== undefined ? "Measure again" : "Measure timing"}
        </Button>
      </div>
    </section>
  );
}

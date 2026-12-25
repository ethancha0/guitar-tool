"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BassInput,
  describeInputError,
  InputError,
  listInputDevices,
  type InputDevice,
} from "@/features/player/data/playAlong/bassInput";
import { useMediaVolumeSettable } from "@/features/player/data/audioEngine";
import { runCalibration } from "@/features/player/data/playAlong/calibrate";
import {
  DEFAULT_PLAY_ALONG_SETTINGS,
  loadPlayAlongSettings,
  sanitizePlayAlongSettings,
  savePlayAlongSettings,
  type InputChannel,
  type PlayAlongSettings,
} from "@/features/player/data/playAlong/playAlongSettings";

export type InputStatus = "off" | "starting" | "live" | "error";

/**
 * The bass input for drills. Shares Play Along's saved settings, so the
 * interface, channel and measured timing chosen there carry over, and a
 * measurement taken here is used there too.
 */
export function useDrillInput() {
  const [settings, setSettings] = useState<PlayAlongSettings>(DEFAULT_PLAY_ALONG_SETTINGS);
  const settable = useMediaVolumeSettable();
  // Again once it is known which delays count here; see `latencyClock`.
  useEffect(() => setSettings(loadPlayAlongSettings()), [settable]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [input] = useState(() => new BassInput());
  const [status, setStatus] = useState<InputStatus>("off");
  const [error, setError] = useState<InputError | null>(null);
  const [devices, setDevices] = useState<InputDevice[]>([]);
  const [measuring, setMeasuring] = useState<number | null>(null);
  const [measureMessage, setMeasureMessage] = useState<string | null>(null);

  const update = useCallback((patch: Partial<PlayAlongSettings>) => {
    setSettings((prev) => {
      const next = sanitizePlayAlongSettings({ ...prev, ...patch });
      savePlayAlongSettings(next);
      return next;
    });
  }, []);

  const open = useCallback(
    async (override?: Partial<Pick<PlayAlongSettings, "deviceId" | "channel">>) => {
      const s = { ...loadPlayAlongSettings(), ...override };
      setStatus("starting");
      try {
        await input.start({ deviceId: s.deviceId, channel: s.channel, minFreq: 30 });
        setError(null);
        setStatus("live");
      } catch (err) {
        setError(describeInputError(err));
        setStatus("error");
      }
      try {
        setDevices(await listInputDevices());
      } catch {
        setDevices([]);
      }
    },
    [input],
  );

  useEffect(
    () =>
      input.onEnded(() => {
        setError(new InputError("no-device", "The input was unplugged."));
        setStatus("error");
      }),
    [input],
  );
  useEffect(() => () => void input.stop(), [input]);
  // Something was plugged in, or the computer's default input was changed.
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const relist = () => void listInputDevices().then(setDevices, () => {});
    media.addEventListener("devicechange", relist);
    return () => media.removeEventListener("devicechange", relist);
  }, []);

  const deviceKey = useCallback(
    () => input.deviceId || settingsRef.current.deviceId || "default",
    [input],
  );
  /** Round-trip delay to take off every pluck, seconds. */
  const latencySec = useCallback(() => {
    const saved = settingsRef.current.latencyMs[deviceKey()];
    return saved !== undefined ? saved / 1000 : input.estimatedLatencySec;
  }, [deviceKey, input]);

  const selectDevice = useCallback(
    async (deviceId: string) => {
      update({ deviceId });
      await open({ deviceId });
    },
    [open, update],
  );

  const selectChannel = useCallback(
    (channel: InputChannel) => {
      update({ channel });
      input.setChannel(channel);
    },
    [input, update],
  );

  /** Pluck along to 12 clicks, and save the delay for this input. */
  const measure = useCallback(async () => {
    setMeasureMessage(null);
    setMeasuring(0);
    try {
      const r = await runCalibration(input, setMeasuring);
      if (r.ok) {
        update({ latencyMs: { ...settingsRef.current.latencyMs, [deviceKey()]: r.offsetMs } });
      } else {
        setMeasureMessage(
          r.reason === "too-few"
            ? "Only a few plucks came through. Pluck right on each click and try again."
            : "The plucks were not steady enough. Try again, right on each click.",
        );
      }
    } catch {
      setMeasureMessage("Could not play the clicks.");
    } finally {
      setMeasuring(null);
    }
  }, [deviceKey, input, update]);

  return {
    input,
    settings,
    status,
    error,
    devices,
    open,
    selectDevice,
    selectChannel,
    latencySec,
    measure,
    measuring,
    measureMessage,
    /** The delay saved for this input, ms, or undefined when never measured. */
    savedLatencyMs: settings.latencyMs[status === "live" ? deviceKey() : settings.deviceId || "default"],
  };
}

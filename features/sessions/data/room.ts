"use client";

import { useEffect, useState } from "react";
import { mbPerMinute, type VideoQuality } from "@/features/player/data/playAlong/cameraQuality";

const SOUND_BYTES_PER_HOUR = 48_000 * 3 * 3600;

/** Roughly what an hour of session takes on disk. */
export const bytesPerHour = (video: VideoQuality | null) => (video ? mbPerMinute(video) * 60 * 1e6 : SOUND_BYTES_PER_HOUR);

/** What the browser may still store here, or null when it doesn't say. Read once, when shown. */
export function useFreeSpace(): number | null {
  const [free, setFree] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    void navigator.storage
      ?.estimate?.()
      .then((e) => !gone && e.quota !== undefined && setFree(Math.max(0, e.quota - (e.usage ?? 0))))
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);
  return free;
}

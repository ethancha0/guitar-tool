"use client";

import { useEffect } from "react";

/**
 * Keeps the screen on while `active`. Someone playing doesn't touch the phone,
 * so it would lock part way through a song, which also ends a recording.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let released = false;
    let lock: WakeLockSentinel | null = null;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          if (released) void l.release();
          else lock = l;
        })
        // Refused in battery saver: the screen follows the phone's own setting.
        .catch(() => undefined);
    };
    ask();
    // The browser drops the lock whenever the page is hidden.
    document.addEventListener("visibilitychange", ask);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [active]);
}

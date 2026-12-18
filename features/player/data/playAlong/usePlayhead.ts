"use client";

import { useEffect, useState } from "react";

/** Polls `position` every frame while `active`, for a moving playhead. */
export function usePlayhead(position: () => number | null, active: boolean): number | null {
  const [pos, setPos] = useState<number | null>(null);
  useEffect(() => {
    if (!active) {
      setPos(null);
      return;
    }
    let raf = 0;
    const tick = () => {
      setPos(position());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [position, active]);
  return pos;
}

"use client";

/**
 * Clean bass versions of recordings, rendered once each when first wanted and
 * kept while the recording is. See `cleanBassRender.ts`.
 */

import { useEffect, useRef, useState } from "react";
import { renderCleanBass } from "./cleanBassRender";
import type { Recording } from "./recordings";

export function useCleanBass(recordings: readonly Recording[], want: Recording | null) {
  const cache = useRef(new Map<number, Float32Array>());
  const [, setVersion] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
  const busy = useRef(new Set<number>());

  // Forget the ones that were deleted or dropped.
  useEffect(() => {
    const ids = new Set(recordings.map((r) => r.id));
    for (const id of cache.current.keys()) if (!ids.has(id)) cache.current.delete(id);
  }, [recordings]);

  useEffect(() => {
    if (!want || cache.current.has(want.id) || busy.current.has(want.id) || failed.has(want.id)) {
      return;
    }
    const id = want.id;
    busy.current.add(id);
    const started = performance.now();
    renderCleanBass(want)
      .then((clean) => {
        cache.current.set(id, clean);
        if (process.env.NODE_ENV !== "production") {
          console.debug(
            `[cleanBass] ${(want.samples.length / want.sampleRate).toFixed(1)} s rendered in ${Math.round(performance.now() - started)} ms`,
          );
        }
      })
      .catch((err) => {
        console.error("[cleanBass] could not render", err);
        setFailed((f) => new Set(f).add(id));
      })
      .finally(() => {
        busy.current.delete(id);
        setVersion((v) => v + 1);
      });
  }, [want, failed]);

  return {
    clean: want ? (cache.current.get(want.id) ?? null) : null,
    rendering: want !== null && !cache.current.has(want.id) && !failed.has(want.id),
    failed: want !== null && failed.has(want.id),
  };
}

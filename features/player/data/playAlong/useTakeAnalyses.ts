"use client";

import { useEffect, useRef, useState } from "react";
import { analyzeTakeAsync } from "./analyzeTakeAsync";
import type { TakeAnalysis } from "./takeAnalysis";
import { takeAnalysisNotes, type Take } from "./takes";

/** Each take's sound analysis, measured once as it arrives, by take id. */
export function useTakeAnalyses(takes: readonly Take[]): ReadonlyMap<number, TakeAnalysis> {
  const [done, setDone] = useState<ReadonlyMap<number, TakeAnalysis>>(new Map());
  const started = useRef(new Set<number>());

  useEffect(() => {
    const ids = new Set(takes.map((t) => t.id));
    // Forget takes that were dropped, so memory follows the takes kept.
    setDone((prev) => {
      if ([...prev.keys()].every((id) => ids.has(id))) return prev;
      return new Map([...prev].filter(([id]) => ids.has(id)));
    });
    for (const take of takes) {
      if (started.current.has(take.id)) continue;
      started.current.add(take.id);
      analyzeTakeAsync({
        samples: take.samples,
        sampleRate: take.sampleRate,
        notes: takeAnalysisNotes(take),
      })
        .then((a) => setDone((prev) => new Map(prev).set(take.id, a)))
        .catch((err) => console.error("[takeAnalysis] could not measure the take", err));
    }
  }, [takes]);

  return done;
}

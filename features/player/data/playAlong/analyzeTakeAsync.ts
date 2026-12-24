"use client";

import { analyzeTake, type AnalysisNote, type TakeAnalysis } from "./takeAnalysis";

/**
 * `analyzeTake` in a Web Worker, so measuring a long take never stalls the
 * score. Falls back to the main thread where workers are unavailable or fail.
 */

let worker: Worker | null | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (a: TakeAnalysis) => void; fallback: () => void }>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker =
      typeof Worker === "undefined"
        ? null
        : new Worker(new URL("./takeAnalysis.worker.ts", import.meta.url), { type: "module" });
  } catch {
    worker = null;
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent<{ id: number; result?: TakeAnalysis; error?: string }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.result) w.resolve(e.data.result);
      else w.fallback();
    };
    worker.onerror = () => {
      // A worker that cannot load fails every job: finish them here instead.
      worker?.terminate();
      worker = null;
      for (const w of waiting.values()) w.fallback();
      waiting.clear();
    };
  }
  return worker;
}

export function analyzeTakeAsync(input: {
  samples: Float32Array;
  sampleRate: number;
  notes: readonly AnalysisNote[];
}): Promise<TakeAnalysis> {
  const w = getWorker();
  const run = () => analyzeTake(input);
  if (!w) return Promise.resolve().then(run);
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, {
      resolve,
      fallback: () => {
        try {
          resolve(run());
        } catch (err) {
          reject(err);
        }
      },
    });
    // A copy: the take keeps its samples for playback.
    w.postMessage({ id, samples: input.samples, sampleRate: input.sampleRate, notes: [...input.notes] });
  });
}

/// <reference lib="webworker" />
/**
 * Runs the sound analysis off the main thread, so the score keeps scrolling
 * while a long take is measured. See `analyzeTakeAsync`.
 */
import { analyzeTake, type AnalysisNote } from "./takeAnalysis";

interface Request {
  id: number;
  samples: Float32Array;
  sampleRate: number;
  notes: AnalysisNote[];
}

self.onmessage = (e: MessageEvent<Request>) => {
  const { id, samples, sampleRate, notes } = e.data;
  try {
    const result = analyzeTake({ samples, sampleRate, notes });
    (self as unknown as Worker).postMessage({ id, result }, [result.envelopeDb.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) });
  }
};

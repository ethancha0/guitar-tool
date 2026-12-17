/**
 * A short WAV of evenly spaced clicks for latency calibration. Played through an
 * `<audio>` element, the same path as a song, so the measured delay is the one
 * scoring has to cancel. Pure: returns the file bytes and where each click is.
 */

import { encodeWav } from "./wav";

export interface ClickWav {
  bytes: Uint8Array<ArrayBuffer>;
  /** When each click starts, seconds from the start of the file. */
  clickTimes: number[];
  durationSec: number;
}

export function makeClickWav(
  count: number,
  intervalSec: number,
  leadInSec = 1,
  sampleRate = 44100,
): ClickWav {
  const durationSec = leadInSec + count * intervalSec + 0.5;
  const samples = Math.round(durationSec * sampleRate);
  const pcm = new Int16Array(samples);
  const clickTimes: number[] = [];
  const clickLen = Math.round(0.03 * sampleRate);
  for (let c = 0; c < count; c++) {
    const t = leadInSec + c * intervalSec;
    clickTimes.push(t);
    const start = Math.round(t * sampleRate);
    for (let i = 0; i < clickLen && start + i < samples; i++) {
      const env = Math.exp((-6 * i) / clickLen);
      pcm[start + i] = Math.round(0.8 * 32767 * env * Math.sin((2 * Math.PI * 1000 * i) / sampleRate));
    }
  }

  return { bytes: encodeWav(pcm, sampleRate), clickTimes, durationSec };
}

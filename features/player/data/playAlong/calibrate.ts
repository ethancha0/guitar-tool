"use client";

import { AudioClock } from "@/features/player/data/audioClock";
import { getAudioContext, playLikeASong, unlockAudio } from "@/features/player/data/audioEngine";
import type { BassInput } from "./bassInput";
import { makeClickWav } from "./clickWav";
import {
  CALIBRATION_CLICKS,
  CALIBRATION_INTERVAL_SEC,
  computeCalibration,
  type CalibrationResult,
} from "./latencyCalibration";

/**
 * Plays 12 clicks through an `<audio>` element while the player plucks along,
 * then measures the delay between each click and its pluck. Both are stamped on
 * the element's own clock, so the answer includes the output path the songs use.
 * Call from a click: it has to start audio.
 */
export async function runCalibration(
  input: BassInput,
  onProgress?: (clicksPassed: number) => void,
): Promise<CalibrationResult> {
  const ctx = unlockAudio() ?? getAudioContext();
  if (!ctx) throw new Error("This browser cannot play audio.");

  const wav = makeClickWav(CALIBRATION_CLICKS, CALIBRATION_INTERVAL_SEC);
  const url = URL.createObjectURL(new Blob([wav.bytes as BlobPart], { type: "audio/wav" }));
  const audio = new Audio(url);
  audio.preload = "auto";
  playLikeASong(audio);
  const clock = new AudioClock(audio, { context: ctx, settle: true });
  const plucks: number[] = [];
  // Only timing matters here, so every attack counts, whether or not its note
  // could be named.
  const off = input.onOnset((time) => {
    if (!audio.paused) plucks.push(clock.mediaTimeAt(time));
  });

  try {
    await audio.play();
    let shown = 0;
    await new Promise<void>((resolve) => {
      const poll = window.setInterval(() => {
        const passed = wav.clickTimes.filter((t) => t < clock.now()).length;
        if (passed !== shown) {
          shown = passed;
          onProgress?.(passed);
        }
      }, 80);
      audio.addEventListener(
        "ended",
        () => {
          window.clearInterval(poll);
          resolve();
        },
        { once: true },
      );
    });
    return computeCalibration(wav.clickTimes, plucks);
  } finally {
    off();
    clock.dispose();
    audio.pause();
    URL.revokeObjectURL(url);
  }
}

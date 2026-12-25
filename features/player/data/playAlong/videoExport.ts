"use client";

/**
 * Save video: the camera clip with what the panel plays under it (your bass,
 * raw or clean, and the song when "With the song" is on), as one file.
 *
 * Made by playing the take through once and recording it, so it takes as long
 * as the take. A hidden tab still finishes, but browsers slow its timers to
 * about once a second, so the picture stutters: keep the tab in front.
 * Playing it is what puts the song in at the right speed and place, the same
 * way the panel does, with no second copy of that logic.
 */

import { videoBits } from "./cameraQuality";
import { EXPORT_TYPES, pickVideoType, videoTimeAt, type RecordingVideo } from "./videoTake";

/** Longest side of the saved picture. */
const MAX_SIDE = 1920;
/** How far the picture may drift from the sound before it is moved back. */
export const VIDEO_DRIFT_SEC = 0.12;
/** How long to wait for the take to start sounding. */
const START_TIMEOUT_MS = 5000;

export interface VideoExportOptions {
  ctx: AudioContext;
  video: RecordingVideo;
  durationSec: number;
  /** Starts the take from 0, with everything it sounds also going to `tap`. */
  play: (tap: AudioNode) => void;
  /** Take seconds the playback has reached, or null when it isn't sounding. */
  position: () => number | null;
  /** 0 to 1. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export class VideoExportCancelled extends Error {
  constructor() {
    super("Saving the video was stopped.");
  }
}

/** Keeps a `<video>` at the take position `takeSec`. */
export function followTake(el: HTMLVideoElement, video: Pick<RecordingVideo, "startSec">, takeSec: number, playing: boolean, speed = 1): void {
  const t = videoTimeAt(video, takeSec);
  if (t === null || !playing) {
    if (!el.paused) el.pause();
    const want = t ?? 0;
    if (Math.abs(el.currentTime - want) > 0.04) el.currentTime = want;
    return;
  }
  if (Number.isFinite(el.duration) && t >= el.duration) {
    if (!el.paused) el.pause();
    return;
  }
  if (el.playbackRate !== speed) el.playbackRate = speed;
  if (Math.abs(el.currentTime - t) > VIDEO_DRIFT_SEC) el.currentTime = t;
  if (el.paused) void el.play().catch(() => undefined);
}

function loaded(el: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    if (el.readyState >= 2) return resolve();
    el.onloadeddata = () => resolve();
    el.onerror = () => reject(new Error("The video couldn’t be read."));
  });
}

export async function exportVideo(o: VideoExportOptions): Promise<{ blob: Blob; mimeType: string }> {
  const url = URL.createObjectURL(o.video.blob);
  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.preload = "auto";
  el.src = url;
  const tap = o.ctx.createMediaStreamDestination();
  // Bass and song together can go over full scale, which clips in the file
  // (speakers are more forgiving). A fast limiter just under it.
  const limiter = o.ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  limiter.connect(tap);
  let raf: ReturnType<typeof setTimeout> | undefined;
  /** A timer, not animation frames: those stop altogether in a hidden tab. */
  const next = (fn: () => void) => setTimeout(fn, 1000 / 30);
  try {
    await loaded(el);
    const scale = Math.min(1, MAX_SIDE / Math.max(el.videoWidth || 1280, el.videoHeight || 720));
    const canvas = document.createElement("canvas");
    // Even sizes: some H.264 encoders refuse odd ones.
    canvas.width = Math.round(((el.videoWidth || 1280) * scale) / 2) * 2;
    canvas.height = Math.round(((el.videoHeight || 720) * scale) / 2) * 2;
    const g = canvas.getContext("2d")!;
    const draw = (blank: boolean) => {
      g.fillStyle = "#000";
      g.fillRect(0, 0, canvas.width, canvas.height);
      if (!blank) g.drawImage(el, 0, 0, canvas.width, canvas.height);
    };
    draw(true);

    const stream = new MediaStream([
      ...canvas.captureStream(30).getVideoTracks(),
      ...tap.stream.getAudioTracks(),
    ]);
    const mimeType = pickVideoType(EXPORT_TYPES);
    const rec = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: videoBits(canvas),
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
    });

    rec.start(1000);
    o.play(limiter);

    const outcome = await new Promise<"done" | "cancelled">((resolve) => {
      let started = false;
      let lastPos: number | null = null;
      const t0 = performance.now();
      const cancel = () => resolve("cancelled");
      o.signal?.addEventListener("abort", cancel, { once: true });
      const frame = () => {
        if (o.signal?.aborted) return;
        const pos = o.position();
        if (pos === null) {
          if (started) {
            // Stopped: at the end, or by the player part way.
            return resolve(o.durationSec - (lastPos ?? 0) < 0.35 ? "done" : "cancelled");
          }
          if (performance.now() - t0 > START_TIMEOUT_MS) return resolve("cancelled");
        } else {
          started = true;
          lastPos = pos;
          followTake(el, o.video, pos, true);
          draw(videoTimeAt(o.video, pos) === null);
          o.onProgress?.(Math.min(1, pos / Math.max(0.01, o.durationSec)));
        }
        raf = next(frame);
      };
      raf = next(frame);
    });
    clearTimeout(raf);
    rec.stop();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    if (outcome === "cancelled") throw new VideoExportCancelled();
    const type = rec.mimeType || mimeType || "video/webm";
    return { blob: new Blob(chunks, { type }), mimeType: type };
  } finally {
    clearTimeout(raf);
    el.pause();
    el.removeAttribute("src");
    URL.revokeObjectURL(url);
    limiter.disconnect();
    tap.disconnect();
  }
}

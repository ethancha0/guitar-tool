"use client";

/**
 * MediaPipe Hand Landmarker in the browser: 21 points per hand, about 15 times
 * a second, from the camera's video. The library and model load on first use
 * from Google's CDN (nothing is installed, nothing is uploaded: the frames are
 * read locally). Override the URLs with NEXT_PUBLIC_MEDIAPIPE_* to self-host.
 */

import type { Crop } from "./keyframes";
import type { Hand } from "./posture";

const VERSION = "1.5.0";
const BUNDLE_URL =
  process.env.NEXT_PUBLIC_MEDIAPIPE_BUNDLE_URL ?? `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`;
const WASM_URL = process.env.NEXT_PUBLIC_MEDIAPIPE_WASM_URL ?? `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL_URL =
  process.env.NEXT_PUBLIC_MEDIAPIPE_HAND_MODEL_URL ??
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task";

/** The slice of @mediapipe/tasks-vision used here. */
interface Landmark {
  x: number;
  y: number;
  z: number;
}
interface HandResult {
  landmarks: Landmark[][];
  handedness?: Array<Array<{ score: number; categoryName: string }>>;
}
interface HandLandmarker {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): HandResult;
  close(): void;
}
interface VisionModule {
  FilesetResolver: { forVisionTasks(wasmUrl: string): Promise<unknown> };
  HandLandmarker: {
    createFromOptions(fileset: unknown, opts: Record<string, unknown>): Promise<HandLandmarker>;
  };
}

let loading: Promise<HandLandmarker> | null = null;

/** Loads once per page. A runtime import, so the bundler leaves it alone. */
export function loadHandLandmarker(): Promise<HandLandmarker> {
  loading ??= (async () => {
    const importer = new Function("u", "return import(u)") as (u: string) => Promise<VisionModule>;
    const vision = await importer(BUNDLE_URL);
    const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
    const make = (delegate: "GPU" | "CPU") =>
      vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return await make("GPU");
    } catch {
      return await make("CPU");
    }
  })();
  loading.catch(() => (loading = null));
  return loading;
}

export interface HandFrame {
  /** performance.now() when the frame was read, ms. */
  at: number;
  hands: Hand[];
  width: number;
  height: number;
}

/**
 * Runs the landmarker on `video` at about `fps`, until the returned stop is
 * called. Points come back in video pixels.
 */
export function trackHands(
  video: HTMLVideoElement,
  onFrame: (f: HandFrame) => void,
  onError: (message: string) => void,
  fps = 15,
): () => void {
  let stopped = false;
  let timer = 0;
  let last = -1;
  loadHandLandmarker()
    .then((lm) => {
      const step = () => {
        if (stopped) return;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (w && h && video.readyState >= 2) {
          const now = performance.now();
          // detectForVideo needs strictly increasing timestamps.
          const ts = Math.max(last + 1, Math.round(now));
          last = ts;
          try {
            const r = lm.detectForVideo(video, ts);
            const hands: Hand[] = r.landmarks.map((pts, i) => ({
              points: pts.map((p) => ({ x: p.x * w, y: p.y * h, z: p.z * w })),
              score: r.handedness?.[i]?.[0]?.score ?? 0.8,
            }));
            onFrame({ at: now, hands, width: w, height: h });
          } catch {
            /* a dropped frame */
          }
        }
        timer = window.setTimeout(step, 1000 / fps);
      };
      step();
    })
    .catch(() => onError("Hand tracking couldn't load. Check the internet connection."));
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

/** A JPEG of the current video frame, or the part with the hands, for Claude to look at. */
export function captureFrame(video: HTMLVideoElement, crop?: Crop, maxWidth = 960, quality = 0.7): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const c = crop ?? { x: 0, y: 0, w, h };
  const scale = Math.min(1, maxWidth / c.w);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(c.w * scale);
  canvas.height = Math.round(c.h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

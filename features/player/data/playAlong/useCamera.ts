"use client";

/**
 * The camera for Record video: open while `want` is true, closed (light off)
 * otherwise. Picture only; the sound comes from the bass input.
 */

import { useEffect, useState } from "react";
import { cameraSize, type CameraSize, type VideoQuality } from "./cameraQuality";

export type CameraStatus = "off" | "starting" | "live" | "error";

export interface CameraState {
  stream: MediaStream | null;
  status: CameraStatus;
  /** Plain words for the player when it failed. */
  error: string | null;
}

function cameraError(err: unknown): string {
  switch ((err as { name?: string } | null)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Your browser blocked the camera. Allow this site to use it, then turn Record video on again.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No camera found.";
    case "NotReadableError":
    case "AbortError":
      return "Another app is using the camera. Close it and try again.";
    default:
      return "Couldn’t open the camera.";
  }
}

/** Enough to see hands, for a camera that is watched and not kept (the coach). */
const WATCH: CameraSize = { width: 1280, height: 720, fps: 30 };

/** `quality` is for a camera whose picture is kept; without it the picture is smaller. */
export function useCamera(want: boolean, quality?: VideoQuality, /** Another number opens it again. */ tries = 0): CameraState {
  const [state, setState] = useState<CameraState>({ stream: null, status: "off", error: null });

  useEffect(() => {
    if (!want) {
      setState({ stream: null, status: "off", error: null });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setState({ stream: null, status: "error", error: "This browser can’t record video." });
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    setState({ stream: null, status: "starting", error: null });
    const size = quality ? cameraSize(quality, navigator.userAgent) : WATCH;
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: size.width },
          height: { ideal: size.height },
          frameRate: { ideal: size.fps },
        },
      })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        setState({ stream: s, status: "live", error: null });
        s.getVideoTracks()[0]?.addEventListener("ended", () => {
          if (!cancelled) setState({ stream: null, status: "error", error: "The camera was turned off." });
        });
      })
      .catch((err) => {
        if (!cancelled) setState({ stream: null, status: "error", error: cameraError(err) });
      });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [want, quality, tries]);

  return state;
}

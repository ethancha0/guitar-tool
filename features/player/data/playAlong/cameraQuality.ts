/**
 * How sharp the camera records. 1080p at 30 frames a second, or the smaller 720p;
 * an iPhone gives the best it has. Pure.
 */

export type VideoQuality = "1080p" | "720p";
export const VIDEO_QUALITIES: readonly VideoQuality[] = ["1080p", "720p"];
export const DEFAULT_VIDEO_QUALITY: VideoQuality = "1080p";

export interface CameraSize {
  width: number;
  height: number;
  fps: number;
}

const SIZES: Record<VideoQuality, CameraSize> = {
  "1080p": { width: 1920, height: 1080, fps: 30 },
  "720p": { width: 1280, height: 720, fps: 30 },
};
/** Asked for as "ideal", so a phone without 4K or 60 gives its nearest. */
const IPHONE: CameraSize = { width: 3840, height: 2160, fps: 60 };

export const isIPhone = (userAgent: string) => /\b(iPhone|iPod)\b/.test(userAgent);

export function cameraSize(quality: VideoQuality, userAgent: string): CameraSize {
  return isIPhone(userAgent) ? IPHONE : SIZES[quality];
}

/** 10 Mbit/s at 1080p and 30 frames a second, and the same for each dot at other sizes. */
const BITS_PER_DOT = 10_000_000 / (1920 * 1080 * 30);
const MIN_BITS = 2_500_000;
/** 4K at 60 would be 80: more than a phone's memory should hold for a whole song. */
const MAX_BITS = 50_000_000;

/** For what the camera really gave, which may be less than was asked for. */
export function videoBits(given: { width?: number; height?: number; frameRate?: number }): number {
  const dots = (given.width || 1280) * (given.height || 720) * (given.frameRate || 30);
  return Math.round(Math.min(MAX_BITS, Math.max(MIN_BITS, dots * BITS_PER_DOT)));
}

/** Rough room for a minute of video and its original sound, in MB. */
export function mbPerMinute(quality: VideoQuality): number {
  const { width, height, fps } = SIZES[quality];
  const video = (videoBits({ width, height, frameRate: fps }) * 60) / 8 / 1e6;
  const sound = (48_000 * 3 * 60) / 1e6;
  return Math.round((video + sound) / 5) * 5;
}

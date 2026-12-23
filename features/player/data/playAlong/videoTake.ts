/**
 * Camera video recorded alongside a take: one clip per take, started and
 * stopped with it. See docs/recorder-plan.md, "Video".
 *
 * Only the picture is recorded. The sound is the take itself (and the song), so
 * Clean bass and the song volume still apply, and "Save video" puts them
 * together.
 */

import type { TakeAudio } from "./takeRecorder";

/** A take's camera clip. */
export interface RecordingVideo {
  blob: Blob;
  mimeType: string;
  /** Take seconds at the clip's first frame. */
  startSec: number;
}

/** What `VideoTakeRecorder` hands back: the clip, timed by the audio clock. */
export interface VideoClip {
  blob: Blob;
  mimeType: string;
  /** Audio context time the camera started recording. */
  startCtx: number;
}

/** The camera picture only. MP4 first: blobs from it seek properly. */
export const CAMERA_TYPES = [
  "video/mp4;codecs=avc1",
  "video/mp4",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
];
/** Picture and sound, for Save video. */
export const EXPORT_TYPES = [
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

/** The first type this browser records, or "" for its own default. */
export function pickVideoType(
  types: readonly string[],
  supported: (t: string) => boolean = (t) =>
    typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t),
): string {
  return types.find(supported) ?? "";
}

/** "mp4" or "webm", for a file name. */
export function videoExtension(mimeType: string): string {
  return mimeType.startsWith("video/mp4") ? "mp4" : "webm";
}

/**
 * Where a clip starts in its take. The take's sample 0 was played at
 * `startCtx - latencySec` (the input delay), so a frame from that moment lines
 * up with it.
 */
export function videoStartSec(clip: Pick<VideoClip, "startCtx">, sound: Pick<TakeAudio, "startCtx" | "latencySec">): number {
  return clip.startCtx - (sound.startCtx - sound.latencySec);
}

/** Video time for a take time, or null before the clip starts. */
export function videoTimeAt(video: Pick<RecordingVideo, "startSec">, takeSec: number): number | null {
  const t = takeSec - video.startSec;
  return t < 0 ? null : t;
}

/** About 19 MB a minute: sharp enough for hands on a fretboard. */
const CAMERA_BITS_PER_SEC = 2_500_000;

/**
 * Records the camera from `begin` to `end`. Each take gets its own
 * `MediaRecorder`, so a loop's passes are separate clips.
 */
export class VideoTakeRecorder {
  private current: { rec: MediaRecorder; chunks: Blob[]; startCtx: number | null } | null = null;

  constructor(
    private readonly stream: MediaStream,
    /** The audio context's clock, so the clip lines up with the take. */
    private readonly now: () => number,
  ) {}

  get recording(): boolean {
    return this.current !== null;
  }

  begin(): void {
    if (this.current || !this.stream.getVideoTracks().some((t) => t.readyState === "live")) return;
    const mimeType = pickVideoType(CAMERA_TYPES);
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(this.stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: CAMERA_BITS_PER_SEC,
      });
    } catch (err) {
      console.warn("[video] could not record the camera", err);
      return;
    }
    const cur = { rec, chunks: [] as Blob[], startCtx: null as number | null };
    rec.ondataavailable = (e) => {
      if (e.data.size) cur.chunks.push(e.data);
    };
    rec.onstart = () => {
      cur.startCtx = this.now();
    };
    this.current = cur;
    try {
      // Chunks every second, so a long take isn't held in one piece.
      rec.start(1000);
    } catch (err) {
      console.warn("[video] could not start the camera recording", err);
      this.current = null;
    }
  }

  /** Stops the clip; null when there was none or it recorded nothing. */
  end(): Promise<VideoClip | null> {
    const cur = this.current;
    this.current = null;
    if (!cur) return Promise.resolve(null);
    return new Promise((resolve) => {
      const done = () => {
        const type = cur.rec.mimeType || cur.chunks[0]?.type || "video/webm";
        const blob = new Blob(cur.chunks, { type });
        resolve(blob.size && cur.startCtx !== null ? { blob, mimeType: type, startCtx: cur.startCtx } : null);
      };
      if (cur.rec.state === "inactive") return done();
      cur.rec.onstop = done;
      cur.rec.onerror = () => resolve(null);
      try {
        cur.rec.stop();
      } catch {
        resolve(null);
      }
    });
  }
}

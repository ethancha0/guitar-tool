import { describe, expect, it } from "vitest";
import {
  CAMERA_TYPES,
  EXPORT_TYPES,
  pickVideoType,
  videoExtension,
  videoStartSec,
  videoTimeAt,
} from "./videoTake";

describe("pickVideoType", () => {
  it("takes MP4 when the browser records it", () => {
    expect(pickVideoType(CAMERA_TYPES, () => true)).toBe("video/mp4;codecs=avc1");
  });
  it("falls back to WebM", () => {
    expect(pickVideoType(EXPORT_TYPES, (t) => t.startsWith("video/webm"))).toBe(
      "video/webm;codecs=vp9,opus",
    );
  });
  it("is empty when nothing listed is supported", () => {
    expect(pickVideoType(CAMERA_TYPES, () => false)).toBe("");
  });
});

describe("videoExtension", () => {
  it("names the container", () => {
    expect(videoExtension("video/mp4;codecs=avc1")).toBe("mp4");
    expect(videoExtension("video/webm;codecs=vp8")).toBe("webm");
    expect(videoExtension("")).toBe("webm");
  });
});

describe("videoStartSec / videoTimeAt", () => {
  // Sample 0 was captured at ctx 10.0 but heard at 9.9 (100 ms input delay).
  const sound = { startCtx: 10, latencySec: 0.1 };

  it("lines a clip up with the take, input delay included", () => {
    expect(videoStartSec({ startCtx: 10.15 }, sound)).toBeCloseTo(0.25);
    expect(videoStartSec({ startCtx: 9.9 }, sound)).toBeCloseTo(0);
  });

  it("maps take time to video time", () => {
    const video = { startSec: 0.25 };
    expect(videoTimeAt(video, 1.25)).toBeCloseTo(1);
    expect(videoTimeAt(video, 0.1)).toBeNull();
  });
});

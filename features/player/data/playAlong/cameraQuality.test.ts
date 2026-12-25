import { describe, expect, it } from "vitest";
import { cameraSize, mbPerMinute, videoBits } from "./cameraQuality";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36";

describe("camera quality", () => {
  it("records what was chosen on a Mac, and the best there is on an iPhone", () => {
    expect(cameraSize("1080p", MAC)).toEqual({ width: 1920, height: 1080, fps: 30 });
    expect(cameraSize("720p", MAC)).toEqual({ width: 1280, height: 720, fps: 30 });
    expect(cameraSize("720p", IPHONE)).toEqual({ width: 3840, height: 2160, fps: 60 });
  });
  it("gives a picture the bits its size needs, whichever way it is held, within limits", () => {
    expect(videoBits({ width: 1080, height: 1920, frameRate: 30 })).toBe(10_000_000);
    expect(videoBits({ width: 3840, height: 2160, frameRate: 60 })).toBe(50_000_000);
    expect(videoBits({ width: 320, height: 240, frameRate: 15 })).toBe(2_500_000);
    expect(videoBits({})).toBeGreaterThan(4_000_000);
  });
  it("says how much room a minute takes", () => {
    expect(mbPerMinute("1080p")).toBe(85);
  });
});

import { describe, expect, it } from "vitest";
import { newEdit } from "./edit";
import { framing, jobsFor } from "./save";
import type { Source } from "./source";

describe("framing", () => {
  it("keeps the picture as filmed, at an even size", () => {
    expect(framing({ width: 1921, height: 1080 }, { tall: false, cropX: 0 })).toMatchObject({ cropped: false, outWidth: 1920, outHeight: 1080 });
  });

  it("crops to 9:16 from the full height, never smaller than 1080 across", () => {
    const f = framing({ width: 1920, height: 1080 }, { tall: true, cropX: 1 });
    expect(f).toMatchObject({ cropped: true, outWidth: 1080, outHeight: 1920 });
    expect(f.x + f.width).toBeCloseTo(1920);
    // 4K has more to give than that.
    expect(framing({ width: 3840, height: 2160 }, { tall: true, cropX: 0 })).toMatchObject({ x: 0, outWidth: 1214, outHeight: 2160 });
  });

  it("leaves a phone's upright video alone", () => {
    expect(framing({ width: 1080, height: 1920 }, { tall: true, cropX: 0.5 })).toMatchObject({ cropped: false, outWidth: 1080, outHeight: 1920 });
  });
});

it("makes two files for separate tracks and one for the rest", () => {
  const edit = newEdit({ from: 0, to: 2 });
  const file = { kind: "file", length: 2, sampleRate: 48000, picture: null, range: { from: 0, to: 2 }, hasSound: false } as unknown as Source;
  const names = (as: Parameters<typeof jobsFor>[3]) => jobsFor(file, edit, edit.parts[0], as).map((j) => `${j.suffix}.${j.ext}`);
  expect(names("tracks")).toEqual([" (bass).wav", " (song).wav"]);
  expect(names("video")).toEqual([".mp4"]);
  expect(names("mix")).toEqual([".wav"]);
});

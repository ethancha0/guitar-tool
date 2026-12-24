import { describe, expect, it } from "vitest";
import { fromStoredAudio, toStoredAudio } from "./audioStore";

describe("stored backing audio", () => {
  it("is saved without a Blob, and comes back with its bytes and type", async () => {
    const row = await toStoredAudio(
      new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mp4" }),
    );
    expect(row.bytes).toBeInstanceOf(ArrayBuffer);

    const back = fromStoredAudio(structuredClone(row))!;
    expect(back.type).toBe("audio/mp4");
    expect([...new Uint8Array(await back.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("still reads audio saved as a Blob, and a missing row", () => {
    const old = new Blob(["x"], { type: "audio/mpeg" });
    expect(fromStoredAudio(old)).toBe(old);
    expect(fromStoredAudio(undefined)).toBeUndefined();
  });
});

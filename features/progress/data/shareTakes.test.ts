import { describe, expect, it } from "vitest";
import { memoryFile } from "./shareTakes";

describe("memoryFile", () => {
  it("puts pieces written over earlier ones in their place", async () => {
    const f = memoryFile();
    const w = f.out.getWriter();
    const put = (position: number, text: string) => w.write({ position, data: new TextEncoder().encode(text) });
    await put(0, "aaaa");
    await put(4, "bbbb");
    await put(2, "XXXX");
    await put(8, "cc");
    await put(9, "ddd");
    await put(0, "1");
    await w.close();
    const blob = f.blob("video/mp4");
    expect(await blob.text()).toBe("1aXXXXbbcddd");
    expect(blob.type).toBe("video/mp4");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALIGNER_VERSION } from "./alignerVersion";

describe("ALIGNER_VERSION", () => {
  // Out of step, the app either never re-aligns old songs or re-aligns every
  // song on every open.
  it("matches align.py", () => {
    const source = readFileSync("align/align.py", "utf8");
    expect(source).toMatch(new RegExp(`^ALIGNER_VERSION = ${ALIGNER_VERSION}$`, "m"));
  });

  // The summary Claude reads before touching the sync (AGENTS.md).
  it("is the version docs/sync.md describes", () => {
    expect(readFileSync("docs/sync.md", "utf8")).toContain(`aligner version ${ALIGNER_VERSION}.`);
  });
});

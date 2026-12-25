import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { WORKLET_URL } from "./stretcher";

describe("the stretcher's worklet", () => {
  it("is the installed package's own file", () => {
    const served = readFileSync(`public${WORKLET_URL}`, "utf8");
    const installed = readFileSync("node_modules/signalsmith-stretch/SignalsmithStretch.mjs", "utf8");
    expect(served === installed, `copy the package's .mjs to public${WORKLET_URL}`).toBe(true);
  });
});

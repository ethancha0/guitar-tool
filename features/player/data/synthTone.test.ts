import { describe, expect, it } from "vitest";
import { toneGains } from "./bassVoices";
import {
  DEFAULT_SYNTH_TONE,
  sampleLick,
  sanitizeSynthSound,
  sanitizeSynthTone,
  settleSound,
  strokeFor,
} from "./synthTone";

describe("stored settings", () => {
  it("fills in and clamps what storage hands back", () => {
    expect(sanitizeSynthTone(null)).toEqual(DEFAULT_SYNTH_TONE);
    expect(sanitizeSynthTone({ brightness: 4, low: -1, attack: "x", grit: NaN })).toEqual({
      brightness: 1,
      low: 0,
      attack: DEFAULT_SYNTH_TONE.attack,
      grit: DEFAULT_SYNTH_TONE.grit,
    });
    expect(sanitizeSynthSound("slap")).toBe("slap");
    expect(sanitizeSynthSound("banjo")).toBe("auto");
  });

  it("changes nothing at the middle of the sliders", () => {
    expect(toneGains(DEFAULT_SYNTH_TONE)).toEqual({ lowDb: 0, highDb: 0, attack: 1, clean: 1, driven: 0, drive: 1 });
    expect(toneGains({ ...DEFAULT_SYNTH_TONE, attack: 0 }).attack).toBe(0);
  });
});

describe("settleSound", () => {
  it("follows the tab's instrument only when asked to match it", () => {
    expect([33, 34, 36, 37, undefined].map((p) => settleSound("auto", p))).toEqual([
      "finger",
      "pick",
      "slap",
      "slap",
      "finger",
    ]);
    expect(settleSound("finger", 36)).toBe("finger");
  });
});

describe("strokeFor", () => {
  it("thumbs the low strings and pops the top two on slap", () => {
    expect([1, 2, 3, 4].map((string) => strokeFor({ midi: 40, string }, "slap"))).toEqual(["slap", "slap", "pop", "pop"]);
    expect([1, 2, 3, 4, 5].map((string) => strokeFor({ midi: 40, string }, "slap", 5))).toEqual([
      "slap", "slap", "slap", "pop", "pop",
    ]);
    expect([28, 40].map((midi) => strokeFor({ midi }, "slap"))).toEqual(["slap", "pop"]);
  });

  it("lets the tab's own marks win, whatever the sound", () => {
    expect(strokeFor({ midi: 28, string: 1, technique: "pop" }, "slap")).toBe("pop");
    expect(strokeFor({ midi: 43, string: 4, technique: "slap" }, "finger")).toBe("slap");
    expect(strokeFor({ midi: 28, technique: "hammer" }, "slap")).toBe("legato");
    expect(strokeFor({ midi: 28, palmMute: true }, "pick")).toBe("muted");
    expect(strokeFor({ midi: 28, dead: true, technique: "slap" }, "slap")).toBe("dead");
  });

  it("plays both a slap and a pop in the slap sample", () => {
    const strokes = sampleLick("slap").map((n) => strokeFor(n, "slap"));
    expect(new Set(strokes)).toEqual(new Set(["slap", "pop", "dead"]));
  });
});

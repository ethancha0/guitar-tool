import { describe, expect, it } from "vitest";
import { centsText, markLabel, midiName, pitchClassName, signedMs, verdictDetail } from "./describe";

describe("describe", () => {
  it("names notes with octaves", () => {
    expect(midiName(28)).toBe("E1");
    expect(midiName(30)).toBe("F♯1");
    expect(midiName(23)).toBe("B0");
    expect(pitchClassName(30)).toBe("F♯");
  });

  it("signs milliseconds", () => {
    expect(signedMs(47)).toBe("+47");
    expect(signedMs(-138)).toBe("−138");
    expect(signedMs(0)).toBe("0");
  });

  it("explains each verdict", () => {
    expect(verdictDetail({ verdict: "late", offsetMs: 142, playedMidi: 28, wantedMidi: 28 })).toBe("+142 ms");
    expect(verdictDetail({ verdict: "wrong", offsetMs: 10, playedMidi: 30, wantedMidi: 31 })).toBe(
      "Played F♯1, written G1",
    );
    expect(verdictDetail({ verdict: "miss", offsetMs: null, playedMidi: null, wantedMidi: 33 })).toBe(
      "Written A1",
    );
    expect(
      verdictDetail({ verdict: "miss", offsetMs: null, playedMidi: null, wantedMidi: 28, muted: true }),
    ).toBe("Muted note");
  });

  it("labels only the marks that carry detail", () => {
    expect(markLabel({ verdict: "perfect", offsetMs: 3, playedMidi: 28 })).toBe("");
    expect(markLabel({ verdict: "early", offsetMs: -140, playedMidi: 28 })).toBe("−140");
    expect(markLabel({ verdict: "wrong", offsetMs: 0, playedMidi: 30 })).toBe("F♯");
  });

  it("reads cents", () => {
    expect(centsText(2)).toBe("in tune");
    expect(centsText(-9)).toBe("9 cents flat");
    expect(centsText(1 + 3)).toBe("4 cents sharp");
  });
});

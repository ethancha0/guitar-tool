import { describe, expect, it } from "vitest";
import { inputName, isKnownInput, isOpenMic, MAX_RECORD_INPUTS, needsRecordSetup, rememberInput } from "./recordSetup";

const none = { recordInputs: [], latencyMs: {} };
const scarlett = { label: "Scarlett 2i2 USB", deviceId: "abc" };
const mic = { label: "Default - MacBook Pro Microphone (Built-in)", deviceId: "default" };

describe("needsRecordSetup", () => {
  it("is needed the first time only", () => {
    expect(needsRecordSetup(none)).toBe(true);
    expect(needsRecordSetup({ ...none, recordInputs: ["Scarlett 2i2 USB"] })).toBe(false);
  });
  it("doesn't come back because timing was never measured", () => {
    expect(needsRecordSetup({ recordInputs: ["Scarlett 2i2 USB"], latencyMs: {} })).toBe(false);
  });
  it("counts a timing saved before inputs were remembered", () => {
    expect(needsRecordSetup({ ...none, latencyMs: { default: 80 } })).toBe(false);
  });
});

describe("isKnownInput", () => {
  const set = { recordInputs: ["Scarlett 2i2 USB"], latencyMs: { default: 80 } };
  it("knows the one that was set up, picked or as the default", () => {
    expect(isKnownInput(set, scarlett)).toBe(true);
    expect(isKnownInput(set, { label: "Default - Scarlett 2i2 USB", deviceId: "default" })).toBe(true);
  });
  it("notices the microphone taking over under the same id", () => {
    expect(isKnownInput(set, mic)).toBe(false);
  });
  it("goes by saved timing until an input has been remembered", () => {
    expect(isKnownInput({ ...none, latencyMs: { abc: 60 } }, scarlett)).toBe(true);
    expect(isKnownInput({ ...none, latencyMs: { abc: 60 } }, mic)).toBe(false);
  });
  it("lets an input without a name through", () => {
    expect(isKnownInput(set, { label: "", deviceId: "x" })).toBe(true);
  });
});

describe("rememberInput", () => {
  it("puts the newest first, once, under its plain name", () => {
    expect(rememberInput(["A", "B"], "Default - B")).toEqual(["B", "A"]);
    expect(rememberInput(["A"], "")).toEqual(["A"]);
  });
  it("keeps the list short", () => {
    const list = Array.from({ length: 12 }, (_, i) => `in ${i}`).reduce<string[]>(rememberInput, []);
    expect(list).toHaveLength(MAX_RECORD_INPUTS);
    expect(list[0]).toBe("in 11");
  });
  it("only strips the browser's own prefix", () => {
    expect(inputName("Defaulter - X")).toBe("Defaulter - X");
  });
});

describe("isOpenMic", () => {
  it("knows microphones that hear the speakers", () => {
    for (const n of ["MacBook Pro Microphone (Built-in)", "Studio Display Microphone", "Logitech Webcam C920", "USB Mic"])
      expect(isOpenMic(n), n).toBe(true);
  });
  it("leaves interfaces and headphones alone", () => {
    for (const n of ["Scarlett 2i2 USB", "iRig HD 2", "Volt 1", "Micro BR", "AirPods Pro Microphone", "Jabra Headset Microphone", ""])
      expect(isOpenMic(n), n).toBe(false);
  });
});

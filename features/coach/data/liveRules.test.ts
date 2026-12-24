import { describe, expect, it } from "vitest";
import { deafMic, midLine, PHRASE_PAUSE_MS, TALK_PAUSE_MS, PhraseBuffer, pickVoiceMic, SecondsMeter, SpeechMeter, SpokenWait } from "./liveRules";
import { PcmDecoder } from "./neuralVoice";

const P = TALK_PAUSE_MS;

describe("phrases from the live transcript", () => {
  it("passes a phrase on once the player pauses, not before", () => {
    const b = new PhraseBuffer();
    b.add("teach me ", 0);
    b.add("hammer-ons", 300);
    expect(b.tick(300 + P - 1)).toBeNull();
    expect(b.tick(300 + P)).toEqual({ text: "teach me hammer-ons", delegation: null, repeat: false });
    expect(b.tick(300 + P * 2)).toBeNull();
  });

  it("a hand-over while still talking goes with the whole phrase", () => {
    const b = new PhraseBuffer();
    b.add("what should ", 0);
    b.handOver("d1", 100);
    b.add("I play", 200);
    expect(b.tick(200 + P)).toEqual({ text: "what should I play", delegation: "d1", repeat: false });
  });

  it("a hand-over after the phrase brings it back, marked as a repeat", () => {
    const b = new PhraseBuffer();
    b.add("why does it buzz", 0);
    expect(b.tick(P)?.delegation).toBeNull();
    b.handOver("d2", P + 200);
    expect(b.tick(P + 210)).toEqual({ text: "why does it buzz", delegation: "d2", repeat: true });
  });

  it("one phrase is never handed over twice", () => {
    const b = new PhraseBuffer();
    b.add("again", 0);
    b.handOver("d3", 10);
    b.tick(P);
    b.handOver("d4", P + 100);
    expect(b.tick(P + 200)).toBeNull();
    expect(b.tick(P + 1700)).toEqual({ text: "", delegation: "d4", repeat: false });
  });

  it("a sentence with a pause in it is handed over whole", () => {
    const b = new PhraseBuffer();
    b.add("Can we do, um,", 0);
    expect(b.tick(P)?.text).toBe("Can we do, um,");
    b.add(" verse one slower", P + 600);
    b.handOver("d6", P + 700);
    expect(b.tick(P + 1200)).toEqual({ text: "Can we do, um, verse one slower", delegation: "d6", repeat: false });
  });

  it("a hand-over that comes late still brings both pieces, as something new", () => {
    const b = new PhraseBuffer();
    b.add("can we do", 0);
    b.tick(P);
    b.add("verse one", P + 500);
    expect(b.tick(P * 2 + 500)?.text).toBe("verse one");
    b.handOver("d7", P * 2 + 600);
    expect(b.tick(P * 2 + 650)).toEqual({ text: "can we do verse one", delegation: "d7", repeat: false });
  });

  it("a command is passed on sooner, and never joined to what came before", () => {
    const b = new PhraseBuffer((t) => t === "again");
    b.add("that was hard", 0);
    b.tick(P);
    b.add("again", P + 100);
    expect(b.tick(P + 100 + PHRASE_PAUSE_MS)).toEqual({ text: "again", delegation: null, repeat: false });
  });

  it("a full stop that arrives late isn't a phrase, and doesn't use up the hand-over", () => {
    const b = new PhraseBuffer();
    b.add("which fret", 0);
    b.tick(P);
    b.add(".", P + 50);
    b.handOver("d8", P + 60);
    expect(b.current).toBe("");
    expect(b.tick(P + 70)).toEqual({ text: "which fret", delegation: "d8", repeat: true });
  });

  it("waits for words that arrive after their hand-over", () => {
    const b = new PhraseBuffer();
    b.handOver("d5", 0);
    expect(b.tick(1000)).toBeNull();
    b.add("slower", 1200);
    expect(b.tick(1200 + P)).toEqual({ text: "slower", delegation: "d5", repeat: false });
  });
});

describe("when the coach is talking", () => {
  it("starts on sound, and ends only after a real gap", () => {
    const m = new SpeechMeter();
    expect(m.feed(0.001, 0)).toBeNull();
    expect(m.feed(0.05, 50)).toBe("start");
    expect(m.feed(0, 400)).toBeNull();
    expect(m.feed(0.05, 500)).toBeNull();
    expect(m.feed(0, 1200)).toBe("end");
  });

  it("a breath between two sentences isn't the end of the line", () => {
    const line = "Verse one's first four bars at 75 percent. Pluck firmly and evenly.";
    expect(midLine(line, "Verse one's first four bars at seventy-five percent.")).toBe(true);
    expect(midLine(line, "Verse one's first four bars at seventy-five percent. Pluck firmly and evenly.")).toBe(false);
    expect(midLine(line, "")).toBe(false);
    const m = new SpeechMeter();
    m.feed(0.05, 0);
    expect(m.feed(0, 1000, true)).toBeNull();
    expect(m.feed(0.05, 1100, true)).toBeNull();
    expect(m.feed(0, 1900, false)).toBe("end");
  });

  it("a line is said once it started and ended after being sent", () => {
    const w = new SpokenWait(0, false);
    expect(w.done(3000)).toBe(false);
    w.start();
    expect(w.done(6000)).toBe(false);
    w.end(7000);
    expect(w.done(7000)).toBe(true);
  });

  it("the end of an earlier “Okay.” doesn't count as the line being said", () => {
    const w = new SpokenWait(0, true);
    w.end(500);
    expect(w.done(1500)).toBe(false);
    w.start();
    expect(w.done(2500)).toBe(false);
    w.end(4000);
    expect(w.done(4000)).toBe(true);
  });

  it("gives up when nothing is ever said", () => {
    expect(new SpokenWait(0, false).done(5001)).toBe(true);
    const stuck = new SpokenWait(0, true);
    expect(stuck.done(20_000)).toBe(false);
    expect(stuck.done(25_001)).toBe(true);
  });
});

describe("live seconds", () => {
  it("never reports the seconds charged at the start again, nor any twice", () => {
    const m = new SecondsMeter(0, 15);
    m.usage(10);
    expect(m.due(10_000)).toBe(0);
    m.usage(75);
    expect(m.due(75_000)).toBe(60);
    m.charge(60);
    m.usage(80);
    expect(m.due(80_000)).toBe(5);
  });

  it("the running total replaces, and can't go down; the clock is used until it arrives", () => {
    const m = new SecondsMeter(1000, 0);
    expect(m.total(31_000)).toBe(30);
    m.usage(20);
    m.usage(12);
    m.usage(NaN);
    expect(m.total(31_000)).toBe(20);
  });
});

describe("the talking microphone", () => {
  const bass = { deviceId: "b", label: "Scarlett Solo USB" };
  const mac = { deviceId: "m", label: "MacBook Pro Microphone (Built-in)" };
  const pods = { deviceId: "p", label: "AirPods Pro" };

  it("is never the bass input, even listed as the default", () => {
    expect(pickVoiceMic([bass], "b", "b")).toBeNull();
    expect(pickVoiceMic([{ deviceId: "default", label: "Default - Scarlett Solo USB" }, bass], "b", "")).toBeNull();
  });

  it("keeps the saved one, else prefers the built-in", () => {
    expect(pickVoiceMic([bass, pods, mac], "b", "p")).toBe(pods);
    expect(pickVoiceMic([bass, pods, mac], "b", "gone")).toBe(mac);
  });
});

describe("the browser's own microphone", () => {
  const bass = { deviceId: "b", label: "Scarlett Solo USB" };
  const mac = { deviceId: "m", label: "MacBook Pro Microphone (Built-in)" };
  const asDefault = (d: { label: string }) => ({ deviceId: "default", label: `Default - ${d.label}` });

  it("is a problem when it's the bass input", () => {
    expect(deafMic([asDefault(bass), bass, mac], "b")).toBe("Scarlett Solo USB");
    // The bass is on "Default", which is the interface.
    expect(deafMic([asDefault(bass), bass, mac], "default")).toBe("Scarlett Solo USB");
    expect(deafMic([bass], "b")).toBe("Scarlett Solo USB");
  });
  it("is fine when it's another one, or one mic hears everything", () => {
    expect(deafMic([asDefault(mac), bass, mac], "b")).toBeNull();
    expect(deafMic([asDefault(mac), mac], "m")).toBeNull();
  });
  it("isn't guessed at", () => {
    expect(deafMic([], "")).toBeNull();
    expect(deafMic([bass, mac], "b")).toBeNull();
    expect(deafMic([asDefault(bass), bass], "gone")).toBeNull();
  });
});

describe("the natural voice's sound", () => {
  it("decodes samples split across chunks", () => {
    const whole = new Uint8Array(new Int16Array([0, 16384, -16384, -32768, 32767]).buffer);
    const d = new PcmDecoder();
    const out = [whole.slice(0, 3), whole.slice(3, 3), whole.slice(3, 4), whole.slice(4, 9), whole.slice(9)].flatMap((c) => [...d.push(c)]);
    expect(out).toEqual([0, 0.5, -0.5, -1, 32767 / 32768]);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PLAY_ALONG_SETTINGS,
  loadPlayAlongSettings,
  sanitizePlayAlongSettings,
  savePlayAlongSettings,
} from "./playAlongSettings";
import { computeCalibration } from "./latencyCalibration";

function memory(initial?: string) {
  let v = initial ?? null;
  return {
    getItem: () => v,
    setItem: (_k: string, s: string) => {
      v = s;
    },
  };
}

describe("play along settings", () => {
  it("defaults to relaxed stopping", () => {
    expect(DEFAULT_PLAY_ALONG_SETTINGS.stopMode).toBe("relaxed");
  });

  it("defaults to timing only with a relaxed window", () => {
    expect(DEFAULT_PLAY_ALONG_SETTINGS.checkNotes).toBe(false);
    expect(DEFAULT_PLAY_ALONG_SETTINGS.timingWindow).toBe("relaxed");
  });

  it("keeps remembered inputs and drops junk ones", () => {
    expect(sanitizePlayAlongSettings({ recordInputs: ["Scarlett"] }).recordInputs).toEqual(["Scarlett"]);
    expect(sanitizePlayAlongSettings({ recordInputs: ["A", 3, ""] } as never).recordInputs).toEqual(["A"]);
    expect(sanitizePlayAlongSettings({ recordInputs: "A" } as never).recordInputs).toEqual([]);
  });

  it("keeps the scoring choices and drops junk ones", () => {
    expect(sanitizePlayAlongSettings({ checkNotes: true, timingWindow: "loose" })).toMatchObject({
      checkNotes: true,
      timingWindow: "loose",
    });
    expect(
      sanitizePlayAlongSettings({ checkNotes: "yes", timingWindow: "sloppy" } as never),
    ).toMatchObject({ checkNotes: false, timingWindow: "relaxed" });
  });

  it("has quick tips on by default and keeps a saved choice", () => {
    expect(DEFAULT_PLAY_ALONG_SETTINGS.quickTips).toBe(true);
    expect(sanitizePlayAlongSettings({ quickTips: false }).quickTips).toBe(false);
    expect(sanitizePlayAlongSettings({ quickTips: "no" } as never).quickTips).toBe(true);
    // Settings saved before quick tips existed get the default.
    expect(sanitizePlayAlongSettings({ checkNotes: true }).quickTips).toBe(true);
  });

  it("keeps a valid About me profile and drops junk", () => {
    expect(
      sanitizePlayAlongSettings({
        profile: { level: "advanced", style: ["slap", "fingers"], goal: "Funk grooves" },
      }).profile,
    ).toEqual({ level: "advanced", style: ["fingers", "slap"], goal: "Funk grooves" });
    expect(
      sanitizePlayAlongSettings({
        profile: { level: "god", style: ["tapping", 3], goal: "x".repeat(500) },
      } as never).profile,
    ).toEqual({ level: null, style: [], goal: "x".repeat(200) });
    expect(sanitizePlayAlongSettings({ profile: "nope" } as never).profile).toEqual({
      level: null,
      style: [],
      goal: "",
    });
  });

  it("replaces junk with defaults", () => {
    const s = sanitizePlayAlongSettings({ channel: "middle", stopMode: "brutal" } as never);
    expect(s).toEqual(DEFAULT_PLAY_ALONG_SETTINGS);
  });

  it("drops delays measured with the old clock, so they get measured again", () => {
    expect(sanitizePlayAlongSettings({ latencyMs: { abc: 90 } }).latencyMs).toEqual({});
  });

  // On an iPhone the clicks once took another way to the speaker than the song.
  it("on an iPhone, drops delays from before the clicks went the way of the song", async () => {
    vi.useFakeTimers();
    const audio = { volume: 1 };
    vi.stubGlobal("document", { createElement: () => audio });
    vi.resetModules();
    const phone = await import("./playAlongSettings");
    const measuredHere = { latencyMs: { abc: 90 }, latencyClock: 3 };
    // The page doesn't know yet where it is, and must not lose what was measured.
    expect(phone.sanitizePlayAlongSettings(measuredHere)).toMatchObject(measuredHere);
    audio.volume = 1; // iOS takes the write back a moment later
    vi.advanceTimersByTime(300);
    expect(phone.sanitizePlayAlongSettings(measuredHere)).toMatchObject(measuredHere);
    expect(phone.sanitizePlayAlongSettings({ latencyMs: { abc: 90 }, latencyClock: 2 }).latencyMs).toEqual({});
    // The first one measured there, on top of the defaults, is kept.
    const saved = phone.sanitizePlayAlongSettings({ ...phone.DEFAULT_PLAY_ALONG_SETTINGS, latencyMs: { abc: 90 } });
    expect(phone.sanitizePlayAlongSettings(JSON.parse(JSON.stringify(saved))).latencyMs).toEqual({ abc: 90 });
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps good values and clamps latency", () => {
    const s = sanitizePlayAlongSettings({
      deviceId: "abc",
      channel: "left",
      stopMode: "strict",
      latencyMs: { abc: 23.4, bad: Number.NaN, huge: 9000 },
      latencyClock: 2,
    });
    expect(s).toEqual({
      deviceId: "abc",
      channel: "left",
      stopMode: "strict",
      checkNotes: false,
      timingWindow: "relaxed",
      quickTips: true,
      profile: { level: null, style: [], goal: "" },
      latencyMs: { abc: 23, huge: 500 },
      latencyClock: 2,
      channelVersion: 2,
      cleanBass: true,
      recordingSongLevel: 0.55,
      recordVideo: false,
      videoQuality: "1080p",
      recordInputs: [],
    });
  });

  it("turns the old default input into auto once, and keeps any other choice", () => {
    expect(sanitizePlayAlongSettings({ channel: "both" }).channel).toBe("auto");
    expect(sanitizePlayAlongSettings({ channel: "right" }).channel).toBe("right");
    const chosen = { ...sanitizePlayAlongSettings({}), channel: "both" as const };
    expect(sanitizePlayAlongSettings(JSON.parse(JSON.stringify(chosen))).channel).toBe("both");
  });

  it("keeps the recorder's choices and clamps the song level", () => {
    expect(sanitizePlayAlongSettings({ cleanBass: false }).cleanBass).toBe(false);
    expect(sanitizePlayAlongSettings({ recordingSongLevel: 0.2 }).recordingSongLevel).toBe(0.2);
    expect(sanitizePlayAlongSettings({ recordingSongLevel: 7 }).recordingSongLevel).toBe(1);
    expect(sanitizePlayAlongSettings({ recordingSongLevel: Number.NaN }).recordingSongLevel).toBe(0.55);
  });

  it("round-trips through storage and survives corrupt data", () => {
    const store = memory();
    savePlayAlongSettings({ ...DEFAULT_PLAY_ALONG_SETTINGS, stopMode: "normal" }, store);
    expect(loadPlayAlongSettings(store).stopMode).toBe("normal");
    expect(loadPlayAlongSettings(memory("{nope"))).toEqual(DEFAULT_PLAY_ALONG_SETTINGS);
    expect(loadPlayAlongSettings(null)).toEqual(DEFAULT_PLAY_ALONG_SETTINGS);
  });
});

describe("computeCalibration", () => {
  const clicks = Array.from({ length: 12 }, (_, i) => 10 + i * 0.6);

  it("finds a steady delay", () => {
    const plucks = clicks.map((c, i) => c + 0.085 + (i % 3 === 0 ? 0.004 : -0.003));
    const r = computeCalibration(clicks, plucks);
    expect(r.ok).toBe(true);
    expect(r.offsetMs).toBeGreaterThanOrEqual(80);
    expect(r.offsetMs).toBeLessThanOrEqual(90);
  });

  it("ignores stray plucks between clicks", () => {
    const plucks = [...clicks.map((c) => c + 0.05), 10.28, 11.5];
    const r = computeCalibration(clicks, plucks);
    expect(r.ok).toBe(true);
    expect(r.offsetMs).toBe(50);
  });

  it("asks for a retry when the player was not locked on", () => {
    const plucks = clicks.map((c, i) => c + (i % 2 ? 0.2 : -0.12));
    const r = computeCalibration(clicks, plucks);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("scattered");
  });

  it("asks for a retry when too few plucks were heard", () => {
    const r = computeCalibration(clicks, clicks.slice(0, 4));
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("too-few");
  });
});

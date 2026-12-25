/**
 * Play-along preferences, kept in localStorage under one `learn-bass.*` key like
 * the practice settings. Pure `sanitize` plus thin load/save so the rules are
 * testable without a browser.
 */

import { mediaVolumeIsSettable } from "@/features/player/data/audioEngine";
import { DEFAULT_VIDEO_QUALITY, VIDEO_QUALITIES, type VideoQuality } from "./cameraQuality";
import { DEFAULT_TIMING_WINDOW, TIMING_WINDOWS, type TimingWindow } from "./playAlongSession";
import { DEFAULT_STOP_MODE, STOP_MODES, type StopMode } from "./stability";

/** "auto" finds the input the bass is on; see `inputLevel.ts`. */
export type InputChannel = "auto" | "both" | "left" | "right";

export type PlayerLevel = "beginner" | "intermediate" | "advanced";
export type PlayStyle = "fingers" | "pick" | "slap";
export const PLAYER_LEVELS: readonly PlayerLevel[] = ["beginner", "intermediate", "advanced"];
export const PLAY_STYLES: readonly PlayStyle[] = ["fingers", "pick", "slap"];
export const GOAL_MAX = 200;

/** "About me", so the coach can fit its advice. Every part is optional. */
export interface PlayerProfile {
  level: PlayerLevel | null;
  style: PlayStyle[];
  goal: string;
}

export const EMPTY_PROFILE: PlayerProfile = { level: null, style: [], goal: "" };

export function isEmptyProfile(p: PlayerProfile): boolean {
  return p.level === null && p.style.length === 0 && p.goal.trim() === "";
}

export function sanitizeProfile(value: unknown): PlayerProfile {
  const v = (value && typeof value === "object" ? value : {}) as Partial<PlayerProfile>;
  return {
    level: PLAYER_LEVELS.includes(v.level as PlayerLevel) ? (v.level as PlayerLevel) : null,
    style: Array.isArray(v.style)
      ? PLAY_STYLES.filter((s) => (v.style as unknown[]).includes(s))
      : [],
    goal: typeof v.goal === "string" ? v.goal.slice(0, GOAL_MAX) : "",
  };
}

export interface PlayAlongSettings {
  /** `MediaDeviceInfo.deviceId`, or "" for the browser default. */
  deviceId: string;
  channel: InputChannel;
  /**
   * Settings from before "auto" have none. Their "both" was only the old default,
   * so it becomes "auto", once.
   */
  channelVersion: number;
  stopMode: StopMode;
  /**
   * Also require the right note. Off = any pluck on time is a hit, which is
   * steadier while pitch detection is still unreliable on some setups.
   */
  checkNotes: boolean;
  /** How far off the beat still counts as perfect, good, or a hit at all. */
  timingWindow: TimingWindow;
  /** Show a coaching tip after each run, stop and loop pass. */
  quickTips: boolean;
  profile: PlayerProfile;
  /**
   * Measured delay per device, milliseconds, from the calibration clicks. It is
   * the whole round trip (output + input), so it replaces the browser's own
   * estimate when present.
   */
  latencyMs: Record<string, number>;
  /**
   * Which clock the delays were measured with. Ones from another than
   * {@link latencyClock} are off by a delay that scoring no longer has, so they
   * are dropped and the player is asked to measure again.
   */
  latencyClock: number;
  /** Recordings play back with Clean bass on. */
  cleanBass: boolean;
  /** How loud the song is behind a recording, 0 to 1. */
  recordingSongLevel: number;
  /** Record films the player with the camera too. */
  recordVideo: boolean;
  /** Not used on an iPhone, which records the best it can. */
  videoQuality: VideoQuality;
  /** Names of inputs that went through setup, newest first. See `recordSetup.ts`. */
  recordInputs: string[];
}

/**
 * 2: the clock no longer adds about 50 ms.
 * 3: on an iPhone, the clicks go through the audio context as songs do there. Elsewhere
 * nothing changed, so what was measured there still counts.
 *
 * A page that has just loaded doesn't know yet that it is on an iPhone, and gets 2. So 3
 * is always kept, and whoever uses the delays loads the settings again once it is known.
 */
const latencyClock = () => (mediaVolumeIsSettable() ? 2 : 3);
const CHANNEL_VERSION = 2;

export const DEFAULT_PLAY_ALONG_SETTINGS: PlayAlongSettings = {
  deviceId: "",
  channel: "auto",
  channelVersion: CHANNEL_VERSION,
  stopMode: DEFAULT_STOP_MODE,
  checkNotes: false,
  timingWindow: DEFAULT_TIMING_WINDOW,
  quickTips: true,
  profile: EMPTY_PROFILE,
  latencyMs: {},
  get latencyClock() {
    return latencyClock();
  },
  cleanBass: true,
  recordingSongLevel: 0.55,
  recordVideo: false,
  videoQuality: DEFAULT_VIDEO_QUALITY,
  recordInputs: [],
};

const KEY = "learn-bass.play-along";
const CHANNELS: readonly InputChannel[] = ["auto", "both", "left", "right"];

export function sanitizePlayAlongSettings(
  value: Partial<PlayAlongSettings> | null | undefined,
): PlayAlongSettings {
  const latencyMs: Record<string, number> = {};
  const clock = value?.latencyClock === 3 ? 3 : latencyClock();
  if (
    value?.latencyClock === clock &&
    value.latencyMs &&
    typeof value.latencyMs === "object"
  ) {
    for (const [id, ms] of Object.entries(value.latencyMs)) {
      if (typeof ms === "number" && Number.isFinite(ms)) {
        latencyMs[id] = Math.min(500, Math.max(-100, Math.round(ms)));
      }
    }
  }
  return {
    deviceId: typeof value?.deviceId === "string" ? value.deviceId : "",
    channel:
      CHANNELS.includes(value?.channel as InputChannel) &&
      !(value!.channel === "both" && value!.channelVersion !== CHANNEL_VERSION)
        ? (value!.channel as InputChannel)
        : DEFAULT_PLAY_ALONG_SETTINGS.channel,
    channelVersion: CHANNEL_VERSION,
    stopMode: STOP_MODES.includes(value?.stopMode as StopMode)
      ? (value!.stopMode as StopMode)
      : DEFAULT_PLAY_ALONG_SETTINGS.stopMode,
    checkNotes:
      typeof value?.checkNotes === "boolean"
        ? value.checkNotes
        : DEFAULT_PLAY_ALONG_SETTINGS.checkNotes,
    timingWindow: TIMING_WINDOWS.includes(value?.timingWindow as TimingWindow)
      ? (value!.timingWindow as TimingWindow)
      : DEFAULT_PLAY_ALONG_SETTINGS.timingWindow,
    quickTips:
      typeof value?.quickTips === "boolean"
        ? value.quickTips
        : DEFAULT_PLAY_ALONG_SETTINGS.quickTips,
    profile: sanitizeProfile(value?.profile),
    latencyMs,
    latencyClock: clock,
    cleanBass:
      typeof value?.cleanBass === "boolean" ? value.cleanBass : DEFAULT_PLAY_ALONG_SETTINGS.cleanBass,
    recordingSongLevel:
      typeof value?.recordingSongLevel === "number" && Number.isFinite(value.recordingSongLevel)
        ? Math.min(1, Math.max(0, value.recordingSongLevel))
        : DEFAULT_PLAY_ALONG_SETTINGS.recordingSongLevel,
    recordVideo:
      typeof value?.recordVideo === "boolean" ? value.recordVideo : DEFAULT_PLAY_ALONG_SETTINGS.recordVideo,
    videoQuality: VIDEO_QUALITIES.includes(value?.videoQuality as VideoQuality)
      ? (value!.videoQuality as VideoQuality)
      : DEFAULT_VIDEO_QUALITY,
    recordInputs: Array.isArray(value?.recordInputs)
      ? value.recordInputs.filter((n): n is string => typeof n === "string" && n !== "").slice(0, 8)
      : [],
  };
}

export function loadPlayAlongSettings(
  storage: Pick<Storage, "getItem"> | null = typeof window === "undefined"
    ? null
    : window.localStorage,
): PlayAlongSettings {
  if (!storage) return DEFAULT_PLAY_ALONG_SETTINGS;
  try {
    const raw = storage.getItem(KEY);
    return raw ? sanitizePlayAlongSettings(JSON.parse(raw)) : DEFAULT_PLAY_ALONG_SETTINGS;
  } catch {
    return DEFAULT_PLAY_ALONG_SETTINGS;
  }
}

export function savePlayAlongSettings(
  settings: PlayAlongSettings,
  storage: Pick<Storage, "setItem"> | null = typeof window === "undefined"
    ? null
    : window.localStorage,
): void {
  try {
    storage?.setItem(KEY, JSON.stringify(sanitizePlayAlongSettings(settings)));
  } catch {
    /* private mode or full: the setting just won't persist */
  }
}

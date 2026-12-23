/**
 * When Record needs the setup dialog, and whether the input that opened is one
 * the player set up. Pure. See docs/recording-studio-plan.md, step 1.
 *
 * Inputs are told apart by name, not by id: with no device picked, Chrome calls
 * whatever input is the system's default "default", so unplugging an interface
 * swaps in the Mac's microphone under the same id.
 */

import type { PlayAlongSettings } from "./playAlongSettings";

type Known = Pick<PlayAlongSettings, "recordInputs" | "latencyMs">;

export const MAX_RECORD_INPUTS = 8;

/** "Default - Scarlett 2i2 USB" and "Scarlett 2i2 USB" are the same input. */
export function inputName(label: string): string {
  return label.replace(/^(default|communications)\s+-\s+/i, "").trim();
}

/**
 * Only before the first setup. Timing that was never measured doesn't bring
 * setup back: it made Record open it every time. A saved timing means setup was
 * done before inputs were remembered.
 */
export function needsRecordSetup(s: Known): boolean {
  return s.recordInputs.length === 0 && Object.keys(s.latencyMs).length === 0;
}

/** Whether the open input is one the player chose, so Record can go ahead. */
export function isKnownInput(s: Known, open: { label: string; deviceId: string }): boolean {
  const name = inputName(open.label);
  // Nothing to tell inputs apart by: don't stand in the way.
  if (!name) return true;
  if (s.recordInputs.length > 0) return s.recordInputs.includes(name);
  return s.latencyMs[open.deviceId] !== undefined;
}

/** The remembered inputs with this one in front. */
export function rememberInput(list: readonly string[], label: string): string[] {
  const name = inputName(label);
  if (!name) return [...list];
  return [name, ...list.filter((n) => n !== name)].slice(0, MAX_RECORD_INPUTS);
}

/**
 * An open-air microphone, which hears the song from the speakers too. By name,
 * so it only catches the usual ones; an interface isn't mistaken for one.
 * AirPods are left out: the song is in your ears then.
 */
export function isOpenMic(label: string): boolean {
  return /microphone|\bmic\b|built-in|webcam|camera/i.test(label) && !/airpods|headset|headphone/i.test(label);
}

"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

/**
 * The player's Web Audio context, and the two iOS workarounds it needs.
 *
 * **Unlocking.** Every browser creates an `AudioContext` suspended and wants a
 * user gesture before it will make sound, but iOS is stricter than the rest:
 * `resume()` on its own can leave the context reporting `running` while the
 * hardware stays silent. What actually starts it is *playing something* from
 * inside the gesture, so `unlockAudio` pushes a one-sample silent buffer
 * through the context as well as resuming it. iOS also parks the context in
 * `interrupted` after a phone call or a screen lock, which no amount of
 * scheduling recovers from — hence the state listener and the re-unlock on the
 * next gesture.
 *
 * **Volume.** iOS ignores writes to `HTMLMediaElement.volume` (there, playback
 * level belongs to the hardware buttons), so the recording's volume and mute
 * controls do nothing on a phone. `mediaVolumeIsSettable` feature-tests for
 * that — no user-agent sniffing — and the player responds by routing the
 * `<audio>` element through this context, where a `GainNode` *is* honoured.
 */

let context: AudioContext | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

/** The shared context, created on first use (suspended until unlocked). */
export function getAudioContext(): AudioContext | null {
  if (context) return context;
  if (typeof window === "undefined") return null;
  const Ctx: typeof AudioContext =
    window.AudioContext ??
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).webkitAudioContext;
  if (!Ctx) return null;
  context = new Ctx();
  context.addEventListener?.("statechange", notify);
  return context;
}

/**
 * Start (or restart) the audio hardware. Must be called synchronously from a
 * real user gesture; safe to call on every gesture, and a no-op once running.
 *
 * Deliberately fire-and-forget: awaiting a blocked `resume()` never settles.
 */
export function unlockAudio(): AudioContext | null {
  const ctx = getAudioContext();
  if (!ctx) return null;
  if (ctx.state === "running") return ctx;

  try {
    // The silent buffer is the part iOS actually reacts to. One frame is
    // enough — it just has to be a real source that starts inside the gesture.
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    /* an OfflineAudioContext in tests, or a context already closed */
  }

  try {
    // `resume()` REJECTS (not throws) when it is refused, so the promise has to
    // be handled or it surfaces as an unhandled rejection.
    const p = ctx.resume?.();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    /* already closed */
  }
  notify();
  return ctx;
}

/**
 * Whether this browser honours `HTMLMediaElement.volume`.
 *
 * iOS ignores the write, but not at once: reading straight back gives the new
 * value, and a moment later it is 1 again (measured on iOS 27). So the probe
 * starts when this module loads and is read later. Until then the answer is
 * "yes"; `useMediaLevel` re-runs when it changes.
 */
let mediaVolumeSettable: boolean | null = null;
const VOLUME_PROBE_MS = 250;

function probeMediaVolume(): void {
  try {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    setTimeout(() => {
      mediaVolumeSettable = Math.abs(probe.volume - 0.5) < 1e-6;
      notify();
    }, VOLUME_PROBE_MS);
  } catch {
    mediaVolumeSettable = false;
  }
}

if (typeof document !== "undefined") probeMediaVolume();

export function mediaVolumeIsSettable(): boolean {
  // `?webaudio-volume=1` forces the iOS path on a desktop browser, which is the
  // only way to exercise it without a phone in hand.
  if (
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("webaudio-volume") === "1"
  ) {
    return false;
  }
  return mediaVolumeSettable ?? true;
}

/**
 * Route an `<audio>` element's output through the shared context so a
 * `GainNode` can set its level. Returns the gain node, or null when the
 * element can't be captured.
 *
 * One-way door: once an element has a `MediaElementAudioSourceNode` it *only*
 * plays through the graph, so a suspended context would mute the recording
 * outright. Callers must only do this once the context is running — see
 * `useMediaLevel`.
 */
const captured = new WeakMap<HTMLMediaElement, GainNode>();

export function captureMediaElement(audio: HTMLMediaElement): GainNode | null {
  const existing = captured.get(audio);
  if (existing) return existing;
  const ctx = getAudioContext();
  if (!ctx?.createMediaElementSource) return null;
  try {
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    source.connect(gain).connect(ctx.destination);
    captured.set(audio, gain);
    return gain;
  } catch (err) {
    console.error("[audioEngine] could not capture the recording", err);
    return null;
  }
}

/**
 * For clicks that a delay is measured or a player is scored with: send them the way the
 * player sends songs here. A song that goes through the context is heard later than the
 * element says, so a delay measured on one way is wrong for the other.
 */
export function playLikeASong(audio: HTMLMediaElement): void {
  if (!mediaVolumeIsSettable() && getAudioContext()?.state === "running") {
    captureMediaElement(audio);
  }
}

/** Its sound goes through the shared context, so it is in step with what else plays there. */
export function playsThroughContext(audio: HTMLMediaElement): boolean {
  return captured.has(audio);
}

/** Live `AudioContext.state` for the diagnostics readout ("none" before use). */
export function useAudioContextState(): string {
  const [state, setState] = useState(() => context?.state ?? "none");
  useEffect(() => {
    const update = () => setState(getAudioContext()?.state ?? "none");
    listeners.add(update);
    update();
    return () => {
      listeners.delete(update);
    };
  }, []);
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** {@link mediaVolumeIsSettable}, for what has to be done again once the probe has answered. */
export function useMediaVolumeSettable(): boolean {
  return useSyncExternalStore(subscribe, mediaVolumeIsSettable, () => true);
}

/**
 * Keep an `<audio>` element at `level` (0 to 1), whatever the platform.
 *
 * Where `audio.volume` is ignored (iOS), the element is routed through a
 * `GainNode` the first time the context is running, and the level is set there
 * from then on. `reapply` is anything else that may have reset the volume.
 */
export function useMediaLevel(
  audioRef: RefObject<HTMLMediaElement | null>,
  level: number,
  hasAudio: boolean,
  reapply?: unknown,
): void {
  const state = useAudioContextState();
  const settable = useMediaVolumeSettable();
  const gainRef = useRef<GainNode | null>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (gainRef.current) {
      const now = getAudioContext()?.currentTime ?? 0;
      gainRef.current.gain.setTargetAtTime(level, now, 0.015);
      return;
    }
    if (settable) {
      audio.volume = level;
      return;
    }
    if (!hasAudio || state !== "running") return;
    const gain = captureMediaElement(audio);
    if (!gain) return;
    gain.gain.value = level;
    gainRef.current = gain;
    // Only the gain node attenuates from now on.
    audio.volume = 1;
  }, [audioRef, level, hasAudio, reapply, state, settable]);
}

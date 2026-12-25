"use client";

import { useCallback, useEffect, useState } from "react";
import { getAudioSync, type AudioSyncSettings } from "@/features/library/data/songStore";
import {
  DEFAULT_SYNTH_TONE,
  loadSynthTone,
  sanitizeSynthSound,
  saveSynthTone,
  settleSound,
  type SettledSound,
  type SynthSound,
  type SynthTone,
} from "./synthTone";

export interface SynthToneState {
  /** What was picked, which may be "auto". */
  sound: SynthSound;
  /** What that comes to for the track on screen. */
  settled: SettledSound;
  tone: SynthTone;
  setSound: (sound: SynthSound) => void;
  setTone: (tone: SynthTone) => void;
}

/**
 * The synth's sound for a song and the sliders every song shares, saved on this
 * device. `persist` is the caller's own writer for the song's settings, so its
 * listener knows the change was its own.
 */
export function useSynthTone(
  songId: string,
  program: number | undefined,
  persist: (patch: Partial<AudioSyncSettings>) => void,
): SynthToneState {
  const [sound, setSoundState] = useState<SynthSound>("auto");
  const [tone, setToneState] = useState<SynthTone>(DEFAULT_SYNTH_TONE);

  // Read after mount, so the server's first render and the browser's agree.
  useEffect(() => {
    setSoundState(sanitizeSynthSound(getAudioSync(songId)?.synthSound));
    setToneState(loadSynthTone());
  }, [songId]);

  const setSound = useCallback(
    (next: SynthSound) => {
      setSoundState(next);
      persist({ synthSound: next });
    },
    [persist],
  );
  const setTone = useCallback((next: SynthTone) => {
    setToneState(next);
    saveSynthTone(next);
  }, []);

  return { sound, settled: settleSound(sound, program), tone, setSound, setTone };
}

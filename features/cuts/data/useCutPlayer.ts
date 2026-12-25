"use client";

/** A `CutTransport` for the page, and its state for React. */

import { useEffect, useMemo, useState } from "react";

import { getAudioContext, unlockAudio } from "@/features/player/data/audioEngine";
import { ringTail, songTimeIn } from "./cutMix";
import type { CutEnding } from "./cutTypes";
import type { CutTimeline } from "./cutTimeline";
import { CutTransport, type CutSound } from "./cutTransport";
import { createStretcher } from "./stretcher";

const EVENTS = ["play", "playing", "pause", "seeked", "timeupdate", "ratechange", "durationchange", "ended"];

export interface CutPlayerState {
  playing: boolean;
  /** Cut time, about four times a second. For anything smoother read the transport. */
  position: number;
  rate: number;
  /** A practice loop is running. */
  looping: boolean;
}

export function useCutPlayer(): { transport: CutTransport | null; state: CutPlayerState } {
  const [transport, setTransport] = useState<CutTransport | null>(null);
  const [state, setState] = useState<CutPlayerState>({ playing: false, position: 0, rate: 1, looping: false });

  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    const t = new CutTransport(ctx, { stretcher: createStretcher(ctx) });
    const read = () =>
      setState({ playing: !t.paused, position: t.currentTime, rate: t.playbackRate, looping: t.looping });
    for (const e of EVENTS) t.addEventListener(e, read);
    setTransport(t);
    // iOS only starts sound from a tap, and parks it again after a call or a lock.
    const unlock = () => void unlockAudio();
    const gestures = ["pointerdown", "touchend", "keydown"] as const;
    for (const g of gestures) window.addEventListener(g, unlock, { passive: true });
    return () => {
      for (const g of gestures) window.removeEventListener(g, unlock);
      for (const e of EVENTS) t.removeEventListener(e, read);
      t.dispose();
    };
  }, []);

  return useMemo(() => ({ transport, state }), [transport, state]);
}

/** A recording ready to play this cut from, with its ring-out made if the cut wants one. */
export function soundFor(
  buffer: AudioBuffer,
  offsetSec: number,
  tl: CutTimeline,
  ending: CutEnding,
): CutSound {
  const last = tl.pieces[tl.pieces.length - 1];
  if (ending.type !== "ring" || !last) return { buffer, offsetSec, tail: null };
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) =>
    buffer.getChannelData(c),
  );
  const pcm = ringTail({ channels, sampleRate: buffer.sampleRate }, songTimeIn(last, tl.musicEnd) + offsetSec);
  const tail = new AudioBuffer({
    length: pcm.channels[0].length,
    numberOfChannels: pcm.channels.length,
    sampleRate: pcm.sampleRate,
  });
  pcm.channels.forEach((x, c) => tail.copyToChannel(x as Float32Array<ArrayBuffer>, c));
  return { buffer, offsetSec, tail };
}

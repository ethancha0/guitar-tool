"use client";

/**
 * Plays takes back: the player's bass alone, with the song behind it, or the
 * written note for comparison.
 *
 * The song plays through an `<audio>` element of its own. The player's element
 * drives the score and the scoring, so touching it here would start both.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { setPreservesPitch } from "@/features/player/data/backingSync";
import {
  captureMediaElement,
  getAudioContext,
  mediaVolumeIsSettable,
  unlockAudio,
} from "@/features/player/data/audioEngine";
import { AudioClock, mediaTimeAtCtx, type Anchor } from "@/features/player/data/audioClock";
import { TrackSynth } from "@/features/player/data/trackSynth";
import { noteClip, wholeClip, type Take, type TakeNote } from "./takes";

export type ListenMode = "bass" | "song" | "written";

/** What is sounding: one note by id, or the whole take. */
export type Sounding = { takeId: number; note: number | "all" } | null;

const FADE_SEC = 0.012;
/** Bass straight from an interface is quiet. Bring its peak up to about here. */
const TARGET_PEAK = 0.7;
const MAX_BOOST = 8;
const SONG_LEVEL = 0.55;
/** How long to give the song to start before playing the bass without it. */
const SONG_START_MS = 2500;
/**
 * The song starts this much before the bass, so its position is known for sure
 * by the time the bass joins it.
 */
const SONG_LEAD_SEC = 0.5;
/** Time to schedule the bass in. */
const JOIN_SEC = 0.05;

interface Loaded {
  takeId: number;
  buffer: AudioBuffer;
  boost: number;
}

function load(ctx: AudioContext, take: Take): Loaded {
  const buffer = ctx.createBuffer(1, take.samples.length, take.sampleRate);
  const out = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const v = take.samples[i] / 32768;
    out[i] = v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  return { takeId: take.id, buffer, boost: peak > 0 ? Math.min(MAX_BOOST, TARGET_PEAK / peak) : 1 };
}

export function useTakePlayer(
  /** The player's recording element; only its source is read. */
  recordingRef: RefObject<HTMLAudioElement | null>,
) {
  const [sounding, setSounding] = useState<Sounding>(null);
  const loaded = useRef<Loaded | null>(null);
  const song = useRef<HTMLAudioElement | null>(null);
  const songClock = useRef<AudioClock | null>(null);
  /** Waiting for the song's position to be measured. */
  const onSongMeasured = useRef<((at: Readonly<Anchor>) => void) | null>(null);
  const synth = useRef<TrackSynth | null>(null);
  const stopNow = useRef<(() => void) | null>(null);
  /** Each request outdates the ones before it, including any still waiting. */
  const request = useRef(0);
  /** Where the sounding bass is in its take, for a playhead. */
  const at = useRef<{ ctx: AudioContext; when: number; from: number; end: number } | null>(null);

  const stop = useCallback(() => {
    request.current += 1;
    stopNow.current?.();
    stopNow.current = null;
    at.current = null;
    song.current?.pause();
    synth.current?.stop();
    setSounding(null);
  }, []);

  /** Take seconds the bass playback has reached, or null when silent. */
  const position = useCallback((): number | null => {
    const a = at.current;
    if (!a) return null;
    return Math.min(a.end, a.from + Math.max(0, a.ctx.currentTime - a.when));
  }, []);

  useEffect(
    () => () => {
      request.current += 1;
      stopNow.current?.();
      song.current?.pause();
      songClock.current?.dispose();
      song.current?.removeAttribute("src");
      synth.current?.dispose();
      synth.current = null;
      loaded.current = null;
    },
    [],
  );

  /**
   * Starts the song at `mediaTime` and tells where it really is once that is
   * certain; null if it won't play. Call it straight from the click.
   */
  const startSong = useCallback(
    (ctx: AudioContext, mediaTime: number, rate: number): Promise<Readonly<Anchor> | null> => {
      const src = recordingRef.current?.currentSrc || recordingRef.current?.src;
      if (!src) return Promise.resolve(null);
      let el = song.current;
      if (!el) {
        el = new Audio();
        el.preload = "auto";
        setPreservesPitch(el);
        song.current = el;
        songClock.current = new AudioClock(el, {
          context: ctx,
          settle: true,
          onAnchor: (at, refined) => refined && onSongMeasured.current?.(at),
        });
      }
      if (el.src !== src) el.src = src;
      if (mediaVolumeIsSettable()) el.volume = SONG_LEVEL;
      else {
        const gain = ctx.state === "running" ? captureMediaElement(el) : null;
        if (gain) gain.gain.value = SONG_LEVEL;
      }
      const a = el;
      return new Promise((resolve) => {
        const finish = (at: Readonly<Anchor> | null) => {
          clearTimeout(timer);
          if (onSongMeasured.current === finish) onSongMeasured.current = null;
          resolve(at);
        };
        const timer = setTimeout(() => finish(null), SONG_START_MS);
        onSongMeasured.current = finish;
        a.currentTime = Math.max(0, mediaTime);
        a.defaultPlaybackRate = rate;
        a.playbackRate = rate;
        a.play().catch(() => finish(null));
      });
    },
    [recordingRef],
  );

  const play = useCallback(
    async (take: Take, what: TakeNote | "all", mode: ListenMode) => {
      stop();
      const ctx = unlockAudio() ?? getAudioContext();
      const one = what === "all" ? null : noteClip(take, what);
      const clip = one ?? (what === "all" ? wholeClip(take) : null);
      if (!ctx || !clip) return;
      const mine = request.current;
      setSounding({ takeId: take.id, note: what === "all" ? "all" : what.note.id });
      const ended = () => {
        if (request.current === mine) stop();
      };

      if (mode === "written" && one && what !== "all") {
        if (!synth.current) {
          synth.current = new TrackSynth(ctx);
          synth.current.setVolume(0.9);
        }
        const { midi, timingOnly } = what.note;
        synth.current.audition({ midi, dead: timingOnly }, ctx.currentTime + 0.05, one.noteLength);
        const timer = setTimeout(ended, (Math.min(one.noteLength, 4) + 0.3) * 1000);
        stopNow.current = () => clearTimeout(timer);
        return;
      }

      if (loaded.current?.takeId !== take.id) loaded.current = load(ctx, take);
      const { buffer, boost } = loaded.current;

      let when = ctx.currentTime + 0.03;
      let from = clip.from;
      if (mode === "song") {
        const at = await startSong(ctx, clip.mediaFrom - SONG_LEAD_SEC * clip.rate, clip.rate);
        if (request.current !== mine) return;
        if (at) {
          // Join the song where it really is, not where it was asked to be:
          // normally still short of the clip, so the bass waits for it.
          when = ctx.currentTime + JOIN_SEC;
          const late = (mediaTimeAtCtx(at, when) - clip.mediaFrom) / clip.rate;
          if (late < 0) when -= late;
          else from += late;
        } else {
          song.current?.pause();
          when = ctx.currentTime + 0.03;
        }
      }
      const duration = clip.from + clip.duration - from;
      if (duration <= 0) return ended();

      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(boost, when + FADE_SEC);
      gain.gain.setValueAtTime(boost, Math.max(when + FADE_SEC, when + duration - FADE_SEC * 3));
      gain.gain.linearRampToValueAtTime(0, when + duration);
      source.connect(gain).connect(ctx.destination);
      source.start(when, from, duration);
      at.current = { ctx, when, from, end: from + duration };
      source.onended = ended;
      stopNow.current = () => {
        source.onended = null;
        try {
          gain.gain.cancelScheduledValues(ctx.currentTime);
          gain.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
          source.stop(ctx.currentTime + 0.05);
        } catch {
          /* already over */
        }
      };
    },
    [startSong, stop],
  );

  return { play, stop, sounding, position };
}

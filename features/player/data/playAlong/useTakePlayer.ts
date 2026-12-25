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
import { AudioClock, heardAheadSec, mediaTimeAtCtx, type Anchor } from "@/features/player/data/audioClock";
import { DEFAULT_SYNTH_TONE, type SettledSound, type SynthTone } from "@/features/player/data/synthTone";
import { TrackSynth } from "@/features/player/data/trackSynth";
import { noteClip, wholeClip, type Take, type TakeNote } from "./takes";
import { recordingClip } from "./recordings";
import { slowDown } from "./slowDown";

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
  speed: number;
  buffer: AudioBuffer;
  boost: number;
}

/** For a whole recording: where to start, and its Clean bass version. */
export interface PlayOptions {
  fromSec?: number;
  /** The take with Clean bass on, sample for sample with the raw one. */
  clean?: Float32Array | null;
  /** Start on the clean version (when there is one) rather than the raw. */
  cleanOn?: boolean;
  /** 0.5 for half speed, at the same pitch. */
  speed?: number;
  /** Everything this playback sounds also goes here (Save video records it). */
  tap?: AudioNode;
}

/** Switching between raw and clean while playing. */
const CROSSFADE_SEC = 0.03;

function load(ctx: AudioContext, take: Take, speed: number): Loaded {
  const samples = slowDown(take.samples, take.sampleRate, speed);
  const buffer = ctx.createBuffer(1, samples.length, take.sampleRate);
  buffer.getChannelData(0).set(samples);
  let peak = 0;
  for (const v of take.samples) if (Math.abs(v) > peak) peak = Math.abs(v);
  return { takeId: take.id, speed, buffer, boost: peak > 0 ? Math.min(MAX_BOOST, TARGET_PEAK / peak) : 1 };
}

function canCapture(el: HTMLMediaElement): boolean {
  const src = el.currentSrc || el.src;
  if (src.startsWith("blob:") || src.startsWith("data:") || el.crossOrigin !== null) return true;
  try {
    return new URL(src, location.href).origin === location.origin;
  } catch {
    return false;
  }
}

export function useTakePlayer(
  /** The player's recording element; only its source is read. */
  recordingRef: RefObject<HTMLAudioElement | null>,
  /** How "as written" sounds; the plain defaults without one. */
  written?: { settled: SettledSound; tone: SynthTone },
  /** The song's file itself, for takes that aren't `exactSong`. */
  songFile?: RefObject<string | null>,
) {
  const writtenRef = useRef(written);
  writtenRef.current = written;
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
  const at = useRef<{ ctx: AudioContext; when: number; from: number; end: number; speed: number } | null>(null);
  const songLevel = useRef(SONG_LEVEL);
  const cleanLoaded = useRef<{ takeId: number; speed: number; source: Float32Array; buffer: AudioBuffer } | null>(null);
  /** The two paths of the sounding recording, to crossfade between. */
  const mix = useRef<{ ctx: AudioContext; raw: GainNode; clean: GainNode | null; boost: number } | null>(null);

  /** The song goes through the audio graph (to be recorded) from now on. */
  const songGain = useRef<GainNode | null>(null);
  /** Taps to let go of when playback stops. */
  const tapped = useRef<Array<() => void>>([]);

  const applySongLevel = useCallback((el: HTMLAudioElement) => {
    if (songGain.current) {
      // Once in the graph, the level is set there only, so it isn't applied twice.
      el.volume = 1;
      songGain.current.gain.value = songLevel.current;
    } else if (mediaVolumeIsSettable()) el.volume = songLevel.current;
    else {
      const ctx = getAudioContext();
      const gain = ctx?.state === "running" ? captureMediaElement(el) : null;
      if (gain) gain.gain.value = songLevel.current;
    }
  }, []);

  /** How loud the song is behind the bass, 0 to 1; applies at once. */
  const setSongLevel = useCallback(
    (level: number) => {
      songLevel.current = Math.max(0, Math.min(1, level));
      if (song.current) applySongLevel(song.current);
    },
    [applySongLevel],
  );

  /** Crossfade the sounding recording to Clean bass or back. */
  const setClean = useCallback((on: boolean) => {
    const m = mix.current;
    if (!m || !m.clean) return;
    const now = m.ctx.currentTime;
    for (const [g, v] of [
      [m.raw, on ? 0 : m.boost],
      [m.clean, on ? 1 : 0],
    ] as const) {
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(v, now + CROSSFADE_SEC);
    }
  }, []);

  const stop = useCallback(() => {
    request.current += 1;
    stopNow.current?.();
    stopNow.current = null;
    at.current = null;
    mix.current = null;
    song.current?.pause();
    synth.current?.stop();
    for (const off of tapped.current) off();
    tapped.current = [];
    setSounding(null);
  }, []);

  /** Take seconds the bass playback has reached, or null when silent. */
  const position = useCallback((): number | null => {
    const a = at.current;
    if (!a) return null;
    return Math.min(a.end, a.from + Math.max(0, a.ctx.currentTime - a.when) * a.speed);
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

  /** The song's own element, made on first use; null without a recording. */
  const songElement = useCallback(
    (ctx: AudioContext, take: Take): HTMLAudioElement | null => {
      const played = recordingRef.current?.currentSrc || recordingRef.current?.src;
      const src = (!take.exactSong && songFile?.current) || played;
      if (!src) return null;
      let el = song.current;
      if (!el) {
        el = new Audio();
        el.preload = "auto";
        setPreservesPitch(el);
        song.current = el;
        const clock = new AudioClock(el, {
          context: ctx,
          settle: true,
          onAnchor: (at, refined) => refined && onSongMeasured.current?.(clock.forSounds(at)),
        });
        songClock.current = clock;
      }
      if (el.src !== src) el.src = src;
      return el;
    },
    [recordingRef, songFile],
  );

  /**
   * Starts the song at `mediaTime` and tells where it really is once that is
   * certain; null if it won't play. Call it straight from the click.
   */
  const startSong = useCallback(
    (ctx: AudioContext, take: Take, mediaTime: number, rate: number): Promise<Readonly<Anchor> | null> => {
      const el = songElement(ctx, take);
      if (!el) return Promise.resolve(null);
      applySongLevel(el);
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
    [songElement, applySongLevel],
  );

  const play = useCallback(
    async (take: Take, what: TakeNote | "all", mode: ListenMode, opts: PlayOptions = {}) => {
      stop();
      const ctx = unlockAudio() ?? getAudioContext();
      const one = what === "all" ? null : noteClip(take, what);
      const clip =
        one ??
        (what !== "all"
          ? null
          : opts.fromSec !== undefined
            ? recordingClip(take, opts.fromSec)
            : wholeClip(take));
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
        synth.current.setSound(writtenRef.current?.settled ?? "finger");
        synth.current.setTone(writtenRef.current?.tone ?? DEFAULT_SYNTH_TONE);
        const { midi, timingOnly } = what.note;
        synth.current.audition({ midi, dead: timingOnly }, ctx.currentTime + 0.05, one.noteLength);
        const timer = setTimeout(ended, (Math.min(one.noteLength, 4) + 0.3) * 1000);
        stopNow.current = () => clearTimeout(timer);
        return;
      }

      const speed = what === "all" ? (opts.speed ?? 1) : 1;
      if (loaded.current?.takeId !== take.id || loaded.current.speed !== speed) loaded.current = load(ctx, take, speed);
      const { buffer, boost } = loaded.current;
      let cleanBuffer: AudioBuffer | null = null;
      if (opts.clean && opts.clean.length === take.samples.length) {
        const c = cleanLoaded.current;
        if (c && c.takeId === take.id && c.speed === speed && c.source === opts.clean) cleanBuffer = c.buffer;
        else {
          const samples = slowDown(opts.clean, take.sampleRate, speed);
          cleanBuffer = ctx.createBuffer(1, samples.length, take.sampleRate);
          cleanBuffer.getChannelData(0).set(samples);
          cleanLoaded.current = { takeId: take.id, speed, source: opts.clean, buffer: cleanBuffer };
        }
      }
      const cleanOn = cleanBuffer !== null && opts.cleanOn === true;

      const tap = opts.tap;
      const link = (node: AudioNode) => {
        if (!tap) return;
        node.connect(tap);
        tapped.current.push(() => {
          try {
            node.disconnect(tap);
          } catch {
            /* already apart */
          }
        });
      };

      let when = ctx.currentTime + 0.03;
      let from = clip.from;
      if (mode === "song" && tap) {
        // Bring the song into the graph so it can be recorded.
        const el = songElement(ctx, take);
        // A song from another site without CORS would go silent in the graph,
        // here and for good after; it stays out of the file instead.
        if (el && !songGain.current && canCapture(el)) {
          songGain.current = captureMediaElement(el);
          applySongLevel(el);
        }
        if (songGain.current) link(songGain.current);
      }
      if (mode === "song") {
        const rate = clip.rate * speed;
        const at = await startSong(ctx, take, clip.mediaFrom - SONG_LEAD_SEC * rate, rate);
        if (request.current !== mine) return;
        if (at) {
          // Join the song where it really is, not where it was asked to be:
          // normally still short of the clip, so the bass waits for it.
          when = ctx.currentTime + JOIN_SEC;
          // An older take was marked with where a slowed song said it was, not with what was heard.
          const mediaFrom = clip.mediaFrom + (take.exactSong || !song.current ? 0 : heardAheadSec(song.current, clip.rate));
          const late = (mediaTimeAtCtx(at, when) - mediaFrom) / rate;
          if (late < 0) when -= late;
          else from += late * speed;
        } else {
          song.current?.pause();
          when = ctx.currentTime + 0.03;
        }
      }
      /** As it will sound, so longer when slowed. */
      const duration = (clip.from + clip.duration - from) / speed;
      if (duration <= 0) return ended();

      // Fades in and out on `gain`; raw and clean each have their own level
      // under it, so switching Clean bass crossfades without a restart.
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + FADE_SEC);
      gain.gain.setValueAtTime(1, Math.max(when + FADE_SEC, when + duration - FADE_SEC * 3));
      gain.gain.linearRampToValueAtTime(0, when + duration);
      gain.connect(ctx.destination);
      link(gain);
      const path = (b: AudioBuffer, level: number) => {
        const source = ctx.createBufferSource();
        const g = ctx.createGain();
        source.buffer = b;
        g.gain.value = level;
        source.connect(g).connect(gain);
        source.start(when, from / speed, duration);
        return { source, g };
      };
      const raw = path(buffer, cleanOn ? 0 : boost);
      const clean = cleanBuffer ? path(cleanBuffer, cleanOn ? 1 : 0) : null;
      const sources = clean ? [raw.source, clean.source] : [raw.source];
      mix.current = { ctx, raw: raw.g, clean: clean?.g ?? null, boost };
      at.current = { ctx, when, from, end: from + duration * speed, speed };
      raw.source.onended = ended;
      stopNow.current = () => {
        raw.source.onended = null;
        try {
          gain.gain.cancelScheduledValues(ctx.currentTime);
          gain.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
          for (const s of sources) s.stop(ctx.currentTime + 0.05);
        } catch {
          /* already over */
        }
      };
    },
    [startSong, songElement, stop, applySongLevel],
  );

  return { play, stop, sounding, position, setClean, setSongLevel };
}

"use client";

/**
 * Plays any part of a session with the song under it. A few seconds at a time are
 * read from disk, laid over the song as a clip would be, and scheduled one after
 * another, so an hour needs no more memory than a minute.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { getAudioContext, unlockAudio } from "@/features/player/data/audioEngine";
import { songOnTake } from "@/features/studio/data/songOnTake";
import { takeOf } from "./session";
import type { SessionMedia } from "./sessionStore";
import { readSound } from "./sound";

const WINDOW_SEC = 8;
/** Read the next window when this much is left to play. */
const AHEAD_SEC = 5;
/** Windows overlap by this much: a slowed song isn't cut at quite the same place in both. */
const BLEND_SEC = 0.03;
const START_SEC = 0.08;
/** Bass straight from an interface is quiet: the same lift as a take gets. */
const TARGET_PEAK = 0.7;
const MAX_BOOST = 8;
/** As the editor starts with. */
const SONG_LEVEL = 0.56;

interface Run {
  from: number;
  to: number;
  /** Audio clock at `from`; null until the first window is ready. */
  when: number | null;
  stop: () => void;
}

export function useSessionPlayer(media: SessionMedia | null, song: AudioBuffer | null, songOn: boolean) {
  const [playing, setPlaying] = useState(false);
  const [positionSec, setPosition] = useState(0);
  const run = useRef<Run | null>(null);
  const songGain = useRef<GainNode | null>(null);
  const at = useRef(0);
  const now = useRef({ media, song, songOn });
  now.current = { media, song, songOn };

  const move = useCallback((sec: number) => {
    at.current = sec;
    setPosition(sec);
  }, []);
  const pause = useCallback(() => {
    run.current?.stop();
    run.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => () => run.current?.stop(), []);

  /** Plays from `from` to `to`, or to the end. */
  const play = useCallback(
    (from = at.current, to = Infinity) => {
      run.current?.stop();
      const ctx = unlockAudio() ?? getAudioContext();
      const { media } = now.current;
      if (!ctx || !media) return;
      const { session, sound } = media;
      const sr = session.sampleRate;
      const total = session.sampleCount;
      const first = Math.round(Math.max(0, from) * sr);
      const last = Math.min(total, Math.round(Math.min(to, total / sr) * sr));
      if (last - first < sr / 10) return;

      const out = ctx.createGain();
      out.connect(ctx.destination);
      const bass = ctx.createGain();
      bass.gain.value = Math.min(MAX_BOOST, TARGET_PEAK / Math.max(1e-4, media.peaks.reduce((a, b) => Math.max(a, b), 0)));
      bass.connect(out);
      const under = ctx.createGain();
      under.gain.value = now.current.songOn ? SONG_LEVEL : 0;
      under.connect(out);
      songGain.current = under;

      const nodes = new Set<AudioBufferSourceNode>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const mine: Run = {
        from: first / sr,
        to: last / sr,
        when: null,
        stop: () => {
          clearTimeout(timer);
          out.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
          for (const n of nodes) n.stop(ctx.currentTime + 0.05);
          setTimeout(() => out.disconnect(), 120);
        },
      };
      run.current = mine;
      setPlaying(true);
      move(mine.from);

      const next = async (a: number) => {
        const b = Math.min(last, a + WINDOW_SEC * sr);
        const samples = await readSound(sound, a, Math.min(last, b + BLEND_SEC * sr));
        if (run.current !== mine) return;
        const { song } = now.current;
        const laid = song ? songOnTake(takeOf(session, samples, a / sr), channelsOf(song), samples.length) : [];
        mine.when ??= ctx.currentTime + START_SEC;
        const t = mine.when + (a - first) / sr;
        // Behind, on a busy page: a moment missing is better than everything late.
        const late = Math.max(0, ctx.currentTime + 0.01 - t);
        const length = samples.length / sr;
        for (const [channels, to] of [
          [[samples], bass],
          [laid, under],
        ] as const) {
          if (!channels.length || late >= length) continue;
          const buffer = ctx.createBuffer(channels.length, samples.length, sr);
          channels.forEach((x, c) => buffer.copyToChannel(x as Float32Array<ArrayBuffer>, c));
          const node = ctx.createBufferSource();
          const g = ctx.createGain();
          node.buffer = buffer;
          node.connect(g).connect(to);
          g.gain.setValueAtTime(0, t + late);
          g.gain.linearRampToValueAtTime(1, t + late + BLEND_SEC);
          g.gain.setValueAtTime(1, Math.max(t + late + BLEND_SEC, t + length - BLEND_SEC));
          g.gain.linearRampToValueAtTime(0, t + length);
          node.start(t + late, late);
          nodes.add(node);
          node.onended = () => {
            nodes.delete(node);
            g.disconnect();
          };
        }
        if (b < last) {
          const wait = mine.when + (b - first) / sr - AHEAD_SEC - ctx.currentTime;
          timer = setTimeout(() => void next(b).catch(failed), Math.max(0, wait * 1000));
        }
      };
      const failed = (err: unknown) => {
        console.warn("[session] could not play", err);
        if (run.current === mine) pause();
      };
      void next(first).catch(failed);
    },
    [move, pause],
  );

  const seek = useCallback(
    (sec: number) => {
      const { media } = now.current;
      if (!media) return;
      const to = Math.max(0, Math.min(media.session.sampleCount / media.session.sampleRate, sec));
      if (run.current) play(to);
      else move(to);
    },
    [move, play],
  );

  useEffect(() => {
    songGain.current?.gain.setTargetAtTime(songOn ? SONG_LEVEL : 0, getAudioContext()?.currentTime ?? 0, 0.015);
  }, [songOn]);
  // The song was read after playing began: from here on with it.
  useEffect(() => {
    const r = run.current;
    if (song && r) play(at.current, r.to);
  }, [song, play]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const step = () => {
      const r = run.current;
      const ctx = getAudioContext();
      if (!r || !ctx) return;
      const sec = r.when === null ? r.from : r.from + Math.max(0, ctx.currentTime - r.when);
      if (sec >= r.to) {
        pause();
        return move(r.to);
      }
      move(sec);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, move, pause]);

  return { playing, positionSec, play, pause, seek };
}

const channelsOf = (b: AudioBuffer) => Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c));

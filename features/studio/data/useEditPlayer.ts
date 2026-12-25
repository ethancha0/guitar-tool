"use client";

/**
 * Plays an edit before it is saved. A take is scheduled from the same pieces,
 * volumes and fades the saved file is made of. Another file plays in its own
 * element, which jumps at each cut, so those can be heard for a moment that the
 * saved file doesn't have.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { captureMediaElement, getAudioContext, unlockAudio } from "@/features/player/data/audioEngine";
import { fadeAt, keptSpans, spansLength, toFileTime, toSourceTime, type Edit, type EditPart, type Span } from "./edit";
import { JOIN_SEC } from "./mix";
import { gainsOf, songShift, type Source } from "./source";

const START_SEC = 0.06;
const SMOOTH_SEC = 0.015;

interface Run {
  spans: Span[];
  /** Seconds into the finished file it started from, and the audio clock then. */
  from: number;
  when: number;
  stop: () => void;
}

/** Inside the part it plays as it will be saved; elsewhere, the recording as it is. */
function rangeFor(source: Source, part: EditPart, at: number): { spans: Span[]; edited: boolean } {
  if (at >= part.from - 0.001 && at < part.to - 0.05) return { spans: keptSpans(part), edited: true };
  return { spans: [{ from: at, to: source.length }], edited: false };
}

export function useEditPlayer(source: Source | null, edit: Edit | null, part: EditPart | null, element: RefObject<HTMLMediaElement | null>) {
  const [playing, setPlaying] = useState(false);
  const [positionSec, setPosition] = useState(0);
  const now = useRef({ source, edit, part });
  now.current = { source, edit, part };
  const run = useRef<Run | null>(null);
  const gains = useRef<{ raw: GainNode; clean: GainNode; song: GainNode } | null>(null);
  const at = useRef(0);

  const move = useCallback((sec: number) => {
    at.current = sec;
    setPosition(sec);
  }, []);

  const pause = useCallback(() => {
    run.current?.stop();
    run.current = null;
    gains.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => () => run.current?.stop(), []);

  const setGains = useCallback((smooth: boolean) => {
    const { source, edit } = now.current;
    if (!source || !edit || !gains.current) return;
    const g = gainsOf(source, edit);
    for (const k of ["raw", "clean", "song"] as const) {
      const p = gains.current[k].gain;
      if (smooth) p.setTargetAtTime(g[k], gains.current[k].context.currentTime, SMOOTH_SEC);
      else p.value = g[k];
    }
  }, []);

  const startTake = useCallback(
    (sec: number): boolean => {
      const { source, edit, part } = now.current;
      const ctx = unlockAudio() ?? getAudioContext();
      if (!ctx || source?.kind !== "take" || !edit || !part) return false;
      const { spans, edited } = rangeFor(source, part, sec);
      const length = spansLength(spans);
      const from = toFileTime(spans, sec);
      const when = ctx.currentTime + START_SEC;

      const out = ctx.createGain();
      out.connect(ctx.destination);
      const fades = edited ? edit : { fadeIn: 0, fadeOut: 0 };
      const scale = Math.min(1, length / Math.max(1e-6, fades.fadeIn + fades.fadeOut));
      out.gain.setValueAtTime(fadeAt(from, length, fades), when);
      for (const t of [fades.fadeIn * scale, length - fades.fadeOut * scale, length]) {
        if (t > from) out.gain.linearRampToValueAtTime(fadeAt(t, length, fades), when + t - from);
      }

      const lane = () => {
        const g = ctx.createGain();
        g.connect(out);
        return g;
      };
      gains.current = { raw: lane(), clean: lane(), song: lane() };
      setGains(false);

      const nodes: AudioBufferSourceNode[] = [];
      const half = JOIN_SEC / 2;
      const shift = songShift(edit, source.sampleRate) / source.sampleRate;
      let base = 0;
      spans.forEach((s, i) => {
        const startsAt = base;
        base += s.to - s.from;
        if (base <= from) return;
        const skip = Math.max(0, from - startsAt);
        const blendIn = i > 0 && skip < 0.001;
        const blendOut = i < spans.length - 1;
        const a = s.from + skip - (blendIn ? half : 0);
        const b = s.to + (blendOut ? half : 0);
        const t = when + startsAt + skip - from - (blendIn ? half : 0);
        for (const [buffer, to, by] of [
          [source.raw, gains.current!.raw, 0],
          [source.clean, gains.current!.clean, 0],
          [source.song, gains.current!.song, shift],
        ] as const) {
          if (!buffer) continue;
          const node = ctx.createBufferSource();
          const g = ctx.createGain();
          node.buffer = buffer;
          node.connect(g).connect(to);
          const curve = (up: boolean) =>
            Float32Array.from({ length: 16 }, (_, k) => Math.sin(((up ? k : 15 - k) / 15) * (Math.PI / 2)));
          if (blendIn) g.gain.setValueCurveAtTime(curve(true), Math.max(ctx.currentTime, t), JOIN_SEC);
          if (blendOut) g.gain.setValueCurveAtTime(curve(false), t + b - a - JOIN_SEC, JOIN_SEC);
          // Before a sound begins there is nothing to start from yet.
          const offset = a + by;
          const late = Math.max(0, -offset);
          if (b - a <= late) continue;
          node.start(t + late, offset + late, b - a - late);
          nodes.push(node);
        }
      });
      run.current = {
        spans,
        from,
        when,
        stop: () => {
          out.gain.cancelScheduledValues(ctx.currentTime);
          out.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
          for (const n of nodes) n.stop(ctx.currentTime + 0.05);
          setTimeout(() => out.disconnect(), 120);
        },
      };
      return true;
    },
    [setGains],
  );

  const startFile = useCallback((sec: number): boolean => {
    const { source, edit, part } = now.current;
    const el = element.current;
    if (!el || source?.kind !== "file" || !edit || !part) return false;
    unlockAudio();
    const { spans, edited } = rangeFor(source, part, sec);
    const from = edited ? toSourceTime(spans, toFileTime(spans, sec)) : sec;
    if (Math.abs(el.currentTime - from) > 0.02) el.currentTime = from;
    void el.play().catch(() => setPlaying(false));
    run.current = { spans, from: edited ? 1 : 0, when: 0, stop: () => el.pause() };
    return true;
  }, [element]);

  const play = useCallback(
    (sec = at.current) => {
      const { source, part } = now.current;
      if (!source || !part) return;
      run.current?.stop();
      // From the end of the part, or of everything: from the top.
      const over = sec >= source.length - 0.05 || Math.abs(sec - part.to) < 0.06;
      const from = over ? part.from : sec;
      const ok = source.kind === "take" ? startTake(from) : startFile(from);
      if (!ok) return;
      move(from);
      setPlaying(true);
    },
    [move, startFile, startTake],
  );

  const seek = useCallback(
    (sec: number) => {
      const { source } = now.current;
      if (!source) return;
      const to = Math.max(0, Math.min(source.length, sec));
      if (run.current) play(to);
      else {
        move(to);
        if (source.kind === "file" && element.current) element.current.currentTime = to;
      }
    },
    [element, move, play],
  );

  // Where it has got to, and the end.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      const r = run.current;
      const { source, edit } = now.current;
      if (!r || !source || !edit) return;
      if (source.kind === "take") {
        const ctx = getAudioContext();
        const t = r.from + Math.max(0, (ctx?.currentTime ?? 0) - r.when);
        if (t >= spansLength(r.spans)) {
          pause();
          return move(r.spans[r.spans.length - 1].to);
        }
        move(toSourceTime(r.spans, t));
      } else if (element.current) {
        const el = element.current;
        const t = el.currentTime;
        const i = r.spans.findIndex((s) => t < s.to - 0.015);
        if (i < 0 || el.ended) {
          pause();
          return move(r.spans[r.spans.length - 1].to);
        }
        if (t < r.spans[i].from - 0.05 && !el.seeking) el.currentTime = r.spans[i].from;
        const fade = r.from ? fadeAt(toFileTime(r.spans, t), spansLength(r.spans), edit) : 1;
        const gain = captureMediaElement(el);
        const level = gainsOf(source, edit).raw * fade;
        if (gain) gain.gain.value = level;
        else el.volume = Math.min(1, level);
        move(t);
      }
      // A hidden tab gets no frames, but the end still has to come.
      if (document.hidden) timer = setTimeout(step, 250);
      else frame = requestAnimationFrame(step);
    };
    const wake = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      step();
    };
    step();
    document.addEventListener("visibilitychange", wake);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [playing, element, move, pause]);

  // Volumes change as it plays; anything that moves sound in time starts it again there.
  useEffect(() => setGains(true), [setGains, source, edit?.bassDb, edit?.songDb, edit?.bassOn, edit?.songOn, edit?.clean]);
  const shape = JSON.stringify([part?.id, part?.from, part?.to, part?.cuts, edit?.nudgeMs, edit?.fadeIn, edit?.fadeOut]);
  const clean = source?.kind === "take" ? source.clean : null;
  const before = useRef({ shape, clean });
  useEffect(() => {
    const same = before.current.shape === shape && before.current.clean === clean;
    before.current = { shape, clean };
    if (same || !run.current) return;
    const t = setTimeout(() => run.current && play(at.current), 120);
    return () => clearTimeout(t);
  }, [shape, clean, play]);

  return { playing, positionSec, play, pause, seek };
}

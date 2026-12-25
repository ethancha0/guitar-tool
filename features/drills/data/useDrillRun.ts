"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AudioClock } from "@/features/player/data/audioClock";
import { getAudioContext, playLikeASong, unlockAudio } from "@/features/player/data/audioEngine";
import { analyzeTakeAsync } from "@/features/player/data/playAlong/analyzeTakeAsync";
import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import {
  noteKey,
  PlayAlongSession,
  TIMING_WINDOW_CONFIG,
  type NoteResult,
} from "@/features/player/data/playAlong/playAlongSession";
import { soundTip, type SoundTip } from "@/features/player/data/playAlong/soundTip";
import type { TakeAnalysis } from "@/features/player/data/playAlong/takeAnalysis";
import { TakeRecorder } from "@/features/player/data/playAlong/takeRecorder";
import { makeTake, takeAnalysisNotes, type Take } from "@/features/player/data/playAlong/takes";
import type { ScoredNote } from "@/features/player/data/playAlong/usePlayAlong";
import { beatSec, makeDrillAudio, type DrillScore } from "./drills";
import { fingerGapDb } from "./drillResult";

export type DrillPhase = "idle" | "counting" | "playing" | "grading" | "done";

export interface DrillResult {
  score: DrillScore;
  take: Take;
  analysis: TakeAnalysis;
  tip: SoundTip;
  fingerGapDb: number | null;
  eighths: boolean;
  /** Played to the end, not stopped early. */
  complete: boolean;
}

/** Timing-only scoring waits this long past a note's window, like Play Along. */
const GRACE_SEC = 0.35;

/** The drill's notes as Play Along scores them: due times in the click track. */
export function drillScoredNotes(score: DrillScore, firstBeatSec: number): ScoredNote[] {
  const beat = beatSec(score.bpm);
  return score.notes.map((n) => {
    const bar = Math.floor(n.beat / score.beatsPerBar);
    return {
      id: n.id,
      scoreTime: n.beat * beat,
      audioTime: firstBeatSec + n.beat * beat,
      midi: n.midi,
      bar: bar + 1,
      key: noteKey(bar, 0, n.id, n.string),
      string: n.string,
      fret: n.fret,
      meta: {
        beatInBar: n.beat - bar * score.beatsPerBar,
        durationBeats: n.lengthBeats,
        timeSig: [score.beatsPerBar, 4],
        occurrence: 1,
        bpm: score.bpm,
      },
    };
  });
}

/**
 * Plays a drill: a bar of count-in, then the click while the player plays,
 * scoring every pluck and keeping the sound. When it ends, the take is graded
 * on timing, volume and length.
 */
export function useDrillRun(input: BassInput, latencySec: () => number) {
  const [phase, setPhase] = useState<DrillPhase>("idle");
  /** Beats since beat 0 of the drill; negative during the count-in. */
  const [beat, setBeat] = useState(0);
  const [marks, setMarks] = useState<ReadonlyMap<number, NoteResult>>(new Map());
  const [result, setResult] = useState<DrillResult | null>(null);
  const stopRef = useRef<((complete: boolean) => void) | null>(null);
  const takeId = useRef(0);

  const start = useCallback(
    (score: DrillScore, opts: { eighths: boolean }) => {
      stopRef.current?.(false);
      const ctx = unlockAudio() ?? getAudioContext();
      if (!ctx) return;
      const sound = makeDrillAudio(score, { eighths: opts.eighths });
      const url = URL.createObjectURL(new Blob([sound.bytes as BlobPart], { type: "audio/wav" }));
      const audio = new Audio(url);
      audio.preload = "auto";
      playLikeASong(audio);

      const notes = drillScoredNotes(score, sound.firstBeatSec);
      const session = new PlayAlongSession(notes, TIMING_WINDOW_CONFIG.normal);
      session.setGrace(GRACE_SEC + latencySec());
      const recorder = new TakeRecorder(ctx.sampleRate);
      const clock = new AudioClock(audio, {
        context: ctx,
        settle: true,
        onAnchor: (p, refined) => recorder.mark({ ...p }, refined),
      });
      const beatLen = beatSec(score.bpm);
      let raf = 0;
      let over = false;

      const flush = () => {
        const next = new Map<number, NoteResult>();
        for (const r of session.allResults()) next.set(r.id, r);
        setMarks(next);
      };
      const tick = () => {
        if (audio.paused) return;
        const now = clock.now();
        if (session.advance(now).length) flush();
        setBeat((now - sound.firstBeatSec) / beatLen);
        setPhase(now < sound.firstBeatSec ? "counting" : "playing");
        raf = requestAnimationFrame(tick);
      };

      const offs = [
        input.onSamples((samples, time) => recorder.push(samples, time)),
        input.holdChannelWhile(() => recorder.busy),
        // Timing only: every attack counts, whatever the note.
        input.onOnset((time) => {
          if (audio.paused) return;
          const media = clock.mediaTimeAt(time - latencySec());
          if (session.pluck({ mediaTime: media, midi: null }).length) flush();
        }),
      ];

      const cleanup = () => {
        cancelAnimationFrame(raf);
        offs.forEach((off) => off());
        audio.pause();
        clock.dispose();
        URL.revokeObjectURL(url);
      };

      const finish = (complete: boolean) => {
        if (over) return;
        over = true;
        stopRef.current = null;
        const playedTo = clock.now();
        if (complete) session.finish();
        else session.settleBefore(playedTo);
        const results = session.allResults().filter((r) => r.final);
        flush();
        cleanup();
        if (!results.length) {
          recorder.flush();
          setPhase("idle");
          return;
        }
        setPhase("grading");
        recorder.finish(ctx.currentTime, latencySec(), (take) => {
          const t = makeTake(++takeId.current, take, notes, results);
          if (!t) {
            setPhase("idle");
            return;
          }
          analyzeTakeAsync({ samples: t.samples, sampleRate: t.sampleRate, notes: takeAnalysisNotes(t) })
            .then((analysis) => {
              const gap = fingerGapDb(score, analysis);
              setResult({
                score,
                take: t,
                analysis,
                tip: soundTip(analysis, { drill: score.id, fingerGapDb: gap }),
                fingerGapDb: gap,
                eighths: opts.eighths,
                complete,
              });
              setPhase("done");
            })
            .catch((err) => {
              console.error("[drill] could not grade the take", err);
              setPhase("idle");
            });
        });
        // Samples keep arriving for the take's tail; stop listening after it.
        const keep = input.onSamples((samples, time) => recorder.push(samples, time));
        const letGo = input.holdChannelWhile(() => recorder.busy);
        setTimeout(() => {
          keep();
          letGo();
          recorder.flush();
        }, 2500);
      };

      audio.addEventListener("play", () => {
        session.setRate(1);
        session.begin(audio.currentTime, 1);
        recorder.begin({ ...clock.position });
        raf = requestAnimationFrame(tick);
      });
      audio.addEventListener("ended", () => finish(true), { once: true });

      stopRef.current = finish;
      setResult(null);
      setMarks(new Map());
      setBeat(-score.beatsPerBar);
      setPhase("counting");
      audio.play().catch((err) => {
        console.error("[drill] the click would not play", err);
        over = true;
        stopRef.current = null;
        cleanup();
        setPhase("idle");
      });
    },
    [input, latencySec],
  );

  /** Stop early: what was played so far is still graded. */
  const stop = useCallback(() => stopRef.current?.(false), []);
  const reset = useCallback(() => {
    stopRef.current?.(false);
    setResult(null);
    setMarks(new Map());
    setPhase("idle");
  }, []);

  useEffect(() => () => stopRef.current?.(false), []);

  return { phase, beat, marks, result, start, stop, reset };
}

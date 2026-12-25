"use client";

/**
 * Runs a session beside the player. It only listens: to the input, the song's element
 * and the camera. Takes, scoring and playback don't know it is there.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { AudioClock } from "@/features/player/data/audioClock";
import { getAudioContext } from "@/features/player/data/audioEngine";
import type { BassInput } from "@/features/player/data/playAlong/bassInput";
import type { SongPlace } from "@/features/player/data/playAlong/songPlaces";
import { askToPersist } from "@/features/player/data/playAlong/recordingStore";
import { filmSession } from "./film";
import type { Session } from "./session";
import { SessionRecorder, type SessionEnd } from "./sessionRecorder";
import { deleteSession, holdSession, sessionSink, tellSessions } from "./sessionStore";

export type SessionEnded = { session: Session; why: SessionEnd | "stopped" };

export function useSessionRecorder(o: {
  /** Recording from now until this is false again. */
  on: boolean;
  /** Sound from an input nobody chose isn't kept. */
  inputOk: boolean;
  input: BassInput;
  audioRef: RefObject<HTMLAudioElement | null>;
  camera: MediaStream | null;
  latencySec: () => number;
  /** `places` when it is a cut of the song that plays. */
  song: { id: string; title: string; track: number; places?: readonly SongPlace[] };
  /** It stopped by itself: turn `on` off. */
  onStopped: () => void;
}) {
  const now = useRef(o);
  now.current = o;
  const recorder = useRef<SessionRecorder | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState({ sec: 0, bytes: 0, marks: 0, heard: true });
  const [ended, setEnded] = useState<SessionEnded | null>(null);
  /** Stops the camera's part and waits for its last piece. */
  const stopFilm = useRef<(() => Promise<void>) | null>(null);

  const { on, input, audioRef } = o;
  useEffect(() => {
    const ctx = getAudioContext();
    const audio = audioRef.current;
    if (!on || !ctx || !audio) return;
    askToPersist();
    setEnded(null);
    const startedAt = Date.now();
    const { song } = now.current;
    const id = `${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
    let why: SessionEnded["why"] = "stopped";
    const rec = new SessionRecorder(
      sessionSink,
      {
        id,
        songId: song.id,
        songTitle: song.title,
        track: song.track,
        ...(song.places && { places: song.places }),
        startedAt,
        sampleRate: ctx.sampleRate,
        latencySec: now.current.latencySec(),
      },
      () => ({ ctx: ctx.currentTime, ms: performance.now() }),
      (reason) => {
        why = reason;
        now.current.onStopped();
      },
    );
    const letGo = holdSession(id);
    const clock = new AudioClock(audio, { context: ctx, settle: true, onAnchor: (p, refined) => rec.position({ ...p }, refined) });
    rec.position({ ...clock.position });
    let heardAt = performance.now();
    const off = input.onSamples((samples, time) => {
      if (!now.current.inputOk) return;
      heardAt = performance.now();
      rec.push(samples, time);
    });
    const freeChannel = input.holdChannelWhile(() => true);
    recorder.current = rec;
    setRunning(true);
    const show = () =>
      setStatus({ sec: rec.sec, bytes: rec.session.bytes, marks: rec.session.marks.length, heard: performance.now() - heardAt < 2000 });
    show();
    const timer = setInterval(show, 500);
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => {
      window.removeEventListener("beforeunload", ask);
      clearInterval(timer);
      off();
      freeChannel();
      clock.dispose();
      recorder.current = null;
      setRunning(false);
      rec.stop(now.current.latencySec());
      const film = stopFilm.current?.();
      stopFilm.current = null;
      void (async () => {
        await film;
        const session = await rec.finish(Date.now());
        letGo();
        // Pressed and pressed again, or the input never gave any sound.
        if (!session.sampleCount) return deleteSession(id).catch(() => undefined);
        tellSessions();
        setEnded({ session, why });
      })();
    };
  }, [on, input, audioRef]);

  // The camera can be turned on, off, or come back during a session.
  const { camera } = o;
  useEffect(() => {
    if (!running || !camera || !recorder.current) return;
    const stop = filmSession(camera, recorder.current);
    stopFilm.current = stop;
    return () => {
      if (stopFilm.current === stop) stopFilm.current = null;
      void stop();
    };
  }, [running, camera]);

  const mark = useCallback(() => {
    const rec = recorder.current;
    if (!rec) return;
    rec.mark();
    setStatus((s) => ({ ...s, marks: rec.session.marks.length }));
  }, []);
  const dismiss = useCallback(() => setEnded(null), []);
  return { running, ...status, mark, ended, dismiss };
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { getNoBass, NO_BASS_EVENT } from "./noBass";

/** The song's no-bass recording, if this browser has one. */
export function useNoBassFile(songId: string): Blob | null {
  const [found, setFound] = useState<{ songId: string; blob: Blob } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const look = () =>
      void getNoBass(songId).then((blob) => !cancelled && setFound(blob ? { songId, blob } : null));
    look();
    window.addEventListener(NO_BASS_EVENT, look);
    return () => {
      cancelled = true;
      window.removeEventListener(NO_BASS_EVENT, look);
    };
  }, [songId]);
  return found?.songId === songId ? found.blob : null;
}

/**
 * Lets the player's `<audio>` play the no-bass recording. Both files have every sound at the
 * same time and are equally long, so only the source changes: sync, loops and speed carry on.
 * Until it is switched on it doesn't touch the element.
 */
export function useNoBassSwitch({
  songId,
  audioRef,
  isPlaying,
  pause,
  resume,
  instead,
}: {
  songId: string;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  isPlaying: () => boolean;
  pause: () => void;
  resume: () => void;
  /** For a cut: its own version, null while there is none. */
  instead?: Blob | null;
}): { available: boolean; on: boolean; toggle: () => void } {
  const songs = useNoBassFile(songId);
  const file = instead === undefined ? songs : instead;
  /** The recording's own source, for switching back. Set while the other one is playing. */
  const original = useRef<string | null>(null);
  const [on, setOn] = useState(false);

  const swap = useCallback(
    (src: string) => {
      const audio = audioRef.current;
      if (!audio) return;
      const { currentTime, playbackRate } = audio;
      const wasPlaying = isPlaying();
      if (wasPlaying) pause();
      const ready = () => {
        // Loading puts the speed back to normal, and Safari also the place.
        audio.playbackRate = playbackRate;
        if (Math.abs(audio.currentTime - currentTime) > 0.001) audio.currentTime = currentTime;
        if (wasPlaying) resume();
      };
      audio.addEventListener("loadeddata", ready, { once: true });
      audio.src = src;
      // Before anything is loaded this says where to start, so the tab's cursor stays put.
      audio.currentTime = currentTime;
    },
    [audioRef, isPlaying, pause, resume],
  );

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (original.current !== null) {
      const url = audio.src;
      swap(original.current);
      original.current = null;
      URL.revokeObjectURL(url);
      setOn(false);
    } else if (file) {
      original.current = audio.src;
      swap(URL.createObjectURL(file));
      setOn(true);
    }
  }, [audioRef, file, swap]);

  // The file was removed, or replaced by another.
  const playing = useRef(file);
  useEffect(() => {
    if (playing.current !== file && original.current !== null) toggle();
    playing.current = file;
  }, [file, toggle]);

  // Another song loads its own recording into the element.
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (original.current !== null && audio) URL.revokeObjectURL(audio.src);
      original.current = null;
      setOn(false);
    };
  }, [songId, audioRef]);

  return { available: file !== null, on, toggle };
}

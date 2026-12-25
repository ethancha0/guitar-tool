"use client";

/** One take, opened: its sound, its player, and renaming, pinning and deleting it. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getBackingAudio } from "@/features/player/data/audioStore";
import {
  DEFAULT_PLAY_ALONG_SETTINGS,
  loadPlayAlongSettings,
  savePlayAlongSettings,
  type PlayAlongSettings,
} from "@/features/player/data/playAlong/playAlongSettings";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import type { Recording } from "@/features/player/data/playAlong/recordings";
import { takeStore } from "@/features/player/data/playAlong/takeStore";
import { useRecordingPlayer } from "@/features/player/data/playAlong/useRecordingPlayer";
import { useTakePlayer } from "@/features/player/data/playAlong/useTakePlayer";
import { toPlaybackAudio, withAudioType } from "@/features/player/data/playbackAudio";
import { loadRecording } from "./useRecordingList";

export function useOpenTake(meta: RecordingMeta, songTitle: string) {
  const [take, setTake] = useState<Recording | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<PlayAlongSettings>(DEFAULT_PLAY_ALONG_SETTINGS);
  const updateSettings = useCallback((patch: Partial<PlayAlongSettings>) => {
    // Read again: the player may have changed other settings in another tab.
    const next = { ...loadPlayAlongSettings(), ...patch };
    savePlayAlongSettings(next);
    setSettings(next);
  }, []);
  /** Only its source is used; see `useTakePlayer`. */
  const songRef = useRef<HTMLAudioElement | null>(null);
  const [hasSong, setHasSong] = useState(false);
  const takePlayer = useTakePlayer(songRef);
  const { stop } = takePlayer;

  // A take moved to the folder while it is open is the same take: read it again
  // only for another one.
  const same = `${meta.songId}\u0000${meta.track}\u0000${meta.recordedAt}`;
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    setTake(null);
    setError(null);
    setHasSong(false);
    setSettings(loadPlayAlongSettings());
    // The song is a bonus: without it the bass still plays.
    Promise.all([loadRecording(meta), getBackingAudio(meta.songId).catch(() => null)])
      .then(async ([rec, file]) => {
        if (cancelled) return;
        if (!rec) return setError("This take is no longer here.");
        const song = file && (rec.exactSong ? (await toPlaybackAudio(file)).blob : withAudioType(file));
        if (cancelled) return;
        if (song) {
          url = URL.createObjectURL(song);
          songRef.current = new Audio();
          songRef.current.preload = "none";
          songRef.current.src = url;
          setHasSong(true);
        }
        setTake(rec);
      })
      .catch((err) => {
        console.warn("[recordings] could not open a take", err);
        if (!cancelled) setError("This take couldn’t be opened.");
      });
    return () => {
      cancelled = true;
      stop();
      songRef.current = null;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [same]);

  const player = useRecordingPlayer({
    recordings: useMemo(() => (take ? [take] : []), [take]),
    selected: take,
    visible: true,
    takePlayer,
    settings,
    updateSettings,
    songTitle,
    hasSong,
  });

  const change = (patch: Partial<Pick<Recording, "name" | "pinned">>) => {
    if (!take) return;
    const next = { ...take, ...patch };
    setTake(next);
    setError(null);
    takeStore()
      ?.save(meta.songId, meta.track, next)
      .then((clip) => {
        if (clip) setTake((t) => (t?.id === next.id && t.video ? { ...t, video: { ...t.video, blob: clip } } : t));
      })
      .catch((err) => {
        console.warn("[recordings] could not save a change", err);
        setTake(take);
        setError("That change couldn’t be saved.");
      });
  };

  /** True once it is gone. */
  const remove = async (): Promise<boolean> => {
    stop();
    try {
      await takeStore()?.remove(meta.songId, meta.track, meta);
      return true;
    } catch (err) {
      console.warn("[recordings] could not delete a take", err);
      setError("This take couldn’t be deleted.");
      return false;
    }
  };

  return { take, card: player.card, error: error ?? player.videoSaveError, change, remove };
}

"use client";

/**
 * One recording's controls: play, seek, with the song or alone, Clean bass, and
 * saving it as a WAV or a video. Used by the player's Recordings panel and the
 * Recordings page, so a take behaves the same in both.
 */

import { useEffect, useRef, useState } from "react";
import { getAudioContext, unlockAudio } from "@/features/player/data/audioEngine";
import type { PlayAlongSettings } from "./playAlongSettings";
import { recordingSec, type Recording } from "./recordings";
import { takeForFile } from "./takeRecorder";
import { useCleanBass } from "./useCleanBass";
import { usePlayhead } from "./usePlayhead";
import type { useTakePlayer } from "./useTakePlayer";
import { exportVideo, VideoExportCancelled } from "./videoExport";
import { videoExtension } from "./videoTake";
import { encodeWav } from "./wav";
import { useWakeLock } from "@/lib/useWakeLock";

export type RecordingListen = "bass" | "song";

/** Save video in progress: how far, 0 to 1. */
export type VideoSaving = { progress: number } | null;

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").trim();

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useRecordingPlayer(o: {
  /** The ones whose Clean bass version is worth keeping. */
  recordings: readonly Recording[];
  selected: Recording | null;
  /** The selected take is on screen, so get its Clean bass version ready. */
  visible: boolean;
  takePlayer: ReturnType<typeof useTakePlayer>;
  settings: Pick<PlayAlongSettings, "cleanBass" | "recordingSongLevel">;
  updateSettings: (patch: Partial<PlayAlongSettings>) => void;
  /** For file names. */
  songTitle: string;
  /** False when the song's own recording isn't on this device: only the bass can play. */
  hasSong?: boolean;
}) {
  const { selected, takePlayer, settings, updateSettings } = o;
  const [cursor, setCursor] = useState(0);
  const hasSong = o.hasSong !== false;
  const [wanted, setListen] = useState<RecordingListen>("song");
  const listen: RecordingListen = hasSong ? wanted : "bass";
  const [speed, setSpeed] = useState(1);
  const cleanBass = useCleanBass(o.recordings, o.visible ? selected : null);
  const cleanOn = settings.cleanBass;
  const playing =
    selected !== null && takePlayer.sounding?.takeId === selected.id && takePlayer.sounding.note === "all";
  const playhead = usePlayhead(takePlayer.position, playing);
  const positionSec = playing ? (playhead ?? cursor) : cursor;

  useEffect(() => {
    takePlayer.setSongLevel(settings.recordingSongLevel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.recordingSongLevel]);

  // Another take starts from its beginning.
  const id = selected?.id;
  useEffect(() => setCursor(0), [id]);
  // A take that played to its end starts from the top next time.
  useEffect(() => {
    if (!playing && selected && cursor >= recordingSec(selected) - 0.2) setCursor(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const play = (rec: Recording, fromSec: number, how = listen, at = speed) => {
    const from = fromSec < recordingSec(rec) - 0.2 ? fromSec : 0;
    setCursor(from);
    void takePlayer.play(rec, "all", how, { fromSec: from, clean: cleanBass.clean, cleanOn, speed: at });
  };

  const fileBase = (rec: Recording) => {
    const song = fileSafe(o.songTitle) || "Song";
    const name = rec.name && fileSafe(rec.name);
    return name ? `${song} - ${name}` : `${song} - take ${rec.number}`;
  };
  const barsText = (rec: Recording) => (rec.barRange ? `, bars ${rec.barRange.from}-${rec.barRange.to}` : "");

  const [videoSaving, setVideoSaving] = useState<VideoSaving>(null);
  // Saving plays the take through; a phone that locks would stop it.
  useWakeLock(videoSaving !== null);
  const [videoSaveError, setVideoSaveError] = useState<string | null>(null);
  const videoAbort = useRef<AbortController | null>(null);
  useEffect(() => () => videoAbort.current?.abort(), []);

  async function saveVideo(rec: Recording) {
    const ctx = unlockAudio() ?? getAudioContext();
    if (!rec.video || videoAbort.current || !ctx) return;
    const ac = new AbortController();
    videoAbort.current = ac;
    setVideoSaveError(null);
    setVideoSaving({ progress: 0 });
    setCursor(0);
    const clean = cleanOn && rec.id === selected?.id ? cleanBass.clean : null;
    let shown = 0;
    try {
      const { blob, mimeType } = await exportVideo({
        ctx,
        video: rec.video,
        durationSec: recordingSec(rec),
        play: (tap) =>
          void takePlayer.play(rec, "all", listen, { fromSec: 0, clean, cleanOn: clean !== null, tap }),
        position: takePlayer.position,
        onProgress: (p) => {
          const pct = Math.floor(p * 100);
          if (pct === shown) return;
          shown = pct;
          setVideoSaving({ progress: p });
        },
        signal: ac.signal,
      });
      const sound = `${clean ? "clean" : "raw"}${listen === "song" ? " with song" : ""}`;
      download(blob, `${fileBase(rec)} (${sound})${barsText(rec)}.${videoExtension(mimeType)}`);
    } catch (err) {
      if (!(err instanceof VideoExportCancelled)) {
        console.warn("[video] could not save the video", err);
        setVideoSaveError("The video couldn’t be saved in this browser.");
      }
    } finally {
      videoAbort.current = null;
      takePlayer.stop();
      setVideoSaving(null);
    }
  }

  function saveWav(rec: Recording) {
    const clean = cleanOn ? cleanBass.clean : null;
    const samples = clean && rec.id === selected?.id ? clean : rec.samples;
    const file = takeForFile({ ...rec, samples });
    const kind = samples === rec.samples ? "raw" : "clean";
    download(
      new Blob([encodeWav([file.samples], rec.sampleRate)], { type: "audio/wav" }),
      `${fileBase(rec)} (${kind})${barsText(rec)}${file.aligned || rec.jumps ? "" : " (slowed)"}.wav`,
    );
  }

  return {
    videoSaveError,
    /** Everything the take's card needs, apart from renaming, pinning and deleting. */
    card: {
      playing,
      positionSec,
      listen,
      hasSong,
      speed,
      songLevel: settings.recordingSongLevel,
      cleanOn,
      clean: { ready: cleanBass.clean !== null, failed: cleanBass.failed },
      videoSaving,
      onPlay: () => {
        if (selected) play(selected, cursor);
      },
      onPause: () => {
        setCursor(takePlayer.position() ?? cursor);
        takePlayer.stop();
      },
      onSeek: (sec: number) => {
        if (playing && selected) play(selected, sec);
        else setCursor(sec);
      },
      onListen: (m: RecordingListen) => {
        setListen(m);
        if (playing && selected) play(selected, positionSec, m);
      },
      onSpeed: (v: number) => {
        setSpeed(v);
        if (playing && selected) play(selected, positionSec, listen, v);
      },
      onSongLevel: (v: number) => updateSettings({ recordingSongLevel: v }),
      onClean: () => {
        updateSettings({ cleanBass: !cleanOn });
        takePlayer.setClean(!cleanOn);
      },
      onSave: saveWav,
      onSaveVideo: (r: Recording) => void saveVideo(r),
      onCancelSaveVideo: () => videoAbort.current?.abort(),
    },
  };
}

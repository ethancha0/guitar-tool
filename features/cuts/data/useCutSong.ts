"use client";

/**
 * Everything the cuts page needs of a song: its recording decoded, its bars, and where the
 * bars are in the recording. Reads the same settings the player does, so a cut follows the
 * same sync, corrections by hand included.
 */

import { useEffect, useMemo, useState } from "react";

import {
  AUDIO_SYNC_EVENT,
  getAudioSync,
  getPreferredTrackIndex,
} from "@/features/library/data/songStore";
import { base64ToBytes } from "@/features/library/data/tabFile";
import { getAudioContext } from "@/features/player/data/audioEngine";
import { getBackingAudio } from "@/features/player/data/audioStore";
import { buildPlaybackSyncMap } from "@/features/player/data/buildSyncMap";
import { extractScoreTimeline, type ScoreTimeline } from "@/features/player/data/scoreTimeline";
import { extractTrackTab, type TrackTab } from "@/features/player/data/trackSynth";
import { decodeAudio } from "@/features/player/data/waveform";
import { pickBassTrackIndex } from "@/features/practice/data/buildChart";
import { createCutTabBuilder, type CutTabBuilder } from "./cutTab";
import { barLoudness, type SongFacts } from "./joinScore";
import { buildSongGrid, type SongGrid } from "./songGrid";
import { extractHarmony, type BarHarmony } from "./songHarmony";

interface Loaded {
  songId: string;
  buffer: AudioBuffer;
  timeline: ScoreTimeline;
  /** The track shown, and what it plays. */
  trackIndex: number;
  tab: TrackTab;
  builder: CutTabBuilder;
  harmony: BarHarmony[];
}

export interface CutSong extends Loaded {
  grid: SongGrid;
  /** For judging joins and suggesting cuts. */
  facts: SongFacts;
}

export type CutSongState =
  | { status: "loading" }
  | { status: "error"; title: string; detail: string }
  | { status: "ready"; song: CutSong };

class NoRecording extends Error {}

async function load(songId: string, tabData: string): Promise<Loaded> {
  const bytes = base64ToBytes(tabData);
  const recording = async () => {
    const blob = await getBackingAudio(songId);
    if (!blob) throw new NoRecording();
    return decodeAudio(blob, getAudioContext() ?? undefined);
  };
  const track = async () => {
    const trackIndex = getPreferredTrackIndex(songId) ?? (await pickBassTrackIndex(bytes)) ?? 0;
    return { trackIndex, tab: await extractTrackTab(bytes, trackIndex) };
  };
  const [buffer, timeline, { trackIndex, tab }, builder, harmony] = await Promise.all([
    recording(),
    extractScoreTimeline(bytes),
    track(),
    createCutTabBuilder(bytes),
    extractHarmony(bytes),
  ]);
  return { songId, buffer, timeline, trackIndex, tab, builder, harmony };
}

export function useCutSong(songId: string, tabData: string): CutSongState {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<{ songId: string; error: unknown } | null>(null);
  /** Counts changes to the sync settings, from here or another tab. */
  const [syncEdits, setSyncEdits] = useState(0);

  useEffect(() => {
    let cancelled = false;
    load(songId, tabData).then(
      (x) => !cancelled && setLoaded(x),
      (error) => {
        console.error("[cuts] could not load the song", error);
        if (!cancelled) setFailed({ songId, error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [songId, tabData]);

  useEffect(() => {
    const bump = () => setSyncEdits((n) => n + 1);
    window.addEventListener(AUDIO_SYNC_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(AUDIO_SYNC_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  /** The settings that move bar lines, as text: a new volume shouldn't rebuild everything. */
  const sync = useMemo(() => {
    void syncEdits;
    if (typeof window === "undefined") return "{}";
    const { syncMap = null, offsetMs = 0 } = getAudioSync(songId) ?? {};
    return JSON.stringify({ syncMap, offsetMs });
  }, [songId, syncEdits]);

  return useMemo((): CutSongState => {
    if (failed?.songId === songId) {
      return failed.error instanceof NoRecording
        ? {
            status: "error",
            title: "The recording isn’t on this device",
            detail: "Cuts are played from the song’s recording. Import the song again with its recording.",
          }
        : {
            status: "error",
            title: "Could not open this song",
            detail: failed.error instanceof Error ? failed.error.message : "Its tab or recording could not be read.",
          };
    }
    if (loaded?.songId !== songId) return { status: "loading" };
    const { syncMap: stored, offsetMs } = JSON.parse(sync);
    const { timeline, buffer } = loaded;
    const built = buildPlaybackSyncMap({
      stored,
      offsetMs,
      scoreEndSec: timeline.endSec,
      audioDurationSec: buffer.duration,
    });
    if (!built.syncMap) {
      return {
        status: "error",
        title: "This song has no timing yet",
        detail: "Open it in the player so the tab can be lined up with the recording, then come back.",
      };
    }
    const synced = built.syncSource === "dtw" || built.syncSource === "anchors";
    const grid = buildSongGrid(timeline, built.syncMap, buffer.duration, synced);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    const facts = { harmony: loaded.harmony, loudness: barLoudness(grid, channels, buffer.sampleRate) };
    return { status: "ready", song: { ...loaded, grid, facts } };
  }, [failed, loaded, songId, sync]);
}

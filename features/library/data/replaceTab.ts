"use client";

import { getBackingAudio } from "@/features/player/data/audioStore";
import { moveCutBars } from "@/features/cuts/data/cutsStore";
import { moveSectionsToTab } from "@/features/cuts/data/moveBars";
import { queueAlignment } from "@/features/player/data/alignmentQueue";
import { extractScoreTimeline } from "@/features/player/data/scoreTimeline";
import { readScoreTempo } from "@/features/player/data/trackSynth";
import type { SongsterrSource } from "@/lib/songsterr/types";
import {
  addImportedSong,
  getImportedSong,
  isBrowserOnly,
  NO_ALIGNMENT,
  patchAudioSync,
  setPreferredTrackIndex,
} from "./songStore";
import { downloadAccountTab, replaceTabInAccount } from "./supabaseSongStore";
import { base64ToBytes, bytesToBase64 } from "./tabFile";

/**
 * Gives a song another tab. It keeps its recording and everything else, and the two are
 * lined up again: the old map and any corrections in it are dropped, because they
 * count seconds in the old tab. Sections for song cuts are moved to the new tab's bars.
 */
export async function replaceSongTab(
  songId: string,
  tab: {
    file: File;
    /** The track of the file to show. */
    track?: number;
    source?: SongsterrSource;
  },
): Promise<void> {
  const bytes = new Uint8Array(await tab.file.arrayBuffer());
  const bpm = await readScoreTempo(bytes);
  if (!bpm) throw new Error("The file could not be read.");

  const here = getImportedSong(songId);
  // The Songsterr bookmark lands in a browser tab that hasn't loaded the song.
  const oldTab = here?.tabData ? base64ToBytes(here.tabData) : await downloadAccountTab(songId);
  const song =
    here && isBrowserOnly(here)
      ? { ...here, bpm, tabFileName: tab.file.name }
      : await replaceTabInAccount(songId, tab.file, bpm);
  const audio = await getBackingAudio(songId).catch(() => undefined);

  // A song that isn't on this device is left for the player to download. That also
  // starts its alignment.
  if (here || audio) {
    addImportedSong({
      ...here,
      ...song,
      tabData: bytesToBase64(bytes),
      songsterrSource: tab.source,
    });
  }
  if (tab.track !== undefined) setPreferredTrackIndex(songId, tab.track);
  patchAudioSync(songId, NO_ALIGNMENT);
  if (audio) {
    void queueAlignment({
      songId,
      gpBytes: bytes,
      audioBlob: audio,
      audioDurationSec: song.durationSec || undefined,
      restart: true,
    });
  }
  if (oldTab) {
    await moveSections(songId, oldTab, bytes).catch((err) =>
      console.error("[replaceTab] could not move the song's sections", err),
    );
  }
}

async function moveSections(songId: string, before: Uint8Array, after: Uint8Array): Promise<void> {
  const [from, to] = await Promise.all([extractScoreTimeline(before), extractScoreTimeline(after)]);
  await moveCutBars(songId, (doc) => moveSectionsToTab(doc, from.bars, to.bars));
}

/** The song a new tab is being looked for. */
export interface SongAwaitingTab {
  id: string;
  title: string;
}

const KEY = "learn-bass.awaiting-tab";
/** Long enough to find the song on Songsterr and click the bookmark. */
const MAX_AGE_MS = 60 * 60_000;

/**
 * Kept while a new tab is looked for: the Songsterr bookmark opens the library in a
 * browser tab of its own, which knows nothing of the player that asked.
 */
export function setSongAwaitingTab(song: SongAwaitingTab | null): void {
  if (song) window.localStorage.setItem(KEY, JSON.stringify({ ...song, at: Date.now() }));
  else window.localStorage.removeItem(KEY);
}

export function getSongAwaitingTab(): SongAwaitingTab | null {
  try {
    const { id, title, at } = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    if (typeof id !== "string" || typeof title !== "string") return null;
    return Date.now() - at < MAX_AGE_MS ? { id, title } : null;
  } catch {
    return null;
  }
}

"use client";

import { moveSongCuts } from "@/features/cuts/data/cutsStore";
import {
  deleteBackingAudio,
  getBackingAudio,
  putBackingAudio,
} from "@/features/player/data/audioStore";
import { moveNoBass } from "@/features/player/data/noBass";
import { queueAlignment } from "@/features/player/data/alignmentQueue";
import {
  addImportedSong,
  getAudioSync,
  getImportedSong,
  getPreferredTrackIndex,
  isPlayableMap,
  isSolvedMap,
  patchAudioSync,
  removeImportedSong,
  setPreferredTrackIndex,
} from "./songStore";
import { uploadSongToAccount } from "./supabaseSongStore";
import { base64ToBytes } from "./tabFile";

/**
 * Moves a song that only exists in this browser into the signed-in account,
 * using the files already here, and starts its alignment if it never had one.
 * Such songs date from before importing needed an account. Returns the id the
 * song has from now on.
 *
 * The id changes because `songs.id` is unique across every account, and songs
 * the app used to ship have the same id in everyone's browser.
 *
 * Nothing local is touched until the account has the song, so a failure leaves
 * it exactly as it was.
 */
export async function saveSongToAccount(songId: string): Promise<string> {
  const song = getImportedSong(songId);
  if (!song?.tabData) throw new Error("This song's tab is not in this browser.");
  const audio = await getBackingAudio(songId);
  if (!audio) {
    throw new Error(
      "This song's recording is no longer in this browser. Import it again.",
    );
  }

  const id = `${songId}-${Date.now().toString(36)}`;
  const tabBytes = base64ToBytes(song.tabData);
  const saved = await uploadSongToAccount({
    song: { ...song, id },
    tabFile: new File([tabBytes as BlobPart], song.tabFileName || "tab.gp"),
    audioFile: new File([audio], song.audioFileNames[0] || "recording.mp3", {
      type: audio.type || "audio/mpeg",
    }),
  });
  if (!saved) throw new Error("This build has no accounts to save to.");

  // From here the account has the song, so nothing below may fail the save.
  try {
    await putBackingAudio(id, audio);
    addImportedSong(saved);
  } catch (err) {
    // No room for a second copy. The player downloads it from the account.
    console.error("[saveSongToAccount] could not keep a local copy", err);
  }

  const sync = getAudioSync(songId);
  if (sync) {
    // Only the user's own settings carry over; how the old copy's alignment
    // went says nothing about the new one.
    const {
      tab: _tab,
      syncMap,
      dtwStatus: _dtwStatus,
      dtwMessage: _dtwMessage,
      dtwReason: _dtwReason,
      dtwQueuedAt: _dtwQueuedAt,
      realignedFor: _realignedFor,
      ...levels
    } = sync;
    // Pushes the map to the new account row too.
    patchAudioSync(id, {
      ...levels,
      ...(syncMap ? { syncMap } : {}),
      ...(isPlayableMap(syncMap) ? { dtwStatus: "ready" as const } : {}),
    });
  }
  const track = getPreferredTrackIndex(songId);
  if (track !== undefined) setPreferredTrackIndex(id, track);

  moveSongCuts(songId, id);
  // From one place in this browser to another. It is never uploaded.
  await moveNoBass(songId, id).catch((err) =>
    console.error("[saveSongToAccount] could not move the no-bass track", err),
  );

  removeImportedSong(songId);
  await deleteBackingAudio(songId).catch((err) =>
    console.error("[saveSongToAccount] could not evict the old copy", err),
  );

  if (!isSolvedMap(sync?.syncMap)) {
    void queueAlignment({
      songId: id,
      gpBytes: tabBytes,
      audioBlob: audio,
      audioDurationSec: song.durationSec || undefined,
      // Places lined up by hand are enough to play on, and help the aligner.
      force: true,
    });
  }
  return id;
}

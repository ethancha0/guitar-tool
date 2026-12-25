/**
 * Tells a tab that an earlier converter damaged from a sound one, by its file alone.
 *
 * Until December 2026 the converter lost the repeats and gave grace notes time of their
 * own. The file can't be repaired from itself, so the player offers to fetch it again.
 * Files made by songsterr-downloader before November 2026 have the same faults.
 */

import type { model } from "@coderline/alphatab";
import { songsterrSongUrl } from "./api";
import { ticksOver } from "./barLength";
import type { SongsterrRevisionMeta } from "./revision";

const MADE_FROM_SONGSTERR = ["Songsterr", "Songsterr Downloader"];

/**
 * Goes in the file's notices: where the tab came from. Files from before the fix lack
 * it, which is how they are told apart.
 */
export function sourceNote({ songId, revisionId }: SongsterrRevisionMeta): string {
  return `${songsterrSongUrl(songId)}&revision=${revisionId}`;
}

/**
 * - `repeats`: a repeat starts and never ends, so its section is played once.
 * - `timing`: a bar holds more than its time signature, so notes in it come late.
 * - `unknown`: it could have lost a repeat that leaves no trace.
 */
export type TabDamage = "repeats" | "timing" | "unknown";

/** What converting may have cost this tab, or null when there is nothing to fear. */
export function tabDamage(score: model.Score): TabDamage | null {
  if (!MADE_FROM_SONGSTERR.includes(score.tab)) return null;
  if (score.notices.includes("songsterr.com")) return null;

  let open = false;
  for (const bar of score.masterBars) {
    if (bar.isRepeatStart) {
      if (open) return "repeats";
      open = true;
    }
    if (bar.repeatCount > 1) open = false;
  }
  if (open) return "repeats";

  const late = score.tracks.some((track) =>
    track.staves.some((staff) => staff.bars.some((bar) => ticksOver(bar) > 0)),
  );
  return late ? "timing" : "unknown";
}

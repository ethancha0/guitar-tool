/**
 * Songsterr for the import dialog, asked from the player's own browser.
 *
 * Songsterr turns servers away since November 2026, ours included, so everything the
 * browser may ask for itself, it does. Our server is the second try, for lookups only:
 * browsers can't read an answer that doesn't allow other sites, and a server on a
 * development machine still gets through. A clear no from Songsterr is not tried again.
 * When nothing works, the dialog says what the player can do on Songsterr itself.
 */

import { resolveSongsterrSong, searchSongsterr } from "./api";
import { fetchRevisionParts, revisionMeta, type ConversionWarning } from "./revision";
import { SongsterrError, type SongsterrErrorCode, type SongsterrSong } from "./types";
import { parseSongsterrUrl, type SongsterrRef } from "./url";

const CODE_BY_STATUS: Record<number, SongsterrErrorCode> = {
  400: "VALIDATION",
  404: "NOT_FOUND",
};

function failedWith(err: unknown, ...codes: SongsterrErrorCode[]): boolean {
  return err instanceof SongsterrError && codes.includes(err.code);
}

/** True when the song may well be there, but only the player can get to it. */
export function isUnreachable(err: unknown): boolean {
  return failedWith(err, "UPSTREAM_FAILED", "REFUSED");
}

async function askServer<T>(path: string): Promise<T> {
  const response = await fetch(path);
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !body) {
    throw new SongsterrError(
      CODE_BY_STATUS[response.status] ?? "UPSTREAM_FAILED",
      body?.error ?? `Songsterr lookup failed (${response.status}).`,
    );
  }
  return body;
}

export async function findSongs(query: string): Promise<SongsterrSong[]> {
  try {
    return await searchSongsterr(query);
  } catch (err) {
    if (!failedWith(err, "UPSTREAM_FAILED")) throw err;
  }
  const { results } = await askServer<{ results: SongsterrSong[] }>(
    `/api/songsterr/search?q=${encodeURIComponent(query)}`,
  );
  return results;
}

/** Looks up a link or song id: the revision the link names, or the current one. */
export async function lookUpSong(
  input: string,
): Promise<{ song: SongsterrSong; ref: SongsterrRef }> {
  try {
    return await resolveSongsterrSong(input);
  } catch (err) {
    if (!failedWith(err, "UPSTREAM_FAILED")) throw err;
  }
  const { song } = await askServer<{ song: SongsterrSong }>(
    `/api/songsterr/song?url=${encodeURIComponent(input)}`,
  );
  return { song, ref: parseSongsterrUrl(input) };
}

export interface SongsterrTab {
  fileName: string;
  data: Uint8Array;
  /** Songsterr's index of each track in the file, which lacks any that failed. */
  partIds: number[];
  warnings: ConversionWarning[];
}

/** `Nirvana` + `Come As You Are` -> `nirvana-come-as-you-are.gp` */
function gpFileName({ artist, title, songId }: SongsterrSong): string {
  const slug = `${artist} ${title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug || `songsterr-${songId}`}.gp`;
}

/** Downloads every track of a looked-up song and builds a Guitar Pro file from them. */
export async function downloadTab(song: SongsterrSong): Promise<SongsterrTab> {
  const meta = revisionMeta(song);
  const [{ parts, warnings }, { convertRevisionToGp7 }] = await Promise.all([
    fetchRevisionParts(meta),
    // alphaTab is large, and only an import needs it here.
    import("./gp7"),
  ]);
  const converted = convertRevisionToGp7({ meta, parts });

  const all = [...warnings, ...converted.warnings];
  if (all.length > 0) {
    console.warn(
      `[songsterr] ${all.length} warning(s) for song ${meta.songId} revision ${meta.revisionId}`,
      all.slice(0, 10),
    );
  }
  return {
    fileName: gpFileName(song),
    data: converted.data,
    partIds: parts.map((part) => part.trackMeta.partId),
    warnings: all,
  };
}

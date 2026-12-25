/**
 * Reads the song that the bookmark (`bookmark.ts`) puts in the link to the library.
 *
 * Anyone can make such a link, and its ids end up in download addresses, so each field
 * is checked and nothing else is kept. The part after `#` never reaches our server.
 */

import { toSong, type RawSong, type RawTrack } from "./api";
import { SongsterrError, type SongsterrSong } from "./types";
import { parseSongsterrUrl, type SongsterrRef } from "./url";

const KEY = "songsterr";
const MAX_TRACKS = 100;
const MAX_TEXT = 300;
/** Some ids hold dots. One is only allowed between other characters, so never `..`. */
const IMAGE = /^(?=.{1,100}$)[\w-]+(\.[\w-]+)*$/;

function damaged(): SongsterrError {
  return new SongsterrError(
    "VALIDATION",
    "The song in that link could not be read. Click the bookmark on Songsterr again.",
  );
}

function wholeNumber(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_TEXT) : undefined;
}

function readTrack(value: unknown): RawTrack {
  const raw = (value ?? {}) as Record<string, unknown>;
  if (!wholeNumber(raw.partId, 0, 1000)) throw damaged();
  const { tuning } = raw;
  return {
    partId: raw.partId,
    instrumentId: wholeNumber(raw.instrumentId, 0, 1024) ? raw.instrumentId : undefined,
    instrument: text(raw.instrument),
    name: text(raw.name),
    tuning:
      Array.isArray(tuning) &&
      tuning.length <= 12 &&
      tuning.every((note) => wholeNumber(note, 0, 127))
        ? tuning
        : undefined,
    difficulty: wholeNumber(raw.difficulty, 1, 8) ? raw.difficulty : undefined,
  };
}

function decode(encoded: string): Record<string, unknown> {
  try {
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) ?? {};
  } catch {
    throw damaged();
  }
}

/** The song in the page's address, or null when there is none. Throws when it's damaged. */
export function readHandoff(hash: string): { song: SongsterrSong; ref: SongsterrRef } | null {
  const encoded = new URLSearchParams(hash.replace(/^#/, "")).get(KEY);
  if (!encoded) return null;

  const raw = decode(encoded);
  if (
    !wholeNumber(raw.songId, 1, Number.MAX_SAFE_INTEGER) ||
    !wholeNumber(raw.revisionId, 1, Number.MAX_SAFE_INTEGER) ||
    typeof raw.image !== "string" ||
    !IMAGE.test(raw.image) ||
    !Array.isArray(raw.tracks) ||
    raw.tracks.length === 0 ||
    raw.tracks.length > MAX_TRACKS
  ) {
    throw damaged();
  }

  const checked: RawSong = {
    songId: raw.songId,
    revisionId: raw.revisionId,
    image: raw.image,
    title: text(raw.title) ?? "Song",
    artist: text(raw.artist),
    tracks: raw.tracks.map(readTrack),
    popularTrackBass: wholeNumber(raw.popularTrackBass, 0, 1000)
      ? raw.popularTrackBass
      : undefined,
    defaultTrack: wholeNumber(raw.defaultTrack, 0, 1000) ? raw.defaultTrack : undefined,
  };
  const song = toSong(checked);
  if (!song) throw damaged();

  // The link only says which part was open. The ids above are the ones that count.
  let trackIndex: number | undefined;
  try {
    trackIndex = parseSongsterrUrl(String(raw.link)).trackIndex;
  } catch {
    // Without it the bass part is picked, as for any other song.
  }
  return { song, ref: { songId: song.songId, revisionId: song.revisionId, trackIndex } };
}

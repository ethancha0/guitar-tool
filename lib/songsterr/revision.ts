/**
 * Songsterr stores the actual tablature as one JSON payload per track ("part"),
 * on a CloudFront bucket keyed by song, revision and a per-revision image hash.
 * Fetching every part gives us the whole score, which `gp7.ts` turns into a
 * Guitar Pro file.
 *
 * This runs in the player's browser. The bucket lets any site read it, and it is the
 * way songsterr-downloader takes too, since Songsterr turns servers away.
 */

import { isTimeoutError } from "./http";
import { SongsterrError, type SongsterrSong } from "./types";

const PART_TIMEOUT_MS = 15_000;
/** Tried in this order for each part. */
const CDNS = [
  "https://dqsljvtekg760.cloudfront.net",
  "https://d3d3l6a6rcgkaf.cloudfront.net",
];

/** Songsterr's sentinel instrument id for percussion tracks. */
export const DRUM_INSTRUMENT_ID = 1024;

/** Track entry as it appears in the revision metadata. */
export interface SongsterrPartMeta {
  /** Position of this track's JSON payload in the revision, i.e. `<partId>.json`. */
  partId: number;
  instrumentId?: number;
  name?: string;
  title?: string;
  tuning?: number[];
  isDrums?: boolean;
}

/** Everything needed to address a revision's part payloads on the CDN. */
export interface SongsterrRevisionMeta {
  songId: number;
  revisionId: number;
  /** Per-revision content hash; the CDN path is invalid without it. */
  image: string;
  title: string;
  artist: string;
  tracks: SongsterrPartMeta[];
}

export interface SongsterrRevisionAutomationTempoPoint {
  measure: number;
  position: number;
  bpm: number;
  /** Denominator the `position` fraction is measured in. */
  type: number;
}

export interface SongsterrBendPoint {
  position: number;
  tone: number;
}

export interface SongsterrNotePayload {
  fret?: number;
  /** 0 is the highest-pitched string — the reverse of alphaTab's numbering. */
  string?: number;
  tie?: boolean;
  slide?: string;
  rest?: boolean;
  dead?: boolean;
  ghost?: boolean;
  /** Hammer-on or pull-off origin. */
  hp?: boolean;
  staccato?: boolean;
  accentuated?: boolean;
  vibrato?: boolean;
  wideVibrato?: boolean;
  harmonic?: string;
  harmonicFret?: number;
  bend?: { tone: number; points: SongsterrBendPoint[] };
}

export interface SongsterrBeatPayload {
  notes?: SongsterrNotePayload[];
  /** Denominator of the beat's base duration, used for tuplets. */
  type?: number;
  duration?: [number, number];
  dots?: number;
  text?: string | { text: string; width?: number };
  velocity?: string;
  rest?: boolean;
  palmMute?: boolean;
  vibrato?: boolean;
  wideVibrato?: boolean;
  vibratoWithTremoloBar?: string;
  pickStroke?: string;
  tuplet?: number;
  /** "beforeBeat" or "onBeat". A grace note takes no time of its own in the bar. */
  graceNote?: string;
}

export interface SongsterrVoicePayload {
  beats?: SongsterrBeatPayload[];
  rest?: boolean;
}

export interface SongsterrMeasurePayload {
  voices?: SongsterrVoicePayload[];
  signature?: [number, number];
  marker?: string | { text: string; width?: number };
  repeatStart?: boolean;
  /** On the last bar of a repeat: how many times it is played in all. */
  repeat?: number;
  /** The times round this bar is played on: `[1]`, `[2]`, `[1, 2]`. */
  alternateEnding?: number[];
  doubleBarline?: boolean;
  rest?: boolean;
}

export interface SongsterrPartPayload {
  name?: string;
  instrumentId?: number;
  tuning?: number[];
  strings?: number;
  measures?: SongsterrMeasurePayload[];
  automations?: { tempo?: SongsterrRevisionAutomationTempoPoint[] };
  partId?: number;
}

export interface SongsterrPart {
  trackMeta: SongsterrPartMeta;
  payload: SongsterrPartPayload;
}

/** Non-fatal problems worth surfacing without failing the whole conversion. */
export interface ConversionWarning {
  code: string;
  message: string;
  location?: string;
  /** The track it is about, when it is about one. */
  partId?: number;
  /** For `bar_length`: the bars, counted from 1. */
  bars?: number[];
}

export interface FetchPartsResult {
  parts: SongsterrPart[];
  /** One `part_missing` for each track that could not be downloaded. */
  warnings: ConversionWarning[];
}

/** What a looked-up song's part payloads are addressed by. */
export function revisionMeta(song: SongsterrSong): SongsterrRevisionMeta {
  if (!song.revisionId || !song.image || song.tracks.length === 0) {
    throw new SongsterrError("NOT_FOUND", "Songsterr has no tab to download for that song.");
  }
  return {
    songId: song.songId,
    revisionId: song.revisionId,
    image: song.image,
    title: song.title,
    artist: song.artist,
    tracks: song.tracks.map((track) => ({
      partId: track.index,
      instrumentId: track.instrumentId < 0 ? undefined : track.instrumentId,
      name: track.name,
      tuning: track.tuning,
      isDrums: track.instrumentId === DRUM_INSTRUMENT_ID,
    })),
  };
}

/** Fetches one part, or gives the reason it could not be had. */
async function fetchPart(
  { songId, revisionId, image }: SongsterrRevisionMeta,
  partId: number,
): Promise<{ payload: SongsterrPartPayload } | { reason: string }> {
  let reason = "";
  for (const cdn of CDNS) {
    try {
      const response = await fetch(`${cdn}/${songId}/${revisionId}/${image}/${partId}.json`, {
        signal: AbortSignal.timeout(PART_TIMEOUT_MS),
      });
      if (response.ok) return { payload: ((await response.json()) ?? {}) as SongsterrPartPayload };
      reason = `status ${response.status}`;
    } catch (err) {
      reason = isTimeoutError(err) ? "timed out" : String(err);
    }
  }
  return { reason };
}

/** Fetches every track of a revision. A track that fails gives a warning; all of them, an error. */
export async function fetchRevisionParts(
  meta: SongsterrRevisionMeta,
): Promise<FetchPartsResult> {
  const parts: SongsterrPart[] = [];
  const warnings: ConversionWarning[] = [];

  const results = await Promise.all(meta.tracks.map((track) => fetchPart(meta, track.partId)));
  results.forEach((result, index) => {
    const trackMeta = meta.tracks[index];
    if ("reason" in result) {
      warnings.push({
        code: "part_missing",
        message: `"${trackMeta.name}" could not be downloaded: ${result.reason}.`,
        partId: trackMeta.partId,
      });
    } else {
      parts.push({ trackMeta, payload: result.payload });
    }
  });

  if (parts.length === 0) {
    throw new SongsterrError(
      "UPSTREAM_FAILED",
      "The tab could not be downloaded from Songsterr.",
      warnings[0]?.message,
    );
  }
  return { parts, warnings };
}

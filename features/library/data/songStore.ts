"use client";

import { useSyncExternalStore } from "react";
import type { SynthSound } from "@/features/player/data/synthTone";
import type { Song } from "../types/song";
import { songs as seedSongs, getSongById as getSeedSongById } from "./songs";
import {
  fetchAlignmentFromAccount,
  isReplacementTab,
  saveSyncMapToAccount,
  useSupabaseSongs,
} from "./supabaseSongStore";
import type { YouTubeSearchResult } from "@/lib/youtube/types";
import type { SongsterrSource } from "@/lib/songsterr/types";

/**
 * Client-side view of user-imported songs. Account-backed imports are cached in
 * memory for the current session and stored in Supabase; localStorage is only
 * the fallback store for songs that have not been persisted to an account.
 */

const STORAGE_KEY = "learn-bass.imported-songs";
const EVENT = "learn-bass:songs-changed";
let sessionSongs: ImportedSong[] = [];
let sessionVersion = 0;

export interface ImportedSong extends Song {
  /** Epoch ms the song was imported. */
  createdAt: number;
  /** Original file names, for display only. */
  tabFileName: string;
  audioFileNames: string[];
  /** Supabase storage paths for account-backed imports. */
  tabStoragePath?: string;
  audioStoragePath?: string;
  /** Optional YouTube result the user paired with the imported tab/audio. */
  youtubeSource?: YouTubeSearchResult;
  /** Songsterr song the tab was downloaded from, when one was used. */
  songsterrSource?: SongsterrSource;
  /** True when this song is known to exist in the signed-in user's account. */
  persisted?: boolean;
}

function read(): ImportedSong[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ImportedSong[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(next: ImportedSong[]): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT));
}

export function addImportedSong(song: ImportedSong): void {
  if (song.tabStoragePath) keepSyncOf(song.id, song.tabStoragePath);
  sessionSongs = [song, ...sessionSongs.filter((s) => s.id !== song.id)];
  sessionVersion += 1;
  if (song.persisted) {
    window.dispatchEvent(new Event(EVENT));
    return;
  }
  writeLocal([song, ...read().filter((s) => s.id !== song.id)]);
}

/**
 * Drops a song from the session cache, this device's store and its per-song
 * settings. The account copy (if any) is removed separately by
 * `deleteSongFromAccount`; see `deleteSong` for the whole sequence.
 */
export function removeImportedSong(id: string): void {
  if (typeof window === "undefined") return;
  sessionSongs = sessionSongs.filter((s) => s.id !== id);
  sessionVersion += 1;
  const local = read();
  const next = local.filter((s) => s.id !== id);
  // Account-backed songs are never in localStorage, so still fire the event.
  if (next.length === local.length) window.dispatchEvent(new Event(EVENT));
  else writeLocal(next);
  forgetSongSettings(id);
}

/**
 * True for a song whose files were never uploaded. Account songs carry
 * `persisted`, with or without their tab downloaded.
 */
export function isBrowserOnly(song: Song | undefined): boolean {
  return Boolean(song?.tabData) && !song?.persisted;
}

export function getImportedSong(id: string): ImportedSong | undefined {
  return (
    sessionSongs.find((s) => s.id === id) ?? read().find((s) => s.id === id)
  );
}

export function hasImportedSong(id: string): boolean {
  return getImportedSong(id) !== undefined;
}

// --- React binding -------------------------------------------------------------

let cache: ImportedSong[] = [];
let cacheKey = "";

function getImportedSnapshot(): ImportedSong[] {
  // useSyncExternalStore needs a stable reference when nothing changed.
  const raw =
    typeof window === "undefined"
      ? "[]"
      : window.localStorage.getItem(STORAGE_KEY) ?? "[]";
  const sessionKey = `${sessionVersion}:${sessionSongs.map((s) => s.id).join("|")}`;
  const nextKey = `${raw}|${sessionKey}`;
  if (nextKey !== cacheKey) {
    cacheKey = nextKey;
    const local = read();
    const seen = new Set(sessionSongs.map((s) => s.id));
    cache = [...sessionSongs, ...local.filter((s) => !seen.has(s.id))];
  }
  return cache;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PREFERRED_TRACK_KEY) dropReplacedTabs();
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * The Songsterr bookmark gives a song its new tab in a browser tab of its own. The copy
 * in this one then no longer goes with the sync settings. Without it an account song is
 * downloaded again, and one that is only in this browser is read from its storage.
 */
function dropReplacedTabs(): void {
  const sync = readAudioSyncMap();
  const current = sessionSongs.filter(({ id, persisted, tabStoragePath }) =>
    persisted ? (sync[id]?.tab ?? tabStoragePath) === tabStoragePath : false,
  );
  if (current.length === sessionSongs.length) return;
  sessionSongs = current;
  sessionVersion += 1;
}

const EMPTY: ImportedSong[] = [];

export function useImportedSongs(): ImportedSong[] {
  return useSyncExternalStore(subscribe, getImportedSnapshot, () => EMPTY);
}

/**
 * Everything the user has imported (newest first) plus any bundled song that
 * hasn't been installed into the store yet, so the library isn't empty while
 * the bundled assets are still downloading.
 */
export function useAllSongs(): Song[] {
  const imported = useImportedSongs();
  const remote = useSupabaseSongs();
  const installed = new Set(imported.map((s) => s.id));
  const visibleImported = [...imported];
  for (const song of remote) {
    if (!installed.has(song.id)) visibleImported.push(song);
  }
  const visible = new Set(visibleImported.map((s) => s.id));
  return [...visibleImported, ...seedSongs.filter((s) => !visible.has(s.id))];
}

export function useSongById(id: string): Song | undefined {
  const imported = useImportedSongs();
  const remote = useSupabaseSongs();
  return (
    imported.find((s) => s.id === id) ??
    remote.find((s) => s.id === id) ??
    getSeedSongById(id)
  );
}

// --- Preferred instrument (per song) -----------------------------------------

const PREFERRED_TRACK_KEY = "learn-bass.preferred-track";

function readPreferredTrackMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(PREFERRED_TRACK_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** The track index the user last viewed for this song, if any. */
export function getPreferredTrackIndex(songId: string): number | undefined {
  if (typeof window === "undefined") return undefined;
  return readPreferredTrackMap()[songId];
}

export function setPreferredTrackIndex(songId: string, index: number): void {
  if (typeof window === "undefined") return;
  const map = readPreferredTrackMap();
  map[songId] = index;
  window.localStorage.setItem(PREFERRED_TRACK_KEY, JSON.stringify(map));
}

// --- Notation display (global) -----------------------------------------------

const TAB_ONLY_KEY = "learn-bass.tab-only";

/** Whether the score is rendered as tablature only (standard notation hidden). */
export function getTabOnly(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(TAB_ONLY_KEY) === "1";
}

/**
 * The stored preference, or `undefined` when the user has never set one — the
 * player defaults it by screen size, which `getTabOnly` can't express.
 */
export function getStoredTabOnly(): boolean | undefined {
  if (typeof window === "undefined") return undefined;
  const raw = window.localStorage.getItem(TAB_ONLY_KEY);
  return raw === null ? undefined : raw === "1";
}

export function setTabOnly(value: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TAB_ONLY_KEY, value ? "1" : "0");
}

const SHOW_COUNTS_KEY = "learn-bass.show-counts";

/** Whether the counting line ("1 & 2 &") shows under the tab. On by default. */
export function getShowCounts(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(SHOW_COUNTS_KEY) !== "0";
}

export function setShowCounts(value: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SHOW_COUNTS_KEY, value ? "1" : "0");
}

// --- Score appearance (global) ----------------------------------------------

export interface ScoreAppearance {
  /** alphaTab display scale, where 1 is 100%. */
  scale: number;
  /** alphaTab layout stretch force. Lower values fit more notes per row. */
  stretch: number;
  /** Guitar tablature number font size, in CSS pixels. */
  tabNumberSize: number;
  /** Bar number font size, in CSS pixels. */
  barNumberSize: number;
  /** Text font family for tablature and bar numbers. */
  numberFontFamily: string;
  /** CSS hex color for the sheet surface behind the notation. */
  sheetColor: string;
  /** CSS hex color for primary notation glyphs and tab numbers. */
  inkColor: string;
  /** CSS hex color for staff lines. */
  staffLineColor: string;
  /** CSS hex color for bar numbers. */
  barNumberColor: string;
}

export const DEFAULT_SCORE_APPEARANCE: ScoreAppearance = {
  scale: 1,
  stretch: 0.8,
  tabNumberSize: 20,
  barNumberSize: 11,
  numberFontFamily: "Arial",
  sheetColor: "#FFFFFF",
  inkColor: "#1D1D1F",
  staffLineColor: "#B9B9BF",
  barNumberColor: "#6A6A6F",
};

type ScoreColors = Pick<
  ScoreAppearance,
  "sheetColor" | "inkColor" | "staffLineColor" | "barNumberColor"
>;

const DARK_SCORE_COLORS: ScoreColors = {
  sheetColor: "#151517",
  inkColor: "#F5F5F7",
  staffLineColor: "#5A5A60",
  barNumberColor: "#A1A1A6",
};

/** What an untouched setting held before the redesign, by field. */
const LEGACY_SCORE_DEFAULTS: Partial<ScoreAppearance> = {
  numberFontFamily: "Serif",
  sheetColor: "#FDF5E6",
  inkColor: "#000000",
  staffLineColor: "#a5a5a5",
  barNumberColor: "#c80000",
};

const SCORE_APPEARANCE_VERSION = 2;

/**
 * The colours to draw with. They follow the theme only while all four are
 * untouched: once someone picks one, mixing it with dark-mode values could put
 * dark ink on a dark sheet.
 */
export function resolveScoreColors(
  appearance: ScoreAppearance,
  dark: boolean,
): ScoreColors {
  const { sheetColor, inkColor, staffLineColor, barNumberColor } = appearance;
  const chosen = { sheetColor, inkColor, staffLineColor, barNumberColor };
  const untouched = (Object.keys(chosen) as (keyof ScoreColors)[]).every(
    (key) =>
      chosen[key].toLowerCase() === DEFAULT_SCORE_APPEARANCE[key].toLowerCase(),
  );
  return dark && untouched ? DARK_SCORE_COLORS : chosen;
}

/** Drops fields that were only ever the old defaults, so they pick up the new. */
export function migrateScoreAppearance(
  stored: (Partial<ScoreAppearance> & { version?: number }) | null,
): Partial<ScoreAppearance> | null {
  if (!stored || stored.version === SCORE_APPEARANCE_VERSION) return stored;
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([key, value]) =>
        LEGACY_SCORE_DEFAULTS[key as keyof ScoreAppearance] !== value,
    ),
  );
}

const SCORE_APPEARANCE_KEY = "learn-bass.score-appearance";

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeNumberFontFamily(value: unknown): string {
  if (
    value === "Arial" ||
    value === "Serif" ||
    value === "Georgia" ||
    value === "Verdana"
  ) {
    return value;
  }
  return DEFAULT_SCORE_APPEARANCE.numberFontFamily;
}

export function sanitizeScoreAppearance(
  value: Partial<ScoreAppearance> | null | undefined,
): ScoreAppearance {
  return {
    scale: clampNumber(value?.scale, 0.75, 2, DEFAULT_SCORE_APPEARANCE.scale),
    stretch: clampNumber(
      value?.stretch,
      0.35,
      2,
      DEFAULT_SCORE_APPEARANCE.stretch,
    ),
    tabNumberSize: clampNumber(
      value?.tabNumberSize,
      10,
      22,
      DEFAULT_SCORE_APPEARANCE.tabNumberSize,
    ),
    barNumberSize: clampNumber(
      value?.barNumberSize,
      9,
      18,
      DEFAULT_SCORE_APPEARANCE.barNumberSize,
    ),
    numberFontFamily: sanitizeNumberFontFamily(value?.numberFontFamily),
    sheetColor: isHexColor(value?.sheetColor)
      ? value.sheetColor
      : DEFAULT_SCORE_APPEARANCE.sheetColor,
    inkColor: isHexColor(value?.inkColor)
      ? value.inkColor
      : DEFAULT_SCORE_APPEARANCE.inkColor,
    staffLineColor: isHexColor(value?.staffLineColor)
      ? value.staffLineColor
      : DEFAULT_SCORE_APPEARANCE.staffLineColor,
    barNumberColor: isHexColor(value?.barNumberColor)
      ? value.barNumberColor
      : DEFAULT_SCORE_APPEARANCE.barNumberColor,
  };
}

export function getScoreAppearance(): ScoreAppearance {
  if (typeof window === "undefined") return DEFAULT_SCORE_APPEARANCE;
  try {
    const raw = window.localStorage.getItem(SCORE_APPEARANCE_KEY);
    return sanitizeScoreAppearance(
      migrateScoreAppearance(raw ? JSON.parse(raw) : null),
    );
  } catch {
    return DEFAULT_SCORE_APPEARANCE;
  }
}

export function setScoreAppearance(value: ScoreAppearance): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    SCORE_APPEARANCE_KEY,
    JSON.stringify({
      ...sanitizeScoreAppearance(value),
      version: SCORE_APPEARANCE_VERSION,
    }),
  );
}

// --- Count-in (global) -------------------------------------------------------

const COUNT_IN_KEY = "learn-bass.count-in";

/**
 * Whether a bar of metronome clicks plays before playback starts. A practice
 * habit rather than a property of a song, so it is stored globally like the
 * notation mode.
 */
export function getCountIn(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(COUNT_IN_KEY) === "1";
}

export function setCountIn(value: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(COUNT_IN_KEY, value ? "1" : "0");
}

// --- Metronome (global) ------------------------------------------------------

const METRONOME_KEY = "learn-bass.metronome";

export interface StoredMetronome {
  on: boolean;
  /** 0..1 */
  volume: number;
  /** Also click halfway between beats. */
  eighths: boolean;
}

const DEFAULT_STORED_METRONOME: StoredMetronome = { on: false, volume: 0.7, eighths: false };

export function sanitizeMetronome(x: unknown): StoredMetronome {
  const o = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
  const volume = typeof o.volume === "number" && Number.isFinite(o.volume) ? o.volume : 0.7;
  return {
    on: o.on === true,
    volume: Math.max(0, Math.min(1, volume)),
    eighths: o.eighths === true,
  };
}

/** The click during the song. A practice habit, so global like the count-in. */
export function getMetronome(): StoredMetronome {
  if (typeof window === "undefined") return DEFAULT_STORED_METRONOME;
  try {
    return sanitizeMetronome(JSON.parse(window.localStorage.getItem(METRONOME_KEY) ?? "null"));
  } catch {
    return DEFAULT_STORED_METRONOME;
  }
}

export function setMetronome(value: StoredMetronome): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(METRONOME_KEY, JSON.stringify(sanitizeMetronome(value)));
}

// --- Audio sync settings (per song) ----------------------------------------------

export const AUDIO_SYNC_KEY = "learn-bass.audio-sync";
/**
 * Fired on `window` after any write to the sync settings. Unlike `storage` this
 * reaches listeners in the tab that did the writing, so the player can pick up
 * an anchor edited on the sync-debug page without a reload.
 */
export const AUDIO_SYNC_EVENT = "learn-bass:audio-sync-changed";

/**
 * A persisted score↔audio mapping. `points` are `{ scoreTime, audioTime }` in
 * seconds (see `features/player/data/syncMap.ts`); when present the player uses
 * this instead of `offsetMs`.
 */
/**
 * A manual correction: "this exact score position IS this exact recording
 * position". Anchors are authored by the user (waveform editor / nudge) and are
 * always applied *after* the automatic map, so they win.
 */
export interface SyncAnchor {
  scoreTime: number;
  audioTime: number;
  /** Optional note, e.g. "chorus 2 downbeat". */
  label?: string;
  createdAt?: number;
}

export interface StoredSyncMap {
  /**
   * The automatic (DTW or offset) mapping, seconds, strictly monotone. `swing` marks the
   * points inside a beat that the band plays late (align/swing.py).
   */
  points: Array<{ scoreTime: number; audioTime: number; confidence?: number; swing?: boolean }>;
  /**
   * Manual anchors layered on top of `points`. Kept separate so re-running the
   * automatic pass never discards the user's corrections, and so the offline
   * refiner can be told which regions are already trusted.
   */
  anchors?: SyncAnchor[];
  /** e.g. "offset", "dtw:mrmsdtw", "dtw:mrmsdtw+anchors", or "anchor-only" with no `points`. */
  method: string;
  status: "ok" | "low-confidence";
  /** Score length the map was generated against, for staleness detection. */
  scoreEndSec?: number;
  /** Recording length the map was generated against. */
  audioDurationSec?: number;
  diagnostics?: Record<string, unknown>;
  createdAt: number;
  /**
   * Last edit (anchor, nudge) after `createdAt`. Which of two copies is newer
   * is decided by this, so an edit on one device reaches the others.
   */
  updatedAt?: number;
  /**
   * `ALIGNER_VERSION` of the aligner that solved `points`. Absent on maps from
   * before it was recorded, which count as version 1.
   */
  alignerVersion?: number;
}

/** When a map last changed, for picking the newer of two copies. */
export function syncMapStamp(map: StoredSyncMap): number {
  return map.updatedAt ?? map.createdAt;
}

/** The aligner solved this map. */
export function isSolvedMap(map: StoredSyncMap | null | undefined): boolean {
  return (map?.points?.length ?? 0) >= 2;
}

/**
 * Good enough to play on: solved, or lined up by hand in at least two places. One
 * place says where the song starts, but not how fast the recording goes.
 */
export function isPlayableMap(map: StoredSyncMap | null | undefined): boolean {
  return isSolvedMap(map) || (map?.anchors?.length ?? 0) >= 2;
}

/**
 * Why a song has no map. It decides whether trying again can help.
 *
 * - `mismatch`: the aligner compared the tab with the recording and they don't fit.
 *   It would say the same again.
 * - `interrupted`: the run was cut off, which says nothing about the song.
 */
export type AlignFailure = "mismatch" | "interrupted";

export interface AudioSyncSettings {
  /**
   * Storage path of the account's tab that all this is about. A song can be given
   * another tab, on any device, and seconds in the old one mean nothing there.
   */
  tab?: string;
  /** mp3 lead-in offset in ms — the fallback/manual mapping (offset + global fit). */
  offsetMs: number;
  /** Nonlinear score↔audio mapping (from DTW or manual anchors); preferred. */
  syncMap?: StoredSyncMap;
  /**
   * The places the account had when this device last read or wrote it. What differs from
   * them in `syncMap` was done here since, and is all this device may change there.
   */
  accountPlaces?: SyncAnchor[];
  /**
   * Import-time DTW readiness. New imports hold the player until this leaves
   * `pending`; manual retries do not need to block an already usable song.
   *
   * `queued` means the run was handed to CI (see the GitHub Action path in
   * `alignmentQueue`). It blocks just as `pending` does — the distinction is
   * only that the wait is minutes rather than seconds, and on someone else's
   * machine, which the loading overlay says out loud.
   */
  dtwStatus?: "pending" | "queued" | "ready" | "failed";
  /**
   * Why the last run failed or could not start, in words for the user. Kept
   * so the player can still say so after a reload.
   */
  dtwMessage?: string;
  /** What `dtwMessage` comes down to, when it is known. */
  dtwReason?: AlignFailure;
  /**
   * Server time at which the CI run that is out was asked for; a map or a failure older
   * than that isn't its answer.
   */
  dtwQueuedAt?: number;
  /**
   * Aligner version this device last asked for the song and will get an answer from,
   * so it asks once. A run that was cut off doesn't count.
   */
  realignedFor?: number;
  /** Persisted "original recording" channel state. */
  backingVol?: number;
  backingMuted?: boolean;
  /** Persisted level for the synthesized reference tone of the shown track. */
  synthVol?: number;
  synthMuted?: boolean;
  /** The synth's sound, e.g. "slap". One song is slapped, the next is not. */
  synthSound?: SynthSound;
  /**
   * Practice mode's *input* synth — the note the player's own keystroke fires.
   * A channel of its own rather than a share of `synthVol`: the whole point of
   * that screen is hearing your strike against the reference, which means
   * setting the two levels against each other.
   */
  strikeVol?: number;
  strikeMuted?: boolean;
}

function readAudioSyncMap(): Record<string, AudioSyncSettings> {
  try {
    const raw = window.localStorage.getItem(AUDIO_SYNC_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function getAudioSync(songId: string): AudioSyncSettings | undefined {
  if (typeof window === "undefined") return undefined;
  return readAudioSyncMap()[songId];
}

/**
 * Forgets what is stored about the sync of an earlier tab, now that the song has `tab`.
 * Settings that don't say which tab they are about are from before a tab could be
 * replaced, so they are about the song's first.
 */
function keepSyncOf(songId: string, tab: string): void {
  const sync = getAudioSync(songId);
  if (sync?.tab === tab) return;
  const another = sync?.tab ? true : isReplacementTab(tab);
  try {
    writeAudioSync(songId, { ...(another ? NO_ALIGNMENT : {}), tab });
  } catch (err) {
    // No room, or no storage at all. The song can still be played.
    console.error("[songStore] could not note which tab the song has", err);
  }
}

/** What the settings of a song say before anything was lined up. */
export const NO_ALIGNMENT = {
  syncMap: undefined,
  accountPlaces: undefined,
  offsetMs: 0,
  dtwStatus: undefined,
  dtwMessage: undefined,
  dtwReason: undefined,
  dtwQueuedAt: undefined,
  realignedFor: undefined,
} satisfies Partial<AudioSyncSettings>;

/** Shallow-merges `patch` into this device's stored sync settings for a song. */
function writeAudioSync(
  songId: string,
  patch: Partial<AudioSyncSettings>,
): void {
  if (typeof window === "undefined") return;
  const map = readAudioSyncMap();
  const current: AudioSyncSettings = map[songId] ?? { offsetMs: 0 };
  map[songId] = { ...current, ...patch };
  window.localStorage.setItem(AUDIO_SYNC_KEY, JSON.stringify(map));
  window.dispatchEvent(new Event(AUDIO_SYNC_EVENT));
}

/**
 * Shallow-merges `patch` into this song's stored sync settings.
 *
 * A patch that carries a `syncMap` is also pushed to the song's account row, so
 * a mapping solved once on this device travels with the song. That covers the
 * DTW result and any anchor the user edits afterwards, since both land here.
 * The push is fire-and-forget: the local write above is what playback reads,
 * and a signed-out or device-only song simply has no row to update.
 */
export function patchAudioSync(
  songId: string,
  patch: Partial<AudioSyncSettings>,
): void {
  if (typeof window === "undefined") return;
  // A map passing through here is either new or edited, so it is the newest
  // copy anywhere.
  if (patch.syncMap) {
    patch = { ...patch, syncMap: { ...patch.syncMap, updatedAt: Date.now() } };
    // From before `accountPlaces`: with a solved map, the places here were saved too.
    const before = getAudioSync(songId);
    if (before?.syncMap && !before.accountPlaces && isSolvedMap(before.syncMap)) {
      patch.accountPlaces = before.syncMap.anchors ?? [];
    }
  } else if ("syncMap" in patch) {
    patch = { ...patch, accountPlaces: undefined };
  }
  writeAudioSync(songId, patch);
  // `in` rather than a truthiness test: clearing the map is a change to push
  // too, and it arrives as an explicit `syncMap: undefined`.
  if ("syncMap" in patch) {
    void pushSyncMap(songId).catch((err) => {
      console.error("[songStore] could not save sync map to account", err);
    });
  }
}

const samePlace = (a: SyncAnchor, b: SyncAnchor) => Math.abs(a.scoreTime - b.scoreTime) < 0.005;
const has = (places: readonly SyncAnchor[], a: SyncAnchor) =>
  places.some((b) => samePlace(a, b) && a.audioTime === b.audioTime);

/**
 * The places the account has, with what was set, moved or removed here since it had
 * `before`. Another device may have changed others meanwhile, and those stay as they are.
 */
export function mergePlaces(
  before: readonly SyncAnchor[] = [],
  mine: readonly SyncAnchor[] = [],
  theirs: readonly SyncAnchor[] = [],
): SyncAnchor[] | undefined {
  const set = mine.filter((a) => !has(before, a));
  const removed = before.filter((a) => !mine.some((b) => samePlace(a, b)));
  const changed = [...set, ...removed];
  const merged = [...theirs.filter((a) => !changed.some((b) => samePlace(a, b))), ...set];
  return merged.length ? merged.sort((a, b) => a.scoreTime - b.scoreTime) : undefined;
}

/** Places were changed on this device that the account doesn't have yet. */
export function hasUnsavedPlaces(songId: string): boolean {
  const { syncMap, accountPlaces } = getAudioSync(songId) ?? {};
  if (!accountPlaces) return false;
  const mine = syncMap?.anchors ?? [];
  return mine.length !== accountPlaces.length || !mine.every((a) => has(accountPlaces, a));
}

const pushes = new Map<string, Promise<void>>();

/** Saves this device's map and places to the account. One at a time, in order. */
export function pushSyncMap(songId: string): Promise<void> {
  const next = (pushes.get(songId) ?? Promise.resolve()).catch(() => {}).then(() => push(songId));
  pushes.set(songId, next);
  return next;
}

async function push(songId: string): Promise<void> {
  const { tab, syncMap } = getAudioSync(songId) ?? {};
  // Discarded on purpose, or the song has a new tab.
  if (!syncMap) return saveSyncMapToAccount(songId, null, tab);

  // Another device or a run may have changed the account since, unseen here. Without
  // knowing, nothing is saved: the next push or the next open does it.
  const { known, map: theirs, lastRun } = await fetchAlignmentFromAccount(songId, tab);
  const now = getAudioSync(songId);
  const mine = now?.syncMap;
  if (!known || !mine || now.tab !== tab) return;

  const newer =
    theirs && isSolvedMap(theirs) && (!isSolvedMap(mine) || theirs.createdAt > mine.createdAt);
  // An account with nothing at all doesn't say that each place was removed.
  const anchors = theirs ? mergePlaces(now.accountPlaces, mine.anchors, theirs.anchors) : mine.anchors;
  const map: StoredSyncMap = { ...(newer ? theirs : mine), anchors, updatedAt: mine.updatedAt };
  const accountPlaces = theirs?.anchors ?? [];
  if (newer) applyRemoteSyncMap(songId, map, accountPlaces);
  else writeAudioSync(songId, { syncMap: map, accountPlaces });

  // Places lined up by hand are saved without a solved map too: a run on CI reads them
  // from there. A map solved since a run failed is the better answer.
  const keep = isSolvedMap(map) || !!anchors?.length;
  const failure = lastRun && !(isSolvedMap(map) && map.createdAt > lastRun.at) ? lastRun : null;
  await saveSyncMapToAccount(songId, keep ? map : null, tab, failure);
  const after = getAudioSync(songId);
  if (after?.syncMap && after.tab === tab) writeAudioSync(songId, { accountPlaces: anchors ?? [] });
}

/**
 * Installs a mapping fetched from the account onto this device. Unlike
 * `patchAudioSync` this does not push back to the account — the map came from
 * there, and echoing it would be a pointless round-trip on every open.
 * `accountPlaces` is for a map that also holds places the account doesn't have yet.
 */
export function applyRemoteSyncMap(
  songId: string,
  map: StoredSyncMap,
  accountPlaces: SyncAnchor[] = map.anchors ?? [],
): void {
  const askedAt = getAudioSync(songId)?.dtwQueuedAt ?? 0;
  writeAudioSync(songId, {
    syncMap: map,
    accountPlaces,
    offsetMs: 0,
    // One place lined up by hand is no map yet, so what was said about the song holds.
    ...(isPlayableMap(map) && {
      dtwStatus: "ready" as const,
      dtwMessage: undefined,
      dtwReason: undefined,
    }),
    ...(isSolvedMap(map) && map.createdAt > askedAt && { dtwQueuedAt: undefined }),
  });
}

function withStoredSyncMap(
  songId: string,
  fn: (stored: StoredSyncMap | undefined) => StoredSyncMap | undefined,
): void {
  const settings = getAudioSync(songId);
  const next = fn(settings?.syncMap);
  if (next) {
    patchAudioSync(songId, { syncMap: next, offsetMs: 0 });
  }
}

/** Append or replace an anchor at the same scoreTime (within 5 ms). */
export function upsertSyncAnchor(songId: string, anchor: SyncAnchor): void {
  withStoredSyncMap(songId, (stored) => {
    const base: StoredSyncMap = stored ?? {
      points: [],
      method: "anchor-only",
      status: "ok",
      createdAt: Date.now(),
    };
    const anchors = [...(base.anchors ?? [])];
    const idx = anchors.findIndex(
      (a) => Math.abs(a.scoreTime - anchor.scoreTime) < 0.005,
    );
    const entry: SyncAnchor = {
      ...anchor,
      createdAt: anchor.createdAt ?? Date.now(),
    };
    if (idx >= 0) anchors[idx] = entry;
    else anchors.push(entry);
    anchors.sort((a, b) => a.scoreTime - b.scoreTime);
    return { ...base, anchors };
  });
}

export function removeSyncAnchor(songId: string, scoreTime: number): void {
  withStoredSyncMap(songId, (stored) => {
    if (!stored?.anchors?.length) return stored;
    const anchors = stored.anchors.filter(
      (a) => Math.abs(a.scoreTime - scoreTime) >= 0.005,
    );
    return { ...stored, anchors: anchors.length ? anchors : undefined };
  });
}

export function setSyncAnchors(songId: string, anchors: SyncAnchor[]): void {
  withStoredSyncMap(songId, (stored) => {
    const base: StoredSyncMap = stored ?? {
      points: [],
      method: "anchor-only",
      status: "ok",
      createdAt: Date.now(),
    };
    const sorted = [...anchors].sort((a, b) => a.scoreTime - b.scoreTime);
    return {
      ...base,
      anchors: sorted.length ? sorted : undefined,
    };
  });
}

// --- Per-song settings cleanup ------------------------------------------------

/**
 * Forgets everything keyed by song id in the settings maps — the preferred
 * track and the audio sync (offset, DTW map, anchors). Called on delete so a
 * re-import of the same file starts from a clean slate instead of inheriting a
 * mapping made against the old recording.
 */
function forgetSongSettings(songId: string): void {
  if (typeof window === "undefined") return;

  const tracks = readPreferredTrackMap();
  if (songId in tracks) {
    delete tracks[songId];
    window.localStorage.setItem(PREFERRED_TRACK_KEY, JSON.stringify(tracks));
  }

  const sync = readAudioSyncMap();
  if (songId in sync) {
    delete sync[songId];
    window.localStorage.setItem(AUDIO_SYNC_KEY, JSON.stringify(sync));
    window.dispatchEvent(new Event(AUDIO_SYNC_EVENT));
  }
}

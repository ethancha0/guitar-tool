"use client";

import { useEffect, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { putBackingAudio } from "@/features/player/data/audioStore";
import { bytesToBase64 } from "./tabFile";
import type { AlignFailure, ImportedSong, StoredSyncMap } from "./songStore";
import type { YouTubeSearchResult } from "@/lib/youtube/types";

const BUCKET = "song-files";
export const SUPABASE_SONGS_EVENT = "learn-bass:supabase-songs-changed";

type Difficulty = ImportedSong["difficulty"];

interface SongRow {
  id: string;
  title: string;
  artist: string;
  duration_sec: number;
  bpm: number;
  difficulty: Difficulty;
  tab_path: string;
  audio_path: string;
  tab_file_name: string;
  audio_file_names: string[];
  youtube_source: YouTubeSearchResult | null;
  sync_map: StoredSyncMap | null;
  created_at: string;
}

type SongInsert = {
  id: string;
  user_id: string;
  title: string;
  artist: string;
  duration_sec: number;
  bpm: number;
  difficulty: Difficulty;
  tab_path: string;
  audio_path: string;
  tab_file_name: string;
  audio_file_names: string[];
  youtube_source?: YouTubeSearchResult | null;
};

function toSong(row: SongRow): ImportedSong {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    durationSec: row.duration_sec,
    bpm: row.bpm,
    difficulty: row.difficulty,
    hasAudio: true,
    hasTab: true,
    createdAt: new Date(row.created_at).getTime(),
    tabFileName: row.tab_file_name,
    audioFileNames: row.audio_file_names ?? [],
    youtubeSource: row.youtube_source ?? undefined,
    tabStoragePath: row.tab_path,
    audioStoragePath: row.audio_path,
    persisted: true,
  };
}

function safePathPart(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "file"
  );
}

function requireConfigured() {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured.");
  }
}

/**
 * Columns added after the first schema shipped. A project that has not run the
 * latest `supabase/schema.sql` is missing them, so every read and write drops
 * one and retries rather than failing the whole operation.
 */
export const OPTIONAL_COLUMNS = ["youtube_source", "sync_map"] as const;
type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];

const BASE_COLUMNS =
  "id,title,artist,duration_sec,bpm,difficulty,tab_path,audio_path,tab_file_name,audio_file_names,created_at";

export function columnList(omit: readonly OptionalColumn[]): string {
  const present = OPTIONAL_COLUMNS.filter((c) => !omit.includes(c));
  return present.length ? `${BASE_COLUMNS},${present.join(",")}` : BASE_COLUMNS;
}

/**
 * True when `error` is Postgres/PostgREST complaining that `column` does not
 * exist — 42703 on a read, PGRST204 (schema cache) on a write.
 */
export function isMissingColumn(error: unknown, column: string): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: string; message?: string };
  if (code !== "42703" && code !== "PGRST204") return false;
  // PGRST204 does not always name the column; treat it as missing either way.
  return code === "PGRST204" || (message?.includes(column) ?? false);
}

/** The first optional column `error` blames that is not already dropped. */
function missingOptionalColumn(
  error: unknown,
  omit: readonly OptionalColumn[],
): OptionalColumn | undefined {
  return OPTIONAL_COLUMNS.find(
    (c) => !omit.includes(c) && isMissingColumn(error, c),
  );
}

interface QueryResult<T> {
  data: T | null;
  error: { code?: string; message?: string } | null;
}

/**
 * Runs a select, dropping optional columns one at a time for as long as the
 * database says they do not exist.
 */
export async function selectTolerantly<T>(
  run: (columns: string) => PromiseLike<QueryResult<T>>,
): Promise<QueryResult<T>> {
  const omit: OptionalColumn[] = [];
  for (;;) {
    const result = await run(columnList(omit));
    if (!result.error) return result;
    const missing = missingOptionalColumn(result.error, omit);
    if (!missing) return result;
    omit.push(missing);
  }
}

function isMissingYoutubeSourceColumn(error: unknown): boolean {
  return isMissingColumn(error, "youtube_source");
}

async function insertSongRow(row: SongInsert): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from("songs").insert(row);
  if (!error) return;

  if (row.youtube_source !== undefined && isMissingYoutubeSourceColumn(error)) {
    const { youtube_source: _youtubeSource, ...legacyRow } = row;
    const retry = await supabase.from("songs").insert(legacyRow);
    if (!retry.error) return;
    throw retry.error;
  }

  throw error;
}

function selectSongRows() {
  const supabase = createClient();
  return selectTolerantly<SongRow[]>((columns) =>
    supabase
      .from("songs")
      .select(columns)
      .order("created_at", { ascending: false })
      .returns<SongRow[]>(),
  );
}

function selectSongRow(songId: string) {
  const supabase = createClient();
  return selectTolerantly<SongRow>((columns) =>
    supabase.from("songs").select(columns).eq("id", songId).single<SongRow>(),
  );
}

/** Best-effort: a stranded file is invisible to the user, so only log it. */
async function removeSongFiles(paths: string[]): Promise<void> {
  const { error } = await createClient().storage.from(BUCKET).remove(paths);
  if (error) {
    console.error("[supabaseSongStore] could not remove song files", error);
  }
}

export function dispatchSupabaseSongsChanged(): void {
  window.dispatchEvent(new Event(SUPABASE_SONGS_EVENT));
}

async function requireUserId(signedOutMessage: string): Promise<string> {
  const {
    data: { user },
    error,
  } = await createClient().auth.getUser();
  // A missing session arrives as an error too, so it has to be told apart from
  // one worth reporting in its own words.
  if (error && error.name !== "AuthSessionMissingError") throw error;
  if (!user) throw new Error(signedOutMessage);
  return user.id;
}

/**
 * Uploads a song's files and adds its row to the signed-in account. Resolves to
 * `null` only when this build has no accounts; signed out, it throws.
 *
 * All or nothing: a failure removes whatever was uploaded, so trying again
 * starts clean and no orphaned files are left behind.
 */
export async function uploadSongToAccount({
  song,
  tabFile,
  audioFile,
}: {
  song: ImportedSong;
  tabFile: File;
  audioFile: File;
}): Promise<ImportedSong | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const userId = await requireUserId("Sign in to import songs.");

  const tabPath = `${userId}/${song.id}/${safePathPart(tabFile.name)}`;
  const audioPath = `${userId}/${song.id}/${safePathPart(audioFile.name)}`;

  const [tabUpload, audioUpload] = await Promise.all([
    supabase.storage
      .from(BUCKET)
      .upload(tabPath, tabFile, { contentType: tabFile.type || undefined }),
    supabase.storage
      .from(BUCKET)
      .upload(audioPath, audioFile, {
        contentType: audioFile.type || "audio/mpeg",
      }),
  ]);

  const uploadError = tabUpload.error ?? audioUpload.error;
  if (uploadError) {
    await removeSongFiles([tabPath, audioPath]);
    throw uploadError;
  }

  try {
    await insertSongRow({
      id: song.id,
      user_id: userId,
      title: song.title,
      artist: song.artist,
      duration_sec: song.durationSec,
      bpm: song.bpm,
      difficulty: song.difficulty,
      tab_path: tabPath,
      audio_path: audioPath,
      tab_file_name: song.tabFileName,
      audio_file_names: song.audioFileNames,
      youtube_source: song.youtubeSource ?? null,
    });
  } catch (err) {
    // The insert can succeed and only its response be lost. Deleting the files
    // then would break a saved song, so ask before cleaning up, and leave them
    // alone unless the answer is a definite "no such row".
    const { data, error } = await selectSongRow(song.id);
    if (!data) {
      if (error?.code === "PGRST116") await removeSongFiles([tabPath, audioPath]);
      throw err;
    }
  }

  const persisted = {
    ...song,
    tabStoragePath: tabPath,
    audioStoragePath: audioPath,
    persisted: true,
  };
  dispatchSupabaseSongsChanged();
  return persisted;
}

/** Whether `replaceTabInAccount` put this tab there. It gives each a folder of its own. */
export function isReplacementTab(tabPath: string): boolean {
  return tabPath.split("/").length > 3;
}

/**
 * Puts another tab in an account song, and clears the map made for the old one.
 * The old tab stays in place until the row points at the new one, so a failure
 * leaves the song as it was.
 */
export async function replaceTabInAccount(
  songId: string,
  tabFile: File,
  bpm: number,
): Promise<ImportedSong> {
  requireConfigured();
  const supabase = createClient();
  const userId = await requireUserId("Sign in to change this song.");
  const { data: row, error: readError } = await selectSongRow(songId);
  if (!row) throw readError ?? new Error("That song was not found in your account.");

  const tabPath = `${userId}/${songId}/${Date.now().toString(36)}/${safePathPart(tabFile.name)}`;
  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(tabPath, tabFile, { contentType: tabFile.type || undefined });
  if (uploadError) throw uploadError;

  const changes = { tab_path: tabPath, tab_file_name: tabFile.name, bpm };
  const update = (values: object) => supabase.from("songs").update(values).eq("id", songId);
  let { error } = await update({ ...changes, sync_map: null });
  if (error && isMissingColumn(error, "sync_map")) ({ error } = await update(changes));
  if (error) {
    // As for an import, only the response may be lost.
    const { data } = await selectSongRow(songId);
    if (data?.tab_path !== tabPath) {
      if (data) await removeSongFiles([tabPath]);
      throw error;
    }
  }

  await removeSongFiles([row.tab_path]);
  dispatchSupabaseSongsChanged();
  return toSong({ ...row, ...changes });
}

/**
 * Stores a song's DTW mapping on its account row, so any device that opens the
 * song later gets the alignment with it. Best-effort by design: the map is
 * already saved locally by the time this runs, and a device-only song has no
 * row to update (the write simply matches nothing).
 *
 * `null` clears the stored mapping. That case matters: without it, resetting a
 * song's alignment here would leave the old map on the account, and the next
 * open would helpfully restore the very thing the user just discarded.
 *
 * `tab` is the tab the map is for. Nothing is saved once the song has another.
 * `lastRun` is the failed run on the row, which this would otherwise wipe.
 */
export async function saveSyncMapToAccount(
  songId: string,
  map: StoredSyncMap | null,
  tab?: string,
  lastRun?: AlignmentRunRecord | null,
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const write = supabase
    .from("songs")
    .update({ sync_map: lastRun ? { points: [], ...map, lastRun } : map })
    .eq("id", songId);
  const { error } = await (tab ? write.eq("tab_path", tab) : write);

  if (error && isMissingColumn(error, "sync_map")) {
    console.warn(
      "[supabaseSongStore] songs.sync_map is missing — run supabase/schema.sql " +
        "to keep alignment across devices.",
    );
    return;
  }
  if (error) throw error;
}

/**
 * How the last CI run for a song ended, when it failed. Written next to the map
 * by scripts/align-report.mjs; a success needs no record, the map is it.
 */
export interface AlignmentRunRecord {
  state: "failed";
  message: string;
  /** What `message` comes down to, when the run could tell. */
  reason?: AlignFailure;
  /** `ALIGNER_VERSION` of the aligner that refused it. Older runs didn't say. */
  alignerVersion?: number;
  /** Runner clock, epoch ms. */
  at: number;
  url?: string;
}

export interface AccountAlignment {
  /** The account has this song, with this tab. */
  known: boolean;
  map: StoredSyncMap | null;
  lastRun: AlignmentRunRecord | null;
}

/**
 * A song's alignment as the account has it: its map and its last failed run. Neither,
 * if the song has another tab there than `tab`. Throws when the account can't be read.
 */
export async function fetchAlignmentFromAccount(
  songId: string,
  tab?: string,
): Promise<AccountAlignment> {
  const none = { known: false, map: null, lastRun: null };
  if (!isSupabaseConfigured()) return none;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return none;

  const { data, error } = await selectSongRow(songId);
  if (error && error.code !== "PGRST116") throw error;
  if (!data || (tab && data.tab_path !== tab)) return none;
  if (!data.sync_map) return { ...none, known: true };
  const { lastRun, ...map } = data.sync_map as StoredSyncMap & {
    lastRun?: AlignmentRunRecord;
  };
  // A failure on a song with no map leaves `points: []` behind. That is no map, unless
  // it was lined up by hand.
  const something =
    Array.isArray(map.points) && (map.points.length >= 2 || !!map.anchors?.length);
  return {
    known: true,
    map: something ? map : null,
    lastRun: lastRun?.state === "failed" ? lastRun : null,
  };
}

/** The stored mapping for a song on the current account, if the row has one. */
export async function fetchSyncMapFromAccount(
  songId: string,
  tab?: string,
): Promise<StoredSyncMap | null> {
  return (await fetchAlignmentFromAccount(songId, tab)).map;
}

/**
 * Removes a song from the signed-in user's account: its stored tab/audio files
 * first, then the row. No-ops when Supabase is unconfigured, nobody is signed
 * in, or the song was never persisted — those songs only ever lived on device.
 */
export async function deleteSongFromAccount(songId: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data, error } = await selectSongRow(songId);
  // No row for this account (PGRST116) — nothing to delete remotely.
  if (error || !data) return;

  const paths = [data.tab_path, data.audio_path].filter(Boolean);
  // A song that refuses to delete is worse than a stranded file, so the row,
  // which is what the library reads, goes either way.
  if (paths.length) await removeSongFiles(paths);

  const { error: deleteError } = await supabase
    .from("songs")
    .delete()
    .eq("id", songId);
  if (deleteError) throw deleteError;

  dispatchSupabaseSongsChanged();
}

async function withDownloadTimeout<T>(
  promise: Promise<T>,
  kind: "tab" | "audio",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `Timed out downloading the ${kind} file for this account song.`,
              ),
            ),
          120_000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function downloadAccountSongBlob(
  row: SongRow,
  kind: "tab" | "audio",
): Promise<Blob> {
  const supabase = createClient();
  const storagePath = kind === "tab" ? row.tab_path : row.audio_path;
  const { data, error } = await withDownloadTimeout(
    supabase.storage.from(BUCKET).download(storagePath),
    kind,
  );
  if (error || !data) {
    throw new Error(
      error?.message ??
        `Could not download the ${kind} file for this account song.`,
    );
  }
  return data;
}

/** The tab an account song has now, or null if it can't be had. */
export async function downloadAccountTab(songId: string): Promise<Uint8Array | null> {
  try {
    const { data } = await selectSongRow(songId);
    return data && new Uint8Array(await (await downloadAccountSongBlob(data, "tab")).arrayBuffer());
  } catch (err) {
    console.warn("[supabaseSongStore] could not download the song's tab", err);
    return null;
  }
}

export async function hydrateSupabaseSong(songId: string): Promise<ImportedSong | null> {
  requireConfigured();
  const { data, error } = await selectSongRow(songId);
  if (error || !data) return null;

  const song = toSong(data);
  const [tabBlob, audioBlob] = await Promise.all([
    downloadAccountSongBlob(data, "tab"),
    downloadAccountSongBlob(data, "audio"),
  ]);
  const tabBytes = new Uint8Array(await tabBlob.arrayBuffer());
  await putBackingAudio(song.id, audioBlob);

  const hydrated = { ...song, tabData: bytesToBase64(tabBytes) };
  return hydrated;
}

async function fetchSupabaseSongs(): Promise<ImportedSong[]> {
  requireConfigured();
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await selectSongRows();
  if (error) throw error;
  return (data ?? []).map(toSong);
}

export function useSupabaseSongs(): ImportedSong[] {
  const [songs, setSongs] = useState<ImportedSong[]>([]);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    const supabase = createClient();
    let cancelled = false;

    async function refresh() {
      try {
        const next = await fetchSupabaseSongs();
        if (!cancelled) setSongs(next);
      } catch (err) {
        console.error("[supabaseSongStore] could not load account songs", err);
        if (!cancelled) setSongs([]);
      }
    }

    void refresh();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void refresh();
    });
    window.addEventListener(SUPABASE_SONGS_EVENT, refresh);

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      window.removeEventListener(SUPABASE_SONGS_EVENT, refresh);
    };
  }, []);

  return songs;
}

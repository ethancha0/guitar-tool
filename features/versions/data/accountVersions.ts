/**
 * The account's copy of a song's versions: one JSON file in the song's folder
 * in Storage, next to its tab and recording. Its name holds the time it was
 * made, so another device can tell whether it needs it without downloading it.
 *
 * Storage rather than a column on `songs`, so it works without anyone running
 * `supabase/schema.sql` again.
 */

import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { isSongVersions } from "./protocol";
import type { SongVersions } from "./bars";

const BUCKET = "song-files";
const NAME = /^versions-(\d+)\.json$/;

interface Folder {
  bucket: ReturnType<ReturnType<typeof createClient>["storage"]["from"]>;
  path: string;
  /** The versions files in it, newest first. There is one, unless a save was cut short. */
  files: { name: string; madeAt: number }[];
}

/** The song's folder on the signed-in account, or null without one. */
async function openFolder(songId: string): Promise<Folder | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const bucket = supabase.storage.from(BUCKET);
  const path = `${data.user.id}/${songId}`;
  const listed = await bucket.list(path);
  if (listed.error) throw listed.error;
  const files = listed.data
    .flatMap(({ name }) => {
      const madeAt = NAME.exec(name)?.[1];
      return madeAt ? [{ name, madeAt: Number(madeAt) }] : [];
    })
    .sort((a, b) => b.madeAt - a.madeAt);
  return { bucket, path, files };
}

const removeFiles = async ({ bucket, path }: Folder, files: Folder["files"]) => {
  if (!files.length) return;
  const { error } = await bucket.remove(files.map(({ name }) => `${path}/${name}`));
  if (error) throw error;
};

/**
 * Brings the two copies together: returns the account's when it is newer than
 * the device's, and sends the device's when the account has none or an older one.
 */
export async function syncAccountVersions(
  songId: string,
  mine: SongVersions | null,
): Promise<SongVersions | null> {
  const folder = await openFolder(songId);
  if (!folder) return null;
  const newest = folder.files[0];
  if (newest && newest.madeAt > (mine?.madeAt ?? 0)) {
    const { data, error } = await folder.bucket.download(`${folder.path}/${newest.name}`);
    if (error) throw error;
    const versions: unknown = JSON.parse(await data.text());
    return isSongVersions(versions) ? versions : null;
  }
  if (mine && newest?.madeAt !== mine.madeAt) {
    const file = new Blob([JSON.stringify(mine)], { type: "application/json" });
    const { error } = await folder.bucket.upload(`${folder.path}/versions-${mine.madeAt}.json`, file, {
      contentType: "application/json",
      upsert: true,
    });
    if (error) throw error;
    await removeFiles(folder, folder.files);
  }
  return null;
}

export async function removeAccountVersions(songId: string): Promise<void> {
  const folder = await openFolder(songId);
  if (folder) await removeFiles(folder, folder.files);
}

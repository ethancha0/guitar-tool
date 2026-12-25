/**
 * Takes as files for the phone's share sheet, which is how they get to a Mac.
 * Sharing needs a fresh press, so the files are made ready before it.
 */

import { takeFileName } from "@/features/player/data/playAlong/folderFiles";
import { writeClipWithSound } from "@/features/player/data/playAlong/folderVideo";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { videoExtension } from "@/features/player/data/playAlong/videoTake";
import { encodeWav } from "@/features/player/data/playAlong/wav";
import { loadRecording } from "./useRecordingList";

export function canShareFiles(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false;
  return navigator.canShare({ files: [new File(["x"], "take.mp4", { type: "video/mp4" })] });
}

/**
 * Collects a file written in pieces, a few of them over earlier ones. Pieces are
 * handed to the browser at once, so a long video isn't held in memory twice.
 */
export function memoryFile() {
  const pieces: Blob[] = [];
  const patches: Array<{ position: number; data: Uint8Array }> = [];
  let end = 0;
  const out = new WritableStream<{ data: Uint8Array; position: number }>({
    write({ data, position }) {
      if (position > end) pieces.push(new Blob([new Uint8Array(position - end)]));
      end = Math.max(end, position);
      const over = data.slice(0, end - position);
      if (over.length) patches.push({ position, data: over });
      if (data.length > over.length) {
        pieces.push(new Blob([data.slice(over.length)]));
        end = position + data.length;
      }
    },
  });
  return {
    out,
    blob: (type: string): Blob =>
      patches.reduce(
        (file, { position, data }) =>
          new Blob([file.slice(0, position), data as BlobPart, file.slice(position + data.length)], { type }),
        new Blob(pieces, { type }),
      ),
  };
}

/** Named as in the Mac folder. The song goes first: on a phone there is no folder to say it. */
export async function fileToShare(meta: RecordingMeta, songTitle: string): Promise<File> {
  const rec = await loadRecording(meta);
  if (!rec) throw new Error("This take is no longer here.");
  const name = `${songTitle.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Song"} ${takeFileName(rec)}`;
  if (!rec.video) return new File([encodeWav([rec.samples], rec.sampleRate)], `${name}.wav`, { type: "audio/wav" });
  const type = rec.video.mimeType.split(";")[0];
  const ext = videoExtension(rec.video.mimeType);
  try {
    const file = memoryFile();
    await writeClipWithSound(rec.video, rec, file.out);
    return new File([file.blob(type)], `${name}.${ext}`, { type });
  } catch (err) {
    console.warn("[share] sending the video without sound", err);
    return new File([rec.video.blob], `${name}.${ext}`, { type });
  }
}

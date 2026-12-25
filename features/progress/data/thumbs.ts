"use client";

/**
 * A small picture of each video, kept so the page doesn't open every video each
 * time. Also how long a file is that this app didn't make.
 */

import { useEffect, useState } from "react";
import { loadThumb, saveThumb, type Thumb } from "@/features/player/data/playAlong/folderDb";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { loadMedia } from "./useRecordingList";

const WIDTH = 480;
const GIVE_UP_MS = 15_000;

/** One video at a time: each needs a decoder, and a phone has few. */
let queue: Promise<unknown> = Promise.resolve();
const known = new Map<string, Promise<Thumb | null>>();

/** The same take in the browser and in the folder, and any other file by its size. */
const keyOf = (m: RecordingMeta) => (m.loose ? `${m.key}\u0000${m.bytes}` : `${m.songId}\u0000${m.track}\u0000${m.recordedAt}`);

export function thumbOf(meta: RecordingMeta): Promise<Thumb | null> {
  const key = keyOf(meta);
  const old = known.get(key);
  if (old) return old;
  const got = (async () => {
    const saved = await loadThumb(key).catch(() => undefined);
    if (saved) return saved;
    const made = queue.then(async () => {
      const media = await loadMedia(meta);
      return media ? readMedia(media, meta.video) : null;
    });
    queue = made.catch(() => undefined);
    const thumb = await made;
    if (thumb) void saveThumb(key, thumb).catch(() => undefined);
    return thumb;
  })().catch((err) => {
    console.warn("[recordings] no picture for a take", err);
    return null;
  });
  known.set(key, got);
  // Tried again next time, such as after the folder comes back.
  void got.then((t) => t || known.delete(key));
  return got;
}

async function readMedia(media: Blob, isVideo: boolean): Promise<Thumb> {
  const el = document.createElement(isVideo ? "video" : "audio");
  const url = URL.createObjectURL(media);
  el.muted = true;
  el.preload = "auto";
  const event = (name: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The file took too long to open.")), GIVE_UP_MS);
      el.addEventListener(name, () => (clearTimeout(timer), resolve()), { once: true });
      el.addEventListener("error", () => (clearTimeout(timer), reject(new Error("The file can’t be played."))), { once: true });
    });
  try {
    const opened = event("loadeddata");
    el.src = url;
    await opened;
    const sec = Number.isFinite(el.duration) ? el.duration : 0;
    if (!(el instanceof HTMLVideoElement) || !el.videoWidth) return { picture: null, sec, lines: 0 };
    // A moment in: cameras often open on a dark frame.
    const there = event("seeked");
    el.currentTime = sec ? Math.min(1, sec / 2) : 1;
    await there;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, WIDTH / el.videoWidth);
    canvas.width = Math.round(el.videoWidth * scale);
    canvas.height = Math.round(el.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(el, 0, 0, canvas.width, canvas.height);
    const picture = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.8));
    return { picture, sec, lines: Math.min(el.videoWidth, el.videoHeight) };
  } finally {
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(url);
  }
}

/** Null until it is known. */
export function useThumb(meta: RecordingMeta | null, wanted = true): Thumb | null {
  const [thumb, setThumb] = useState<Thumb | null>(null);
  const key = meta && keyOf(meta);
  useEffect(() => {
    setThumb(null);
    if (!meta || !wanted || (!meta.video && !meta.loose)) return;
    let gone = false;
    void thumbOf(meta).then((t) => !gone && setThumb(t));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wanted]);
  return thumb;
}

/** Lengths of files this app didn't make, by take key, as they become known. */
export function useLooseLengths(takes: readonly RecordingMeta[]): ReadonlyMap<string, number> {
  const [lengths, setLengths] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    let gone = false;
    for (const t of takes) {
      if (!t.loose) continue;
      void thumbOf(t).then((thumb) => {
        if (gone || !thumb) return;
        setLengths((m) => (m.get(t.key) === thumb.sec ? m : new Map(m).set(t.key, thumb.sec)));
      });
    }
    return () => {
      gone = true;
    };
  }, [takes]);
  return lengths;
}

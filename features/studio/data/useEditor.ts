"use client";

/** One recording open in the editor: its sound, its edit with undo, and keeping the edit. */

import { useCallback, useEffect, useRef, useState } from "react";
import { loadSavedEdit, saveSavedEdit } from "@/features/player/data/playAlong/folderDb";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import type { Song } from "@/features/library/types/song";
import { isWhole, newEdit, readEdit, type Edit } from "./edit";
import { loadGuide, type Guide } from "./guide";
import { makeClean, openSource, peaksOf, readFilePeaks, type Source } from "./source";

const SAVE_AFTER_MS = 500;
const MAX_UNDO = 100;

/** The same take in the browser and in the folder; another file by its place and size. */
const keyOf = (m: RecordingMeta) => (m.loose ? `${m.key}\u0000${m.bytes}` : `${m.songId}\u0000${m.track}\u0000${m.recordedAt}`);

export interface Peaks {
  bass: Float32Array;
  song: Float32Array | null;
}

interface History {
  past: Edit[];
  now: Edit;
  future: Edit[];
  /** What the last change was to: more of the same is one step back, not many. */
  tag: string | null;
}

export function useEditor(meta: RecordingMeta, song: Song | undefined) {
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [peaks, setPeaks] = useState<Peaks | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const key = keyOf(meta);
  const songNow = useRef(song);
  songNow.current = song;

  // Moving to the folder while it is open changes where it is, not what it is.
  useEffect(() => {
    const ac = new AbortController();
    setSource(null);
    setHistory(null);
    setPeaks(null);
    setGuide(null);
    setError(null);
    (async () => {
      const [src, saved] = await Promise.all([openSource(meta), loadSavedEdit(key).catch(() => null)]);
      if (ac.signal.aborted) return;
      if (!src) return setError("This recording is no longer here.");
      if (src.length < 1) return setError("This recording is too short to edit.");
      setSource(src);
      setHistory({ past: [], now: readEdit(saved, src.length) ?? newEdit(src.range), future: [], tag: null });
      if (src.kind === "file") {
        await readFilePeaks(src, (bass) => !ac.signal.aborted && setPeaks({ bass, song: null }), ac.signal).catch((err) =>
          console.warn("[editor] could not draw the sound", err),
        );
        return;
      }
      setPeaks({
        bass: peaksOf([src.raw.getChannelData(0)], src.sampleRate),
        song: src.song && peaksOf([src.song.getChannelData(0)], src.sampleRate),
      });
      makeClean(src)
        .then((clean) => !ac.signal.aborted && setSource((s) => (s?.kind === "take" ? { ...s, clean } : s)))
        .catch((err) => console.warn("[editor] no clean bass for this take", err));
    })().catch((err) => {
      console.warn("[editor] could not open a recording", err);
      if (!ac.signal.aborted) setError("This recording couldn’t be opened.");
    });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Bar lines, once the song is known.
  const take = source?.kind === "take" ? source.take : null;
  const tab = song?.tabData;
  const length = source?.length ?? 0;
  useEffect(() => {
    if (!take || !tab) return;
    let gone = false;
    loadGuide(songNow.current, take, meta.track, length)
      .then((g) => !gone && setGuide(g))
      .catch((err) => console.warn("[editor] no bar lines for this take", err));
    return () => {
      gone = true;
    };
  }, [take, tab, meta.track, length]);

  /** `tag` for a change made in many small steps, such as dragging. */
  const change = useCallback((next: (e: Edit) => Edit, tag: string | null = null) => {
    setHistory((h) => {
      if (!h) return h;
      const now = next(h.now);
      if (now === h.now) return h;
      if (tag && tag === h.tag) return { ...h, now, future: [] };
      return { past: [...h.past, h.now].slice(-MAX_UNDO), now, future: [], tag };
    });
  }, []);
  /** The next change is a step of its own. */
  const settle = useCallback(() => setHistory((h) => (h?.tag ? { ...h, tag: null } : h)), []);
  const undo = useCallback(
    () =>
      setHistory((h) =>
        h?.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future], tag: null } : h,
      ),
    [],
  );
  const redo = useCallback(
    () =>
      setHistory((h) => (h?.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1), tag: null } : h)),
    [],
  );

  // Kept as it changes; closing the page keeps the last one too.
  const edit = history?.now ?? null;
  const changed = history !== null && (history.past.length > 0 || history.future.length > 0);
  const unsaved = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!edit || !changed || !source) return;
    const original = isWhole(edit, source.range) && JSON.stringify(edit) === JSON.stringify({ ...newEdit(source.range), parts: edit.parts });
    const save = () => {
      unsaved.current = null;
      saveSavedEdit(key, original ? null : edit).catch((err) => {
        console.warn("[editor] could not keep the edit", err);
        setError("Your changes couldn’t be kept in this browser. You can still save files.");
      });
    };
    unsaved.current = save;
    const t = setTimeout(save, SAVE_AFTER_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, changed, key]);
  useEffect(() => {
    const flush = () => unsaved.current?.();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  return {
    source,
    edit,
    peaks,
    guide,
    error,
    change,
    settle,
    undo: history?.past.length ? undo : null,
    redo: history?.future.length ? redo : null,
  };
}

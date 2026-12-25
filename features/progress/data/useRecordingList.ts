"use client";

import { useEffect, useMemo, useState } from "react";
import { folderLibrary, useFolder } from "@/features/player/data/playAlong/folder";
import {
  isPlayable,
  listRecordings,
  RECORDINGS_EVENT,
  type RecordingMeta,
} from "@/features/player/data/playAlong/recordingIndex";
import { fromRow, readRecording, recordingKeys } from "@/features/player/data/playAlong/recordingStore";
import type { Recording } from "@/features/player/data/playAlong/recordings";
import { mergeTakes } from "./recordingSearch";

interface ListState {
  recordings: RecordingMeta[];
  loading: boolean;
  failed: boolean;
}

/**
 * Every recording in this browser and in the player's folder, newest first,
 * without its sound. `watch` looks in the folder again after a visit to Finder.
 */
export function useRecordingList({ watch = false } = {}): ListState {
  const folder = useFolder(watch);
  const [state, setState] = useState<ListState>({ recordings: [], loading: true, failed: false });
  useEffect(() => {
    let turn = 0;
    const load = () => {
      const mine = ++turn;
      listRecordings(recordingKeys, readRecording)
        .then((recordings) => mine === turn && setState({ recordings, loading: false, failed: false }))
        .catch((err) => {
          console.warn("[recordings] could not list saved takes", err);
          if (mine === turn) setState((s) => ({ ...s, loading: false, failed: true }));
        });
    };
    load();
    window.addEventListener(RECORDINGS_EVENT, load);
    return () => {
      turn = -1;
      window.removeEventListener(RECORDINGS_EVENT, load);
    };
  }, []);
  const recordings = useMemo(() => mergeTakes(state.recordings, folder.takes), [state.recordings, folder.takes]);
  return { recordings, loading: state.loading || folder.status === "checking", failed: state.failed };
}

/** Ids only need to be unique on the page; negative ones are recordings. */
let lastId = 0;

/** One whole recording, sound and video, or null when it is gone. */
export async function loadRecording(meta: RecordingMeta): Promise<Recording | null> {
  if (meta.folder) {
    const rec = await folderLibrary()?.load(meta.key);
    return rec ? { ...rec, id: --lastId } : null;
  }
  const row = await readRecording(meta.key);
  return row && isPlayable(row) ? { ...fromRow(row), id: --lastId } : null;
}

/** Its video or sound as a file, without reading it into memory where it is one already. */
export async function loadMedia(meta: RecordingMeta): Promise<Blob | null> {
  if (meta.folder) return (await folderLibrary()?.mediaFile(meta.key)) ?? null;
  return (await loadRecording(meta))?.video?.blob ?? null;
}

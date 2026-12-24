"use client";

import { useEffect, useState } from "react";
import {
  isPlayable,
  listRecordings,
  RECORDINGS_EVENT,
  type RecordingMeta,
} from "@/features/player/data/playAlong/recordingIndex";
import { fromRow, readRecording, recordingKeys } from "@/features/player/data/playAlong/recordingStore";
import type { Recording } from "@/features/player/data/playAlong/recordings";

/** Every recording on this device, newest first, without its sound. */
export function useRecordingList(): { recordings: RecordingMeta[]; loading: boolean; failed: boolean } {
  const [state, setState] = useState<{ recordings: RecordingMeta[]; loading: boolean; failed: boolean }>({
    recordings: [],
    loading: true,
    failed: false,
  });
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
  return state;
}

/** Ids only need to be unique on the page; negative ones are recordings. */
let lastId = 0;

/** One whole recording, sound and video, or null when it is gone. */
export async function loadRecording(key: string): Promise<Recording | null> {
  const row = await readRecording(key);
  return row && isPlayable(row) ? { ...fromRow(row), id: --lastId } : null;
}

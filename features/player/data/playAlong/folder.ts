"use client";

/**
 * The one folder library of this page, wired to the browser. The rules are in
 * `folderLibrary.ts`; this is only what they need from Chrome.
 */

import { useEffect, useSyncExternalStore } from "react";
import { loadFolderHandle, saveFolderHandle } from "./folderDb";
import { FolderLibrary, type FolderHandle, type FolderState } from "./folderLibrary";
import { videoIsWhole, writeClipWithSound } from "./folderVideo";
import { listRecordings, RECORDINGS_EVENT } from "./recordingIndex";
import { fromRow, indexedDbBackend, readRecording, recordingKeys } from "./recordingStore";

type Picker = (o: { id: string; mode: "readwrite"; startIn: string }) => Promise<FolderHandle>;
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

let shared: FolderLibrary | null = null;

/** Null on the server. */
export function folderLibrary(): FolderLibrary | null {
  if (typeof window === "undefined") return null;
  if (shared) return shared;
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    /* blocked */
  }
  const library = new FolderLibrary({
    // Phones and Safari have the handles but no way to choose a folder.
    supported: () => typeof picker() === "function" && typeof indexedDB !== "undefined",
    loadHandle: loadFolderHandle,
    saveHandle: saveFolderHandle,
    browser: {
      list: () => listRecordings(recordingKeys, readRecording),
      get: readRecording,
      remove: indexedDbBackend.remove,
      toRecording: fromRow,
    },
    storage,
    lock: async (fn) => (navigator.locks ? await navigator.locks.request("learn-bass-folder", fn) : await fn()),
    writeClip: writeClipWithSound,
    clipIsWhole: videoIsWhole,
  });
  shared = library;
  // A take was saved, renamed or pinned: it may belong in the folder now.
  window.addEventListener(RECORDINGS_EVENT, () => void library.sync());
  return library;
}

/** From a press. Starts in Movies, where videos are looked for. */
export function chooseFolder(): Promise<boolean> {
  const library = folderLibrary();
  const pick = picker();
  if (!library || !pick) return Promise.resolve(false);
  return library.choose(() => pick.call(window, { id: "fretly", mode: "readwrite", startIn: "videos" }));
}

const SERVER: FolderState = {
  status: "checking",
  name: "",
  save: "all",
  takes: [],
  waiting: 0,
  moving: false,
  error: null,
};
const never = () => () => undefined;

/** The folder as it is now. `watch` looks again when you come back from Finder. */
export function useFolder(watch = false): FolderState {
  const library = folderLibrary();
  const state = useSyncExternalStore(library?.subscribe ?? never, library?.getState ?? (() => SERVER), () => SERVER);
  useEffect(() => {
    const lib = folderLibrary();
    if (!lib) return;
    void lib.start();
    if (!watch) return;
    const look = () => {
      if (document.visibilityState === "visible") void lib.refresh();
    };
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [watch]);
  return state;
}

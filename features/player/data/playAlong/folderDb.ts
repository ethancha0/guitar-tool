/**
 * Remembers which folder the player chose, and small pictures of videos. Its own
 * database, so neither touches the one that holds recordings.
 */

const DB_NAME = "learn-bass-folder";

async function run<T>(store: "kv" | "thumbs", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("kv");
      req.result.createObjectStore("thumbs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result as T);
      tx.onerror = () => reject(tx.error ?? request.error);
      tx.onabort = () => reject(tx.error ?? new Error("The save was cancelled."));
    });
  } finally {
    db.close();
  }
}

/** A folder can be stored as it is: the browser keeps what it points to. */
export const loadFolderHandle = async (): Promise<FileSystemDirectoryHandle | null> =>
  (await run<FileSystemDirectoryHandle | undefined>("kv", "readonly", (s) => s.get("folder"))) ?? null;
export const saveFolderHandle = async (handle: FileSystemDirectoryHandle | null): Promise<void> => {
  await run<unknown>("kv", "readwrite", (s) => (handle ? s.put(handle, "folder") : s.delete("folder")));
};

/** A frame of a video, and what else opening it told. */
export interface Thumb {
  picture: Blob | null;
  sec: number;
  /** The picture's shorter side: 1080 for 1080p, whichever way it was held. */
  lines: number;
}
export const loadThumb = (key: string) => run<Thumb | undefined>("thumbs", "readonly", (s) => s.get(key));
export const saveThumb = async (key: string, thumb: Thumb): Promise<void> => {
  await run<unknown>("thumbs", "readwrite", (s) => s.put(thumb, key));
};
export const removeThumb = async (key: string): Promise<void> => {
  await run<unknown>("thumbs", "readwrite", (s) => s.delete(key));
};

/** The editor's settings for a take or file, whatever shape it gives them. */
export const loadSavedEdit = (key: string) => run<unknown>("kv", "readonly", (s) => s.get(`edit\u0000${key}`));
export const saveSavedEdit = async (key: string, edit: unknown): Promise<void> => {
  await run<unknown>("kv", "readwrite", (s) => (edit ? s.put(edit, `edit\u0000${key}`) : s.delete(`edit\u0000${key}`)));
};

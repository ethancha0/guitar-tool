/**
 * Sessions on this device. A session is saved as it is played, in pieces of a few
 * seconds, so a crash loses only the last one and the memory in use stays the same
 * however long it runs. See docs/sessions.md.
 *
 * Its own database, for the reason in `recordingStore.ts`. The pieces are Blobs: the
 * browser keeps them on disk, and putting them back together reads none of them.
 * Nothing here leaves the device, and only a press of Delete removes any of it.
 */

import type { Session } from "./session";

/** Sound (stream 0) or a film's next few seconds. */
export interface Piece {
  id: string;
  stream: number;
  n: number;
  blob: Blob;
  /** The sound's, see `PEAKS_PER_SEC`. */
  peaks?: Float32Array;
}

/** What the recorder needs, so tests can use memory instead. */
export interface SessionSink {
  /** The session as it is now, with a piece that belongs to it: both are saved, or neither. */
  save(session: Session, piece?: Piece): Promise<void>;
}

export const SESSIONS_EVENT = "learn-bass:sessions-changed";
const DB_NAME = "learn-bass-sessions";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("sessions", { keyPath: "id" });
      req.result.createObjectStore("pieces", { keyPath: ["id", "stream", "n"] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The sessions database is open in an older tab."));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (sessions: IDBObjectStore, pieces: IDBObjectStore, done: (v: T) => void) => void): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["sessions", "pieces"], mode);
      let out: T;
      // Resolved on commit, so a write that fails late (a full disk) is an error.
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("The save was cancelled."));
      fn(tx.objectStore("sessions"), tx.objectStore("pieces"), (v) => (out = v));
    });
  } finally {
    db.close();
  }
}

export const tellSessions = () => window.dispatchEvent(new Event(SESSIONS_EVENT));

export const sessionSink: SessionSink = {
  save: (session, piece) =>
    run<void>("readwrite", (s, p) => {
      // Clips saved from it in another tab while it still runs stay.
      const got = s.get(session.id);
      got.onsuccess = () => s.put({ ...session, clips: (got.result as Session | undefined)?.clips ?? session.clips });
      if (piece) p.put(piece);
    }),
};

/** Newest first. */
export const listSessions = async (): Promise<Session[]> => {
  const all = await run<Session[]>("readonly", (s, _, done) => {
    const req = s.getAll();
    req.onsuccess = () => done(req.result);
  });
  return all.sort((a, b) => b.startedAt - a.startedAt);
};

export interface SessionMedia {
  session: Session;
  /** 24-bit samples, one after another. Read from disk as they are asked for. */
  sound: Blob;
  peaks: Float32Array;
  /** By `SessionVideo.stream`. */
  films: Map<number, Blob>;
}

/** Null when it is gone. Reads the peaks, but none of the sound or picture. */
export async function openSession(id: string): Promise<SessionMedia | null> {
  const got = await run<{ session: Session | undefined; pieces: Piece[] }>("readonly", (s, p, done) => {
    const out: { session: Session | undefined; pieces: Piece[] } = { session: undefined, pieces: [] };
    const one = s.get(id);
    one.onsuccess = () => (out.session = one.result);
    const all = p.getAll(ofSession(id));
    all.onsuccess = () => (out.pieces = all.result);
    done(out);
  });
  const { session, pieces } = got;
  if (!session) return null;
  const sound = pieces.filter((p) => p.stream === 0);
  const peaks = new Float32Array(sound.reduce((n, p) => n + (p.peaks?.length ?? 0), 0));
  let at = 0;
  for (const p of sound) {
    if (!p.peaks) continue;
    peaks.set(p.peaks, at);
    at += p.peaks.length;
  }
  return {
    session,
    sound: new Blob(sound.map((p) => p.blob)),
    peaks,
    films: new Map(
      session.videos.map((v) => [v.stream, new Blob(pieces.filter((p) => p.stream === v.stream).map((p) => p.blob), { type: v.mimeType })]),
    ),
  };
}

const ofSession = (id: string) => IDBKeyRange.bound([id], [id, []]);

/** The player pressed Delete. Clips saved from it are recordings of their own and stay. */
export async function deleteSession(id: string): Promise<void> {
  await run<void>("readwrite", (s, p) => {
    s.delete(id);
    p.delete(ofSession(id));
  });
  tellSessions();
}

export async function addSavedClip(id: string, clip: Session["clips"][number]): Promise<void> {
  await run<void>("readwrite", (s) => {
    const got = s.get(id);
    got.onsuccess = () => {
      const now = got.result as Session | undefined;
      if (now) s.put({ ...now, clips: [...now.clips, clip].sort((a, b) => a.from - b.from) });
    };
  });
  tellSessions();
}

const lockOf = (id: string) => `fretly-session-${id}`;

/** Held while it records, so another tab doesn't offer to delete it. */
export function holdSession(id: string): () => void {
  let letGo = () => undefined as void;
  const held = new Promise<void>((r) => (letGo = r));
  void navigator.locks?.request(lockOf(id), () => held).catch(() => undefined);
  return letGo;
}

/** Ids of sessions being recorded now, in any tab. */
export async function runningSessions(): Promise<Set<string>> {
  const now = await navigator.locks?.query().catch(() => null);
  const prefix = lockOf("");
  return new Set((now?.held ?? []).flatMap((l) => (l.name?.startsWith(prefix) ? [l.name.slice(prefix.length)] : [])));
}

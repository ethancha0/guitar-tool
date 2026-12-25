"use client";

/**
 * Where sections and cuts live: this device always, and `song_sections` and `song_cuts` in
 * the account when signed in. A failed account read or write only warns, since the tables
 * may not exist yet (supabase/schema.sql), and the cuts still work on this device.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { parseCut, parseSection } from "./cutTypes";
import { docForSong, EMPTY_DOC, parseDoc, sortSections, type CutsDoc } from "./cutsDoc";
import { cutText, mergeDocs, sameDoc, sectionText } from "./cutsMerge";

const KEY = "learn-bass.song-cuts";

/** `updatedAt` of a document the page filled in from the tab's marks, untouched by the user. */
const FILLED_IN = 1;

/** A document, and the last copy the account and this browser agreed on. */
interface Kept {
  doc: CutsDoc;
  base: { userId: string; doc: CutsDoc } | null;
}

const stampAfter = (doc: CutsDoc) => Math.max(Date.now(), doc.updatedAt + 1);

function readAll(): Record<string, unknown> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** False when the browser wouldn't keep it. */
function writeAll(all: Record<string, unknown>): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

function readKept(songId: string): Kept | null {
  const raw = readAll()[songId] as { base?: { userId?: unknown; doc?: unknown } } | undefined;
  const doc = parseDoc(raw);
  if (!doc) return null;
  const agreed = parseDoc(raw?.base?.doc);
  const userId = raw?.base?.userId;
  return { doc, base: agreed && typeof userId === "string" ? { userId, doc: agreed } : null };
}

const writeKept = (songId: string, { doc, base }: Kept) =>
  writeAll({ ...readAll(), [songId]: { ...doc, base } });

// --- the account -----------------------------------------------------------

async function signedIn() {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const { data, error } = await supabase.auth.getUser();
  // Offline looks like signed out, except for this.
  if (error && error.name !== "AuthSessionMissingError") throw error;
  return data.user ? { supabase, userId: data.user.id } : null;
}

const warn = (what: string, err: unknown) =>
  console.warn(`[cuts] ${what} (has the song cuts part of supabase/schema.sql been run?)`, err);

type Account = NonNullable<Awaited<ReturnType<typeof signedIn>>>;

async function readAccount({ supabase }: Account, songId: string): Promise<CutsDoc> {
  const [sections, cuts] = await Promise.all([
    supabase.from("song_sections").select("*").eq("song_id", songId),
    supabase.from("song_cuts").select("*").eq("song_id", songId).order("position"),
  ]);
  if (sections.error) throw sections.error;
  if (cuts.error) throw cuts.error;
  const rows = [...(sections.data ?? []), ...(cuts.data ?? [])];
  return {
    sections: sortSections(
      (sections.data ?? []).flatMap(
        (r) =>
          parseSection({
            id: r.id,
            songId: r.song_id,
            name: r.name,
            startBar: r.start_bar,
            endBar: r.end_bar,
            source: r.source,
            draft: r.draft,
          }) ?? [],
      ),
    ),
    cuts: (cuts.data ?? []).flatMap(
      (r) => parseCut({ id: r.id, songId: r.song_id, name: r.name, entries: r.entries, ending: r.ending }) ?? [],
    ),
    updatedAt: Math.max(0, ...rows.map((r) => Date.parse(r.updated_at) || 0)),
  };
}

/** Writes what differs, and deletes by id only what `to` no longer has. */
async function writeAccount({ supabase, userId }: Account, songId: string, from: CutsDoc, to: CutsDoc) {
  const own = { user_id: userId, song_id: songId, updated_at: new Date().toISOString() };
  const had = new Map([
    ...from.sections.map((s) => [s.id, sectionText(s)] as const),
    ...from.cuts.map((c, i) => [c.id, i + cutText(c)] as const),
  ]);
  const sections = to.sections
    .filter((s) => had.get(s.id) !== sectionText(s))
    .map((s) => ({
      ...own,
      id: s.id,
      name: s.name,
      start_bar: s.startBar,
      end_bar: s.endBar,
      source: s.source,
      draft: s.draft ?? false,
    }));
  const cuts = to.cuts
    .map((c, position) => ({ ...own, id: c.id, name: c.name, position, entries: c.entries, ending: c.ending }))
    .filter((r, i) => had.get(r.id) !== i + cutText(to.cuts[i]));
  const gone = (a: readonly { id: string }[], b: readonly { id: string }[]) =>
    a.flatMap(({ id }) => (b.some((x) => x.id === id) ? [] : [id]));
  for (const [table, rows, ids] of [
    ["song_sections", sections, gone(from.sections, to.sections)],
    ["song_cuts", cuts, gone(from.cuts, to.cuts)],
  ] as const) {
    if (rows.length) {
      const { error } = await supabase.from(table).upsert([...rows], { onConflict: "user_id,id" });
      if (error) throw error;
    }
    if (ids.length) {
      const { error } = await supabase.from(table).delete().eq("song_id", songId).in("id", [...ids]);
      if (error) throw error;
    }
  }
}

let queue: Promise<unknown> = Promise.resolve();
/** Another tab that hangs doesn't hold this one up for longer. */
const LOCK_WAIT_MS = 8000;
/** One at a time, in this tab and, where the browser can, across tabs. `job` never rejects. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const locked = async () => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) return job();
    try {
      return (await locks.request(KEY, { signal: AbortSignal.timeout?.(LOCK_WAIT_MS) }, job)) as T;
    } catch {
      return job();
    }
  };
  const run = queue.then(locked, locked);
  queue = run.catch(() => {});
  return run;
}

interface SyncResult {
  /** Where the copy now is. */
  saved: "device" | "account" | "failed";
  /** Signed in, or it couldn't be told. */
  account: boolean;
  doc: CutsDoc | null;
}

/**
 * Brings this browser's copy and the account's together, and leaves both holding the result.
 * `live` is the copy on screen, for when the browser's storage is full. Never rejects.
 */
export function syncSongCuts(
  songId: string,
  live: () => CutsDoc | null = () => null,
): Promise<SyncResult> {
  return inTurn(async () => {
    const local = () => live() ?? readKept(songId)?.doc ?? null;
    try {
      const acct = await signedIn();
      if (!acct) return { saved: "device", account: false, doc: local() };
      const theirs = await readAccount(acct, songId);
      const kept = readKept(songId);
      const before = local();
      const untouched = !before || before.updatedAt <= FILLED_IN;
      const empty = !theirs.sections.length && !theirs.cuts.length;
      if (untouched && empty) return { saved: before ? "device" : "account", account: true, doc: before };
      const mine = untouched ? EMPTY_DOC : before;
      const base = kept?.base?.userId === acct.userId && !untouched ? kept.base.doc : EMPTY_DOC;
      const merged = mergeDocs(base, mine, theirs);
      await writeAccount(acct, songId, theirs, merged);
      // Edits made while that was under way go on top.
      const now = local();
      if (before && !now) return { saved: "account", account: true, doc: null };
      const doc = now && now !== before && !sameDoc(now, before ?? EMPTY_DOC) ? mergeDocs(before ?? EMPTY_DOC, now, merged) : merged;
      writeKept(songId, { doc, base: { userId: acct.userId, doc: merged } });
      return { saved: "account", account: true, doc };
    } catch (err) {
      warn("could not reach the account’s cuts", err);
      return { saved: "failed", account: true, doc: local() };
    }
  });
}

/**
 * Called when a song gets another tab: `change` moves what counts in the old one's bars. The
 * account is asked first, for sections made elsewhere, and told afterwards.
 */
export async function moveCutBars(songId: string, change: (doc: CutsDoc) => CutsDoc): Promise<void> {
  await syncSongCuts(songId);
  const kept = readKept(songId);
  if (!kept) return;
  if (kept.doc.updatedAt <= FILLED_IN) {
    // The new tab's own marks fill it in again.
    const { [songId]: _old, ...rest } = readAll();
    writeAll(rest);
    return;
  }
  const doc = change(kept.doc);
  if (doc === kept.doc) return;
  writeKept(songId, { ...kept, doc: { ...doc, updatedAt: stampAfter(kept.doc) } });
  await syncSongCuts(songId);
}

/** Called when a song is deleted. */
export async function deleteSongCuts(songId: string): Promise<void> {
  const { [songId]: gone, ...rest } = readAll();
  if (gone !== undefined) writeAll(rest);
  const acct = await signedIn();
  if (!acct) return;
  for (const table of ["song_cuts", "song_sections"] as const) {
    const { error } = await acct.supabase.from(table).delete().eq("song_id", songId);
    if (error) throw error;
  }
}

/** Called when a song on this device moves into the account, which gives it a new id. */
export function moveSongCuts(from: string, to: string): void {
  const kept = readKept(from);
  if (!kept) return;
  const { [from]: _gone, ...rest } = readAll();
  writeAll({ ...rest, [to]: { ...docForSong(kept.doc, to), base: null } });
}

// --- the hook --------------------------------------------------------------

/** Dragging a section's edge is many edits, so saving to the account waits for a pause. */
const SAVE_AFTER_MS = 1200;
const UNDO_MAX = 50;

export type CutsSaveState = "device" | "saving" | "account" | "failed" | "full";

export interface SongCutsHandle {
  doc: CutsDoc;
  /** Where the latest change is kept. */
  saved: CutsSaveState;
  /** `merge` joins this edit to the one before it with the same key, for undo. */
  update: (change: (doc: CutsDoc) => CutsDoc, opts?: { merge?: string }) => void;
  /** Sections the user didn't ask for. They give way to anything the account turns out to have. */
  fillIn: (change: (doc: CutsDoc) => CutsDoc) => void;
  undo: () => void;
  canUndo: boolean;
  /** Nothing has ever been kept for this song, so the tab's markers can fill it in. */
  fresh: boolean;
}

export interface SongCuts {
  doc: CutsDoc;
  /** The account has answered, or there is none. */
  settled: boolean;
}

const NOT_READ: SongCuts = { doc: EMPTY_DOC, settled: false };

/** A song's cuts to choose from and play: this browser's at once, then with the account's added. */
export function useCutsDoc(songId: string): SongCuts {
  const [read, setRead] = useState<{ songId: string; cuts: SongCuts } | null>(null);
  useEffect(() => {
    let cancelled = false;
    let settled = false;
    const show = (doc: CutsDoc | null | undefined) =>
      !cancelled && setRead({ songId, cuts: { doc: doc ?? EMPTY_DOC, settled } });
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) show(readKept(songId)?.doc);
    };
    show(readKept(songId)?.doc);
    void syncSongCuts(songId).then(({ doc }) => {
      settled = true;
      show(doc);
    });
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", onStorage);
    };
  }, [songId]);
  return read?.songId === songId ? read.cuts : NOT_READ;
}

/** A song's sections and cuts, or null while they load. */
export function useSongCuts(songId: string): SongCutsHandle | null {
  const [state, setState] = useState<{ songId: string; doc: CutsDoc; fresh: boolean } | null>(null);
  const [saved, setSaved] = useState<CutsSaveState>("device");
  const [undoCount, setUndoCount] = useState(0);
  const now = useRef<{ songId: string; doc: CutsDoc } | null>(null);
  const past = useRef<Array<{ doc: CutsDoc; merge?: string }>>([]);
  /** Signed in, or it couldn't be told. */
  const hasAccount = useRef(false);
  const waiting = useRef<number | null>(null);
  /** What the browser's storage held when this tab last wrote or read it. */
  const seen = useRef<CutsDoc | null>(null);

  /** Shows a copy that came from elsewhere. Undo can't cross it: it would undo that as well. */
  const show = useCallback((song: string, doc: CutsDoc, fresh = false) => {
    seen.current = readKept(song)?.doc ?? null;
    const cur = now.current;
    const same = cur?.songId === song && sameDoc(cur.doc, doc);
    if (same && !fresh) return;
    now.current = { songId: song, doc };
    past.current = [];
    setUndoCount(0);
    setState({ songId: song, doc, fresh });
  }, []);

  const send = useCallback(async () => {
    if (waiting.current !== null) window.clearTimeout(waiting.current);
    waiting.current = null;
    const song = now.current?.songId;
    if (song === undefined || !hasAccount.current) return;
    const result = await syncSongCuts(song, () => (now.current?.songId === song ? now.current.doc : null));
    if (now.current?.songId !== song) return;
    if (result.doc) show(song, result.doc);
    // A newer edit has its own save on the way.
    if (waiting.current === null) setSaved(result.saved);
  }, [show]);
  const flush = useCallback(() => {
    if (waiting.current !== null) void send();
  }, [send]);

  useEffect(() => {
    let cancelled = false;
    void syncSongCuts(songId).then(({ saved: where, account, doc }) => {
      if (cancelled) return;
      hasAccount.current = account;
      show(songId, doc ?? EMPTY_DOC, !doc);
      setSaved(where);
    });
    return () => {
      cancelled = true;
      flush();
      now.current = null;
    };
  }, [songId, flush, show]);

  useEffect(() => {
    // Another tab changed the cuts.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY || !now.current) return;
      const kept = readKept(now.current.songId);
      if (kept) show(now.current.songId, kept.doc);
    };
    // Closing the tab mid-wait: what doesn't get out now goes with the next visit.
    window.addEventListener("pagehide", flush);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("storage", onStorage);
    };
  }, [flush, show]);

  const put = useCallback(
    (doc: CutsDoc, updatedAt: number) => {
      const cur = now.current;
      if (!cur) return;
      const kept = readKept(cur.songId);
      // Another tab may have saved something this one hasn't been told of yet.
      const elsewhere = kept && !sameDoc(kept.doc, seen.current ?? EMPTY_DOC) ? kept.doc : null;
      const next = { ...(elsewhere ? mergeDocs(cur.doc, doc, elsewhere) : doc), updatedAt };
      now.current = { songId: cur.songId, doc: next };
      const fits = writeKept(cur.songId, { doc: next, base: kept?.base ?? null });
      if (fits) seen.current = next;
      setState({ songId: cur.songId, doc: next, fresh: false });
      const sends = hasAccount.current && updatedAt > FILLED_IN;
      setSaved(sends ? "saving" : fits ? "device" : "full");
      if (!sends) return;
      if (waiting.current !== null) window.clearTimeout(waiting.current);
      waiting.current = window.setTimeout(() => void send(), SAVE_AFTER_MS);
    },
    [send],
  );
  const fillIn = useCallback(
    (change: (doc: CutsDoc) => CutsDoc) => {
      if (now.current && !readKept(now.current.songId)) put(change(now.current.doc), FILLED_IN);
    },
    [put],
  );

  const update = useCallback(
    (change: (doc: CutsDoc) => CutsDoc, { merge }: { merge?: string } = {}) => {
      const cur = now.current;
      if (!cur) return;
      const next = change(cur.doc);
      if (next === cur.doc) return;
      const last = past.current[past.current.length - 1];
      if (!merge || last?.merge !== merge) {
        past.current = [...past.current.slice(1 - UNDO_MAX), { doc: cur.doc, merge }];
        setUndoCount(past.current.length);
      }
      put(next, stampAfter(cur.doc));
    },
    [put],
  );

  const undo = useCallback(() => {
    const last = past.current.pop();
    if (!last || !now.current) return;
    setUndoCount(past.current.length);
    put(last.doc, stampAfter(now.current.doc));
  }, [put]);

  const open = state?.songId === songId ? state : null;
  return useMemo(
    () => open && { doc: open.doc, fresh: open.fresh, saved, update, fillIn, undo, canUndo: undoCount > 0 },
    [open, saved, update, fillIn, undo, undoCount],
  );
}

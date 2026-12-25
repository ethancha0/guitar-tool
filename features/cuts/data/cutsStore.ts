"use client";

/**
 * Where sections and cuts live: this device always, and `song_sections` and `song_cuts` in
 * the account when signed in. A failed account read or write only warns, since the tables
 * may not exist yet (supabase/schema.sql), and the cuts still work on this device.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { parseCut, parseSection } from "./cutTypes";
import { docForSong, EMPTY_DOC, parseDoc, type CutsDoc } from "./cutsDoc";

const KEY = "learn-bass.song-cuts";

/** A document, and the version of it the account has. */
interface Kept {
  doc: CutsDoc;
  syncedAt: number;
}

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
  const raw = readAll()[songId] as { syncedAt?: unknown } | undefined;
  const doc = parseDoc(raw);
  return doc && { doc, syncedAt: typeof raw?.syncedAt === "number" ? raw.syncedAt : 0 };
}

const writeKept = (songId: string, { doc, syncedAt }: Kept) =>
  writeAll({ ...readAll(), [songId]: { ...doc, syncedAt } });

/**
 * Which copy to open with. Changes the account hasn't seen are weighed by age; without any,
 * the account is right, even when it says everything was deleted.
 */
export function pickCopy(local: Kept | null, remote: CutsDoc | null): "local" | "remote" {
  if (!remote) return "local";
  if (!local) return "remote";
  const unsent = local.doc.updatedAt > local.syncedAt;
  return unsent && local.doc.updatedAt >= remote.updatedAt ? "local" : "remote";
}

// --- the account -----------------------------------------------------------

async function signedIn() {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ? { supabase, userId: data.user.id } : null;
}

const warn = (what: string, err: unknown) =>
  console.warn(`[cuts] ${what} (has the song cuts part of supabase/schema.sql been run?)`, err);

/** Null when there is no account to read, or it couldn't be read. */
async function loadRemote(songId: string): Promise<{ doc: CutsDoc | null; failed: boolean }> {
  try {
    const acct = await signedIn();
    if (!acct) return { doc: null, failed: false };
    const [sections, cuts] = await Promise.all([
      acct.supabase.from("song_sections").select("*").eq("song_id", songId),
      acct.supabase.from("song_cuts").select("*").eq("song_id", songId).order("position"),
    ]);
    if (sections.error) throw sections.error;
    if (cuts.error) throw cuts.error;
    const rows = [...(sections.data ?? []), ...(cuts.data ?? [])];
    return {
      failed: false,
      doc: parseDoc({
        sections: (sections.data ?? []).map((r) =>
          parseSection({
            id: r.id,
            songId: r.song_id,
            name: r.name,
            startBar: r.start_bar,
            endBar: r.end_bar,
            source: r.source,
            draft: r.draft,
          }),
        ),
        cuts: (cuts.data ?? []).map((r) =>
          parseCut({ id: r.id, songId: r.song_id, name: r.name, entries: r.entries, ending: r.ending }),
        ),
        updatedAt: Math.max(0, ...rows.map((r) => Date.parse(r.updated_at) || 0)),
      }),
    };
  } catch (err) {
    warn("could not read the cuts", err);
    return { doc: null, failed: true };
  }
}

/** Every row gets the document's time, so the newest row says how new the whole thing is. */
async function saveRemote(songId: string, doc: CutsDoc): Promise<boolean> {
  try {
    const acct = await signedIn();
    if (!acct) return false;
    const { supabase, userId } = acct;
    const updated_at = new Date(doc.updatedAt).toISOString();
    const own = { user_id: userId, song_id: songId, updated_at };
    const onConflict = "user_id,id";
    if (doc.sections.length) {
      const { error } = await supabase.from("song_sections").upsert(
        doc.sections.map((s) => ({
          ...own,
          id: s.id,
          name: s.name,
          start_bar: s.startBar,
          end_bar: s.endBar,
          source: s.source,
          draft: s.draft ?? false,
        })),
        { onConflict },
      );
      if (error) throw error;
    }
    if (doc.cuts.length) {
      const { error } = await supabase.from("song_cuts").upsert(
        doc.cuts.map((c, position) => ({
          ...own,
          id: c.id,
          name: c.name,
          position,
          entries: c.entries,
          ending: c.ending,
        })),
        { onConflict },
      );
      if (error) throw error;
    }
    // What this save didn't write was deleted.
    for (const table of ["song_sections", "song_cuts"] as const) {
      const { error } = await supabase
        .from(table)
        .delete()
        .eq("song_id", songId)
        .neq("updated_at", updated_at);
      if (error) throw error;
    }
    return true;
  } catch (err) {
    warn("could not save the cuts", err);
    return false;
  }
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
  writeAll({ ...rest, [to]: { ...docForSong(kept.doc, to), syncedAt: 0 } });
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
  update: (change: (doc: CutsDoc) => CutsDoc, opts?: { merge?: string; noUndo?: boolean }) => void;
  undo: () => void;
  canUndo: boolean;
  /** Nothing has ever been kept for this song, so the tab's markers can fill it in. */
  fresh: boolean;
}

/** A song's sections and cuts, or null while they load. */
export function useSongCuts(songId: string): SongCutsHandle | null {
  const [state, setState] = useState<{ songId: string; doc: CutsDoc; fresh: boolean } | null>(null);
  const [saved, setSaved] = useState<CutsSaveState>("device");
  const [undoCount, setUndoCount] = useState(0);
  const now = useRef<{ songId: string; doc: CutsDoc } | null>(null);
  const past = useRef<Array<{ doc: CutsDoc; merge?: string }>>([]);
  const canSave = useRef(false);
  const waiting = useRef<number | null>(null);

  const send = useCallback(async () => {
    if (waiting.current !== null) window.clearTimeout(waiting.current);
    waiting.current = null;
    const cur = now.current;
    if (!cur || !canSave.current) return;
    const ok = await saveRemote(cur.songId, cur.doc);
    if (ok) {
      const kept = readKept(cur.songId);
      if (kept) writeKept(cur.songId, { ...kept, syncedAt: cur.doc.updatedAt });
    }
    // A newer edit has its own save on the way.
    if (now.current?.doc === cur.doc) setSaved(ok ? "account" : "failed");
  }, []);
  const flush = useCallback(() => {
    if (waiting.current !== null) void send();
  }, [send]);

  useEffect(() => {
    let cancelled = false;
    past.current = [];
    void loadRemote(songId).then(({ doc: remote, failed }) => {
      if (cancelled) return;
      const local = readKept(songId);
      canSave.current = remote !== null;
      const useRemote = pickCopy(local, remote) === "remote";
      const doc = (useRemote ? remote : local?.doc) ?? EMPTY_DOC;
      if (useRemote) writeKept(songId, { doc, syncedAt: doc.updatedAt });
      now.current = { songId, doc };
      setUndoCount(0);
      setState({ songId, doc, fresh: doc.updatedAt === 0 && !doc.sections.length });
      setSaved(remote ? "account" : failed ? "failed" : "device");
      if (!useRemote && remote && local) void send();
    });
    return () => {
      cancelled = true;
      flush();
      now.current = null;
    };
  }, [songId, flush, send]);

  // Closing the tab mid-wait still sends the last change, if the browser lets it.
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [flush]);

  const put = useCallback(
    (doc: CutsDoc) => {
      const cur = now.current;
      if (!cur) return;
      const next = { ...doc, updatedAt: Math.max(Date.now(), cur.doc.updatedAt + 1) };
      now.current = { songId: cur.songId, doc: next };
      const syncedAt = readKept(cur.songId)?.syncedAt ?? 0;
      const fits = writeKept(cur.songId, { doc: next, syncedAt });
      setState({ songId: cur.songId, doc: next, fresh: false });
      setSaved(canSave.current ? "saving" : fits ? "device" : "full");
      if (!canSave.current) return;
      if (waiting.current !== null) window.clearTimeout(waiting.current);
      waiting.current = window.setTimeout(() => void send(), SAVE_AFTER_MS);
    },
    [send],
  );

  const update = useCallback(
    (change: (doc: CutsDoc) => CutsDoc, opts: { merge?: string; noUndo?: boolean } = {}) => {
      const cur = now.current;
      if (!cur) return;
      const next = change(cur.doc);
      if (next === cur.doc) return;
      const last = past.current[past.current.length - 1];
      const { merge } = opts;
      if (!opts.noUndo && (!merge || last?.merge !== merge)) {
        past.current = [...past.current.slice(1 - UNDO_MAX), { doc: cur.doc, merge }];
        setUndoCount(past.current.length);
      }
      put(next);
    },
    [put],
  );

  const undo = useCallback(() => {
    const last = past.current.pop();
    if (!last) return;
    setUndoCount(past.current.length);
    put(last.doc);
  }, [put]);

  const open = state?.songId === songId ? state : null;
  return useMemo(
    () => open && { doc: open.doc, fresh: open.fresh, saved, update, undo, canUndo: undoCount > 0 },
    [open, saved, update, undo, undoCount],
  );
}

"use client";

/**
 * Where song plans live: this device always, and `coach_song_plans` in the
 * account when signed in. The newer copy wins, whole. A failed account read or
 * write only warns: the table may not exist yet (supabase/schema.sql).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LEVELS, type Level } from "@/features/versions/data/bars";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { dayOf, emptyPlan, parsePlan, partsFromTab, songBars, songView, type SongBars, type SongPlan, type SongView } from "./songPlan";
import type { TabSong } from "./useCoachSession";

const KEY = "learn-bass.coach-song-plans";

function readAll(): Record<string, unknown> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, unknown>) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage blocked or full: the account copy may still work */
  }
}

async function signedIn() {
  if (!isSupabaseConfigured()) return null;
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ? { supabase, userId: data.user.id } : null;
}

const warn = (what: string, err: unknown) => console.warn(`[coach] ${what} (has the coach part of supabase/schema.sql been run?)`, err);

/** `ok` is false when the account couldn't be read, so nothing there gets overwritten blind. */
async function loadRemote(songId: string): Promise<{ ok: boolean; plan: SongPlan | null }> {
  try {
    const acct = await signedIn();
    if (!acct) return { ok: false, plan: null };
    const { data, error } = await acct.supabase.from("coach_song_plans").select("plan").eq("song_id", songId).maybeSingle();
    if (error) throw error;
    return { ok: true, plan: parsePlan(data?.plan) };
  } catch (err) {
    warn("could not read the song plan", err);
    return { ok: false, plan: null };
  }
}

async function saveRemote(songId: string, plan: SongPlan): Promise<void> {
  try {
    const acct = await signedIn();
    if (!acct) return;
    const { error } = await acct.supabase
      .from("coach_song_plans")
      .upsert({ user_id: acct.userId, song_id: songId, plan, updated_at: new Date(plan.updatedAt).toISOString() }, { onConflict: "user_id,song_id" });
    if (error) throw error;
  } catch (err) {
    warn("could not save the song plan", err);
  }
}

/** A version of a song is learned on its own, so it has a plan of its own. */
const planId = (songId: string, version: Level | null | undefined) => (version ? `${songId}:${version}` : songId);

/** Called when a song is deleted. */
export async function deleteSongPlan(songId: string): Promise<void> {
  const ids = [null, ...LEVELS].map((version) => planId(songId, version));
  const all = readAll();
  if (ids.some((id) => id in all)) writeAll(Object.fromEntries(Object.entries(all).filter(([id]) => !ids.includes(id))));
  const acct = await signedIn();
  if (!acct) return;
  const { error } = await acct.supabase.from("coach_song_plans").delete().in("song_id", ids);
  if (error) throw error;
}

/** Saving to the account waits for a pause, so a lesson isn't a write per take. */
const SAVE_AFTER_MS = 1500;

export interface SongPlanHandle {
  song: SongBars;
  view: SongView;
  /** Always the latest, even inside an old closure. */
  now: () => SongView;
  update: (change: (plan: SongPlan) => SongPlan) => void;
}

/** The plan of the open song, or null while there's no song or it's still loading. */
export function useSongPlan(open: TabSong | null): SongPlanHandle | null {
  const song = useMemo(() => (open ? songBars(open.tab) : null), [open]);
  const id = open && planId(open.id, open.tab.version);
  const [loaded, setLoaded] = useState<{ id: string; plan: SongPlan } | null>(null);
  const ref = useRef<{ id: string; plan: SongPlan } | null>(null);
  const canSave = useRef(false);
  const timer = useRef<{ id: number; run: () => void } | null>(null);

  const put = useCallback((songId: string, plan: SongPlan) => {
    ref.current = { id: songId, plan };
    setLoaded(ref.current);
  }, []);
  const flush = useCallback(() => {
    const t = timer.current;
    timer.current = null;
    if (!t) return;
    window.clearTimeout(t.id);
    t.run();
  }, []);

  useEffect(() => {
    ref.current = null;
    setLoaded(null);
    if (!open || !id) return;
    let cancelled = false;
    const withParts = (p: SongPlan): SongPlan => (p.parts ? p : { ...p, parts: partsFromTab(open.tab) });
    const local = parsePlan(readAll()[id]);
    void loadRemote(id).then(({ ok, plan: remote }) => {
      if (cancelled) return;
      canSave.current = ok;
      const best = remote && remote.updatedAt > (local?.updatedAt ?? 0) ? remote : local;
      if (best && best === remote) writeAll({ ...readAll(), [id]: best });
      put(id, withParts(best ?? emptyPlan()));
    });
    return () => {
      cancelled = true;
      flush();
    };
  }, [id, open, put, flush]);

  // Closing the tab mid-wait still sends the last change, if the browser lets it.
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [flush]);

  const update = useCallback(
    (change: (plan: SongPlan) => SongPlan) => {
      const cur = ref.current;
      if (!cur) return;
      const plan = { ...change(cur.plan), updatedAt: Date.now() };
      writeAll({ ...readAll(), [cur.id]: plan });
      put(cur.id, plan);
      if (timer.current) window.clearTimeout(timer.current.id);
      timer.current = null;
      if (!canSave.current) return;
      const run = () => void saveRemote(cur.id, plan);
      timer.current = { run, id: window.setTimeout(flush, SAVE_AFTER_MS) };
    },
    [put, flush],
  );

  const plan = loaded && loaded.id === id ? loaded.plan : null;
  const view = useMemo(() => (song && plan ? songView(song, plan) : null), [song, plan]);
  const songRef = useRef(song);
  songRef.current = song;
  const now = useCallback(() => songView(songRef.current!, ref.current!.plan), []);
  return useMemo(() => (song && view ? { song, view, now, update } : null), [song, view, now, update]);
}

export const todayHere = () => dayOf(new Date());

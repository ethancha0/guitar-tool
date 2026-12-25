"use client";

/** Saving the parts of an edit as files: into the player's folder, or as downloads. */

import { useCallback, useEffect, useRef, useState } from "react";
import { folderLibrary } from "@/features/player/data/playAlong/folder";
import { safeFileName } from "@/features/player/data/playAlong/folderFiles";
import { memoryFile } from "@/features/progress/data/shareTakes";
import { useWakeLock } from "@/lib/useWakeLock";
import { partName, type Edit, type EditPart } from "./edit";
import { jobsFor, type FileOut, type SaveAs } from "./save";
import type { Source } from "./source";

export type Saving =
  | { state: "idle" }
  | { state: "busy"; file: number; files: number; done: number }
  | { state: "done"; files: number; where: string | null }
  | { state: "failed"; message: string; files: number };

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function useSaving(o: { source: Source | null; song: { id: string; title: string }; baseName: string; folderReady: boolean }) {
  const [saving, setSaving] = useState<Saving>({ state: "idle" });
  const ac = useRef<AbortController | null>(null);
  useEffect(() => () => ac.current?.abort(), []);
  const busy = saving.state === "busy";
  useWakeLock(busy);
  useEffect(() => {
    if (!busy) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);

  const save = async (edit: Edit, parts: readonly EditPart[], as: SaveAs) => {
    const { source, song, baseName, folderReady } = o;
    if (!source || ac.current) return;
    const mine = new AbortController();
    ac.current = mine;
    const jobs = parts.flatMap((part) => jobsFor(source, edit, part, as).map((job) => ({ part, job })));
    let saved = 0;
    let shown = -1;
    let where: string | null = null;
    const library = folderLibrary();
    // The folder is not read again, and takes not moved, in the middle of a file.
    library?.hold(true);
    try {
      setSaving({ state: "busy", file: 1, files: jobs.length, done: 0 });
      for (const { part, job } of jobs) {
        const name = partName(edit, part);
        const base = `${safeFileName(`${baseName} ${name || "edit"}`, "Edit").slice(0, 70).trim()}${job.suffix}`;
        const options = {
          signal: mine.signal,
          onProgress: (p: number) => {
            const pct = Math.min(99, Math.floor(p * 100));
            if (pct === shown) return;
            shown = pct;
            setSaving({ state: "busy", file: saved + 1, files: jobs.length, done: pct / 100 });
          },
        };
        if (folderReady && library) {
          const at = await library.addFile(song, base, job.ext, (out) => job.write(out as unknown as FileOut, options));
          where = [library.getState().name, ...at.dir.split("/")].filter(Boolean).join(" › ");
        } else {
          const file = memoryFile();
          await job.write(file.out as unknown as FileOut, options);
          download(file.blob(job.type), `${base}.${job.ext}`);
          // Browsers drop downloads that come all at once.
          await new Promise((r) => setTimeout(r, 400));
        }
        saved += 1;
      }
      setSaving({ state: "done", files: saved, where });
    } catch (err) {
      if (mine.signal.aborted) setSaving({ state: "idle" });
      else {
        console.warn("[editor] could not save", err);
        const full = (err as { name?: string } | null)?.name === "QuotaExceededError";
        setSaving({ state: "failed", files: saved, message: full ? "The disk is full." : "This couldn’t be saved." });
      }
    } finally {
      ac.current = null;
      library?.hold(false);
    }
  };
  const cancel = useCallback(() => ac.current?.abort(), []);
  const clear = useCallback(() => setSaving((s) => (s.state === "busy" ? s : { state: "idle" })), []);
  return { saving, save, cancel, clear };
}

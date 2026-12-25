"use client";

/** Finds the recording in the address, then opens the editor on it. */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/Button";
import { useAllSongs } from "@/features/library/data/songStore";
import { folderLibrary, useFolder } from "@/features/player/data/playAlong/folder";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { findTake } from "@/features/progress/data/recordingSearch";
import { useRecordingList } from "@/features/progress/data/useRecordingList";
import { StudioEditor } from "./StudioEditor";

export function EditorPage() {
  const key = useSearchParams().get("take");
  const folder = useFolder();
  const { recordings, loading } = useRecordingList();
  const songs = useAllSongs();
  useEffect(() => folderLibrary()?.knowTitles(songs), [songs]);

  const found = findTake(recordings, key);
  // Saving into the folder changes the list; the one being edited stays open.
  const last = useRef<RecordingMeta | null>(null);
  if (found) last.current = found;
  const meta = found ?? last.current;

  // The rest of the list can come a moment after "loading" is over.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 1500);
    return () => clearTimeout(t);
  }, []);

  if (!meta) {
    const closed = folder.status === "ask";
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        {loading || !waited ? (
          <p className="text-ink-muted">Loading…</p>
        ) : (
          <div>
            <p className="text-[17px] font-semibold">{closed ? "Your folder is closed" : "This recording isn’t here"}</p>
            <p className="mt-1 text-[15px] text-ink-muted">
              {closed ? "Open it to edit this recording." : "It may have been moved, renamed or deleted."}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              {closed && <Button onClick={() => void folderLibrary()?.open()}>Open folder</Button>}
              <Link href="/progress/recordings" className={buttonVariants({ variant: "secondary" })}>
                All recordings
              </Link>
            </div>
          </div>
        )}
      </div>
    );
  }
  const song = songs.find((s) => s.id === meta.songId);
  const songTitle = song?.title ?? folderLibrary()?.titleOf(meta.songId) ?? "A song no longer here";
  return <StudioEditor meta={meta} song={song} songTitle={songTitle} folder={folder} />;
}

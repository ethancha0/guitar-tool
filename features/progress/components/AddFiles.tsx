"use client";

/** Copies videos and sound from anywhere on the Mac into a song's folder, to watch and edit here. */

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";
import { Select } from "@/components/ui/Select";
import { folderLibrary } from "@/features/player/data/playAlong/folder";
import { mediaKind } from "@/features/player/data/playAlong/folderFiles";
import { formatBytes } from "@/features/player/data/playAlong/recordingIndex";

/** What the browser can play, and so edit. */
export const ACCEPT = "video/mp4,video/quicktime,video/webm,audio/*,.mp4,.m4v,.mov,.webm,.wav,.m4a,.mp3,.aac,.flac";

interface Copying {
  file: number;
  done: number;
}

export function AddFiles({
  files,
  songs,
  startSong,
  onClose,
}: {
  files: readonly File[];
  songs: ReadonlyArray<{ value: string; label: string }>;
  startSong: string;
  onClose: () => void;
}) {
  const good = files.filter((f) => mediaKind(f.name));
  const [song, setSong] = useState(songs.some((s) => s.value === startSong) ? startSong : (songs[0]?.value ?? ""));
  const [copying, setCopying] = useState<Copying | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** How many are in already, should one fail and be tried again. */
  const added = useRef(0);
  const ac = useRef<AbortController | null>(null);
  useEffect(() => () => ac.current?.abort(), []);
  const total = good.reduce((s, f) => s + f.size, 0);

  const add = async () => {
    const library = folderLibrary();
    const to = songs.find((s) => s.value === song);
    if (!library || !to || ac.current) return;
    const mine = new AbortController();
    ac.current = mine;
    setError(null);
    library.hold(true);
    try {
      while (added.current < good.length) {
        const file = good[added.current];
        const dot = file.name.lastIndexOf(".");
        let sent = 0;
        let shown = -1;
        await library.addFile({ id: to.value, title: to.label }, file.name.slice(0, dot), file.name.slice(dot + 1).toLowerCase(), (out) =>
          file
            .stream()
            .pipeThrough(
              new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
                transform(chunk, c) {
                  sent += chunk.length;
                  const pct = Math.floor((sent / file.size) * 100);
                  if (pct !== shown) setCopying({ file: added.current + 1, done: (shown = pct) / 100 });
                  c.enqueue(chunk);
                },
              }),
            )
            .pipeTo(out, { signal: mine.signal }),
        );
        added.current += 1;
      }
      onClose();
    } catch (err) {
      if (mine.signal.aborted) return;
      console.warn("[recordings] could not add a file", err);
      const full = (err as { name?: string } | null)?.name === "QuotaExceededError";
      setError(full ? "The disk is full." : `${good[added.current]?.name ?? "A file"} couldn’t be copied.`);
      setCopying(null);
    } finally {
      ac.current = null;
      library.hold(false);
    }
  };

  return (
    <Dialog open onOpenChange={(on) => !on && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-w-md">
        <DialogTitle className="pr-12 text-xl font-bold tracking-[-0.01em]">
          {good.length ? `Add ${good.length === 1 ? "1 file" : `${good.length} files`}` : "These files can’t be added"}
        </DialogTitle>
        {!good.length ? (
          <p className="text-[15px] leading-[22px] text-ink-muted">Pick MP4, MOV or WebM videos, or WAV, M4A, MP3, AAC or FLAC sound.</p>
        ) : (
          <>
            <ul className="max-h-48 overflow-y-auto text-[15px]">
              {good.map((f, i) => (
                <li key={i} className="flex min-h-10 items-center justify-between gap-4 border-b border-rule last:border-b-0">
                  <span className="min-w-0 truncate">{f.name}</span>
                  <span className="shrink-0 text-sm text-ink-muted">{formatBytes(f.size)}</span>
                </li>
              ))}
            </ul>
            {good.length < files.length && (
              <p className="text-sm text-ink-muted">Files that aren’t video or sound are left out.</p>
            )}
            <div className="flex items-center justify-between gap-4 text-[15px]">
              <span>Song</span>
              <Select aria-label="Song" value={song} options={songs} onChange={setSong} disabled={!!copying} className="max-w-[70%]" />
            </div>
            <p className="text-sm leading-5 text-ink-muted">
              {formatBytes(total)} is copied into your folder. The files you picked stay where they are.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="text-[15px] leading-[21px] text-accent">
            {error}
          </p>
        )}
        {copying && (
          <div role="status">
            <p className="text-[15px] font-semibold">
              {good.length > 1 ? `Copying ${copying.file} of ${good.length}…` : "Copying…"} {Math.round(copying.done * 100)}%
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-track">
              <div className="h-full rounded-full bg-ink" style={{ width: `${((copying.file - 1 + copying.done) / good.length) * 100}%` }} />
            </div>
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {good.length ? "Cancel" : "Close"}
          </Button>
          {good.length > 0 && (
            <Button className="flex-1" disabled={!!copying || !songs.length} onClick={() => void add()}>
              {error ? "Try again" : "Add"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

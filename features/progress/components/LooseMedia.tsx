"use client";

import { useEffect, useState } from "react";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { loadMedia } from "../data/useRecordingList";
import { cn } from "@/lib/cn";

/** A file from the folder that this app didn't make: the browser's own player, with its own sound. */
export function LooseMedia({ take, className }: { take: RecordingMeta; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    setUrl(null);
    setFailed(false);
    loadMedia(take)
      .then((file) => {
        if (gone) return;
        if (!file) return setFailed(true);
        made = URL.createObjectURL(file);
        setUrl(made);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [take.key, take.bytes]);
  if (failed) {
    return (
      <p role="alert" className="px-2 py-6 text-center text-[15px] leading-[22px] text-ink-muted">
        This browser can’t play {take.folder?.file ?? "this file"}.
      </p>
    );
  }
  const shared = { src: url ?? undefined, controls: true, onError: () => url && setFailed(true) };
  return take.video ? (
    <video {...shared} playsInline aria-label={take.name} className={cn("rounded-md bg-black object-contain", className)} />
  ) : (
    <audio {...shared} aria-label={take.name} className="w-full" />
  );
}

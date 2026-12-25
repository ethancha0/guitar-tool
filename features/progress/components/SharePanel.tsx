"use client";

/** Getting takes from a phone to the Mac: made ready as they are picked, then shared in one press. */

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { fileToShare } from "../data/shareTakes";

export function SharePanel({
  picked,
  titleOf,
  onDone,
}: {
  picked: readonly RecordingMeta[];
  titleOf: (songId: string) => string;
  onDone: () => void;
}) {
  const [files, setFiles] = useState<ReadonlyMap<string, File>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const failed = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // One at a time: each holds a whole video while it is made.
  const missing = picked.find((t) => !files.has(t.key) && !failed.current.has(t.key));
  const title = missing && titleOf(missing.songId);
  useEffect(() => {
    if (!missing) return;
    let gone = false;
    fileToShare(missing, title!)
      .then((file) => !gone && setFiles((m) => new Map(m).set(missing.key, file)))
      .catch((err) => {
        console.warn("[share] could not get a take ready", err);
        failed.current.add(missing.key);
        if (!gone) setError("One of these takes couldn’t be opened.");
      });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing?.key]);

  const ready = picked.flatMap((t) => files.get(t.key) ?? []);
  const share = async () => {
    setError(null);
    try {
      await navigator.share({ files: ready });
      if (alive.current) onDone();
    } catch (err) {
      // Closed without sharing.
      if ((err as { name?: string }).name === "AbortError" || !alive.current) return;
      console.warn("[share] could not share", err);
      setError("They couldn’t be shared together. Try one at a time.");
    }
  };

  const n = picked.length;
  return (
    <section
      aria-label="Move takes to your Mac"
      className="glass glass-thick !fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+16px)] z-30 mx-auto max-w-md rounded-xl p-4"
    >
      <p className="px-1 text-[15px] leading-[21px] text-ink-muted">
        AirDrop them, then drag each into its song’s folder on your Mac.
      </p>
      {error && (
        <p role="alert" className="mt-1 px-1 text-[15px] leading-[21px] text-accent">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button className="flex-1" disabled={!n || !ready.length || !!missing} onClick={() => void share()}>
          {!n ? "Pick a take" : missing ? "Getting ready…" : `Share ${n} ${n === 1 ? "take" : "takes"}`}
        </Button>
      </div>
    </section>
  );
}

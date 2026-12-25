"use client";

import { useEffect, useRef, useState } from "react";
import { AudioLines } from "lucide-react";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { cn } from "@/lib/cn";
import { useThumb } from "../data/thumbs";

/** A frame of the take's video, opened only once it scrolls into view. */
export function TakePicture({ take, className }: { take: RecordingMeta; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      watch.disconnect();
      setSeen(true);
    });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  const picture = useThumb(take, seen)?.picture ?? null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!picture) return setUrl(null);
    const made = URL.createObjectURL(picture);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [picture]);
  return (
    <span ref={ref} className={cn("block overflow-hidden bg-ink/[0.07] dark:bg-ink/[0.11]", className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a picture made on this device
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        !take.video && (
          <span className="grid h-full place-items-center text-ink-muted">
            <AudioLines aria-label="Sound only" className="h-1/3 max-h-8 w-auto" strokeWidth={1.5} />
          </span>
        )
      )}
    </span>
  );
}

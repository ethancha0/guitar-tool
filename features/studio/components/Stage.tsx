"use client";

/** The picture as it will be saved: cropped, faded, and in time with the sound. */

import { useEffect, useRef, useState, type RefObject } from "react";
import { followTake } from "@/features/player/data/playAlong/videoExport";
import { cn } from "@/lib/cn";
import { fadeAt, keptSpans, partLength, toFileTime, type Edit, type EditPart } from "../data/edit";
import { framing } from "../data/save";
import type { Source } from "../data/source";

export function Stage({
  source,
  edit,
  part,
  positionSec,
  playing,
  element,
  label,
  onCrop,
  onCropDone,
}: {
  source: Source;
  edit: Edit;
  part: EditPart;
  positionSec: number;
  playing: boolean;
  /** For a file with its own sound, this is also what is heard. */
  element: RefObject<HTMLMediaElement | null>;
  label: string;
  onCrop: (x: number) => void;
  onCropDone: () => void;
}) {
  const { picture } = source;
  const blob = picture?.blob ?? (source.kind === "file" ? source.file : null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);

  const isTake = source.kind === "take";
  useEffect(() => {
    const el = element.current;
    if (isTake && picture && url && el instanceof HTMLVideoElement) followTake(el, picture, positionSec, playing);
  }, [isTake, picture, url, positionSec, playing, element]);

  const box = useRef<HTMLDivElement>(null);
  if (!picture) {
    return !isTake ? <audio ref={element as RefObject<HTMLAudioElement>} src={url ?? undefined} preload="auto" className="hidden" /> : null;
  }

  const { cropped } = framing(picture, edit);
  const inside = positionSec >= part.from && positionSec <= part.to;
  const shade = inside ? 1 - fadeAt(toFileTime(keptSpans(part), positionSec), partLength(part), edit) : 0;
  const ratio = cropped ? 9 / 16 : picture.width / picture.height;

  const grab = (e: React.PointerEvent) => {
    if (!cropped || e.button || !box.current) return;
    e.preventDefault();
    const start = e.clientX;
    const from = edit.cropX;
    // Dragging the picture right shows more of its left.
    const room = box.current.clientHeight * (picture.width / picture.height) - box.current.clientWidth;
    const move = (ev: PointerEvent) => onCrop(Math.max(0, Math.min(1, from - (ev.clientX - start) / Math.max(1, room))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      onCropDone();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  return (
    <div
      className="grid min-h-0 flex-1 basis-[300px] place-items-center overflow-hidden rounded-lg bg-black [container-type:size] max-md:h-[min(46dvh,calc((100vw-32px)/var(--ratio)))] max-md:flex-none max-md:basis-auto"
      style={{ "--ratio": ratio } as React.CSSProperties}
    >
      <div
        ref={box}
        onPointerDown={grab}
        className={cn("relative overflow-hidden", cropped && "cursor-grab touch-none active:cursor-grabbing")}
        style={{ aspectRatio: ratio, width: `min(100cqw, ${(100 * ratio).toFixed(3)}cqh)` }}
      >
        <video
          ref={element as RefObject<HTMLVideoElement>}
          src={url ?? undefined}
          muted={isTake}
          playsInline
          preload="auto"
          aria-label={`Video of ${label}`}
          className="h-full w-full object-cover"
          style={{ objectPosition: `${edit.cropX * 100}% 50%` }}
        />
        {shade > 0 && <span aria-hidden className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: shade }} />}
      </div>
    </div>
  );
}

"use client";

/** The take picked on the Recordings page: watch it, pin it, and where it is kept. */

import Link from "next/link";
import { Maximize2, Pin, PinOff, Scissors } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import { Slider } from "@/components/ui/Slider";
import { TakeVideo } from "@/features/player/components/playAlong/RecordingsPanel";
import { formatBytes, type RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { formatSec, recordingName, recordingSec } from "@/features/player/data/playAlong/recordings";
import { useThumb } from "../data/thumbs";
import { useOpenTake } from "../data/useOpenTake";
import { LooseMedia } from "./LooseMedia";
import { sessionDate } from "./ProgressChart";
import { TakePicture } from "./TakePicture";
import { barsText, editorHref } from "./takeText";

export function TakePreview({
  meta,
  songTitle,
  folderName,
  onOpen,
}: {
  meta: RecordingMeta;
  songTitle: string;
  folderName: string;
  onOpen: () => void;
}) {
  return (
    <aside aria-label="Selected take" className="rounded-lg bg-paper p-2.5 pb-4">
      {meta.loose ? <LooseTop meta={meta} /> : <TakeTop meta={meta} songTitle={songTitle} />}
      <div className="px-2">
        <p className="text-sm leading-5 text-ink-muted">
          {[songTitle, barsText(meta), sessionDate(meta.recordedAt, true)].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-3.5 flex gap-2">
          <Button onClick={onOpen} className="flex-1">
            <Maximize2 className="h-4 w-4" strokeWidth={2.25} />
            Open
          </Button>
          <Link href={editorHref(meta)} className={buttonVariants({ variant: "secondary", className: "flex-1" })}>
            <Scissors className="h-4 w-4" strokeWidth={2.25} />
            Edit
          </Link>
        </div>
        <Details meta={meta} folderName={folderName} />
      </div>
    </aside>
  );
}

function TakeTop({ meta, songTitle }: { meta: RecordingMeta; songTitle: string }) {
  const { take, card, error, change } = useOpenTake(meta, songTitle);
  const length = take ? recordingSec(take) : meta.sec;
  return (
    <>
      {take?.video ? (
        <TakeVideo
          video={take.video}
          positionSec={card.positionSec}
          playing={card.playing}
          label={recordingName(take)}
          className="aspect-video w-full"
        />
      ) : (
        <TakePicture take={meta} className="aspect-video rounded-md" />
      )}
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-accent-wash px-3 py-2 text-[13px] leading-[18px] text-accent">
          {error}
        </p>
      )}
      <div className="mt-2.5 flex items-center gap-2.5 px-1.5">
        <Button
          size="icon"
          aria-label={card.playing ? "Pause take" : "Play take"}
          onClick={card.playing ? card.onPause : card.onPlay}
          disabled={!take}
        >
          <PlayPauseSymbol playing={card.playing} />
        </Button>
        <Slider
          min={0}
          max={Math.max(0.01, length)}
          step={0.01}
          value={Math.min(card.positionSec, length)}
          disabled={!take}
          onChange={(e) => card.onSeek(Number(e.target.value))}
          aria-label="Position in take"
          aria-valuetext={`${formatSec(card.positionSec)} of ${formatSec(length)}`}
        />
        <span className="shrink-0 text-[13px] text-ink-muted">
          {formatSec(card.positionSec)} / {formatSec(length)}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 px-2">
        <h2 className="min-w-0 break-words text-xl font-bold leading-[26px] tracking-[-0.01em]">
          {recordingName(take ?? meta)}
        </h2>
        <Button
          variant="secondary"
          size="icon"
          aria-label={take?.pinned ? "Unpin this take" : "Pin this take"}
          aria-pressed={!!take?.pinned}
          disabled={!take}
          onClick={() => take && change({ pinned: !take.pinned })}
        >
          {take?.pinned ? <PinOff className="h-5 w-5" strokeWidth={1.75} /> : <Pin className="h-5 w-5" strokeWidth={1.75} />}
        </Button>
      </div>
    </>
  );
}

function LooseTop({ meta }: { meta: RecordingMeta }) {
  return (
    <>
      <LooseMedia take={meta} className="aspect-video w-full" />
      <h2 className="mt-3 break-words px-2 text-xl font-bold leading-[26px] tracking-[-0.01em]">{meta.name}</h2>
    </>
  );
}

export function Details({ meta, folderName }: { meta: RecordingMeta; folderName: string }) {
  const lines = useThumb(meta)?.lines ?? 0;
  const sound = meta.loose ? null : "24-bit sound";
  const rows: Array<[string, string]> = [
    meta.folder
      ? ["Folder", [folderName, ...meta.folder.dir.split("/")].filter(Boolean).join(" › ")]
      : ["Kept in", "This browser"],
    ...(meta.folder ? [["File", meta.folder.file] as [string, string]] : []),
    ["Size", formatBytes(meta.bytes)],
    ...(lines || sound
      ? [["Quality", [lines ? `${lines >= 2160 ? "4K" : `${lines}p`} video` : null, sound].filter(Boolean).join(", ")] as [string, string]]
      : []),
  ];
  return (
    <dl className="mt-4 text-sm leading-5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 border-t border-rule py-2.5">
          <dt className="shrink-0 text-ink-muted">{k}</dt>
          <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

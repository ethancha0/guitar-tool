"use client";

/** One take on the whole screen, with the song's other videos under it. */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, Download, Pin, PinOff, Scissors, Trash2, Video } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import { Slider } from "@/components/ui/Slider";
import { SwitchRow } from "@/components/ui/Switch";
import { TakeTitle, TakeVideo } from "@/features/player/components/playAlong/RecordingsPanel";
import { folderLibrary } from "@/features/player/data/playAlong/folder";
import { isTooLoud } from "@/features/player/data/playAlong/inputLevel";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { formatSec, recordingName, recordingSec } from "@/features/player/data/playAlong/recordings";
import { waveformPeaks } from "@/features/player/data/playAlong/waveform";
import { cn } from "@/lib/cn";
import { useOpenTake } from "../data/useOpenTake";
import { LooseMedia } from "./LooseMedia";
import { sessionDate } from "./ProgressChart";
import { TakePicture } from "./TakePicture";
import { Details } from "./TakePreview";
import { barsText, editorHref, speedText } from "./takeText";

const BARS = 160;
const SPEEDS = [0.5, 0.75, 1];
const SKIP_SEC = 5;

interface ViewerProps {
  meta: RecordingMeta;
  songTitle: string;
  folderName: string;
  /** This song's videos, this one included. */
  others: readonly RecordingMeta[];
  onPick: (take: RecordingMeta) => void;
  onClose: () => void;
}

export function TakeViewer(props: ViewerProps) {
  const { meta, songTitle, others, onPick, onClose } = props;
  return (
    <DialogPrimitive.Root open onOpenChange={(on) => !on && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Escape while renaming only leaves the name box.
          onEscapeKeyDown={(e) => {
            if (document.activeElement?.matches("input:not([type=range])")) e.preventDefault();
          }}
          className="dark fixed inset-0 z-50 overflow-y-auto bg-ground text-ink focus:outline-none"
        >
          <div className="mx-auto flex min-h-full w-full max-w-[1360px] flex-col gap-3.5 px-4 pb-[calc(env(safe-area-inset-bottom)+20px)] pt-[calc(env(safe-area-inset-top)+12px)] md:px-8">
            <DialogPrimitive.Title className="sr-only">{recordingName(meta)}</DialogPrimitive.Title>
            {meta.loose ? <LooseView {...props} /> : <TakeView {...props} />}
            {others.length > 1 && (
              <section aria-label={`Videos of ${songTitle}`}>
                <h2 className="mx-1 mb-2.5 text-[15px] font-semibold">Videos of {songTitle}</h2>
                <ul className="flex gap-3 overflow-x-auto p-1">
                  {others.map((t) => (
                    <li key={t.key} className="shrink-0">
                      <button
                        type="button"
                        aria-current={t.key === meta.key}
                        onClick={() => onPick(t)}
                        className={cn(
                          "flex w-[236px] items-center gap-3 rounded-[18px] bg-paper p-1.5 text-left focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
                          t.key === meta.key && "ring-[3px] ring-ink",
                        )}
                      >
                        <TakePicture take={t} className="h-[54px] w-24 shrink-0 rounded-md" />
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-semibold leading-5">{recordingName(t)}</span>
                          <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
                            {[sessionDate(t.recordedAt), t.sec > 0 && formatSec(t.sec)].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Header({ title, detail, children }: { title: React.ReactNode; detail: string; children?: React.ReactNode }) {
  return (
    <header className="flex items-center gap-3">
      <DialogPrimitive.Close asChild>
        <Button variant="secondary" size="icon" aria-label="Back to recordings">
          <ChevronLeft className="h-6 w-6" strokeWidth={2} />
        </Button>
      </DialogPrimitive.Close>
      <div className="min-w-0 flex-1">
        {title}
        <p className="truncate text-sm leading-5 text-ink-muted">{detail}</p>
      </div>
      {children}
    </header>
  );
}

const EditLink = ({ meta }: { meta: RecordingMeta }) => (
  <Link href={editorHref(meta)} className={buttonVariants({ variant: "secondary" })}>
    <Scissors className="h-4 w-4" strokeWidth={2.25} />
    Edit
  </Link>
);

const VIDEO = "min-h-0 w-full flex-1 basis-[240px] md:basis-[420px] max-h-[calc(100dvh-330px)] rounded-lg";

function TakeView({ meta, songTitle, folderName, onClose }: ViewerProps) {
  const { take, card, error, change, remove } = useOpenTake(meta, songTitle);
  const length = take ? recordingSec(take) : meta.sec;
  const bars = useMemo(() => (take ? waveformPeaks(take.samples, BARS) : null), [take]);
  const tooLoud = useMemo(() => !!take && isTooLoud(take.samples), [take]);
  const { playing, positionSec, clean, cleanOn, videoSaving } = card;
  const busy = !take || videoSaving !== null;
  const played = length > 0 ? Math.min(1, positionSec / length) : 0;
  const seek = (sec: number) => card.onSeek(Math.max(0, Math.min(length, sec)));

  // Space and the arrows, unless a control that uses them has the focus.
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (busy || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as Element | null)?.closest("input, button, a, [role=listbox]")) return;
    if (e.key === " ") (playing ? card.onPause : card.onPlay)();
    else if (e.key === "ArrowLeft") seek(positionSec - SKIP_SEC);
    else if (e.key === "ArrowRight") seek(positionSec + SKIP_SEC);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const detail = [songTitle, barsText(meta), speedText(meta), sessionDate(meta.recordedAt, true)].filter(Boolean).join(" · ");
  return (
    <>
      <Header
        title={
          take ? (
            <TakeTitle take={take} detail={false} onRename={(_, name) => change({ name })} />
          ) : (
            <h3 className="truncate text-[17px] font-semibold">{recordingName(meta)}</h3>
          )
        }
        detail={detail}
      >
        <EditLink meta={meta} />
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
      </Header>

      {error && (
        <p role="alert" className="rounded-md bg-accent-wash px-4 py-2.5 text-sm leading-5 text-accent">
          {error}
        </p>
      )}
      {tooLoud && (
        <p className="rounded-md bg-accent-wash px-4 py-2.5 text-sm leading-5 text-accent">
          Parts of this take were too loud and may crackle. Turn the gain down on your interface for the next one.
        </p>
      )}

      {take?.video ? (
        <TakeVideo
          video={take.video}
          positionSec={positionSec}
          playing={playing}
          speed={card.speed}
          label={recordingName(take)}
          className={VIDEO}
        />
      ) : (
        meta.video && !error && <div className={cn(VIDEO, "bg-paper")} />
      )}

      <section aria-label="Playback" className="rounded-lg bg-paper px-4 pb-3.5 pt-2 md:px-[18px]">
        <div className="relative h-16">
          <div aria-hidden className="flex h-full items-center gap-px md:gap-[3px]">
            {(bars ?? Array.from({ length: BARS }, () => 0.04)).map((h, i) => (
              <span
                key={i}
                className={cn(
                  "min-w-0 flex-1 rounded-[1px]",
                  i / BARS < played ? "bg-ink" : "bg-track",
                  // Half as many on a phone, where they would be thinner than a dot.
                  i % 2 === 1 && "max-md:hidden",
                )}
                style={{ height: `${Math.round(h * 88)}%` }}
              />
            ))}
          </div>
          <div aria-hidden className="absolute inset-y-0 -ml-px w-0.5 bg-accent" style={{ left: `${played * 100}%` }} />
          <input
            type="range"
            min={0}
            max={Math.max(0.01, length)}
            step={0.01}
            value={Math.min(positionSec, length)}
            disabled={busy}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Position in take"
            aria-valuetext={`${formatSec(positionSec)} of ${formatSec(length)}`}
            className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-1 rounded-md peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-accent"
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button
            size="icon"
            aria-label={playing ? "Pause take" : "Play take"}
            onClick={playing ? card.onPause : card.onPlay}
            disabled={busy}
            className="h-[52px] w-[52px]"
          >
            <PlayPauseSymbol playing={playing} />
          </Button>
          <p className="min-w-[96px] text-[15px]">
            <span className="font-semibold">{formatSec(positionSec)}</span>{" "}
            <span className="text-ink-muted">of {formatSec(length)}</span>
          </p>
          <div className="flex w-full flex-wrap gap-3 md:ml-auto md:w-auto">
            {card.hasSong && (
              <Segments
                label="What you hear"
                value={card.listen}
                options={[
                  { value: "song", label: "Song and bass" },
                  { value: "bass", label: "Bass only" },
                ]}
                onChange={card.onListen}
              />
            )}
            <Segments
              label="Speed"
              value={card.speed}
              options={SPEEDS.map((v) => ({ value: v, label: `${v * 100}%` }))}
              onChange={card.onSpeed}
            />
          </div>
        </div>
      </section>

      <div className="grid items-start gap-3.5 md:grid-cols-2">
        <section aria-label="Sound" className="rounded-lg bg-paper px-[18px] py-2">
          <SwitchRow
            label="Clean bass"
            detail={
              !cleanOn
                ? "Off: the take exactly as recorded"
                : clean.failed
                  ? "Couldn’t be made for this take, so it plays as recorded"
                  : clean.ready
                    ? "Evens out loud and soft notes, cuts hum"
                    : "Getting it ready…"
            }
            checked={cleanOn}
            onChange={card.onClean}
          />
          {card.listen === "song" && (
            <label className="block border-t border-rule py-2.5">
              <span className="flex items-center justify-between text-sm leading-5">
                <span>Song volume</span>
                <span className="text-ink-muted">{Math.round(card.songLevel * 100)}%</span>
              </span>
              <Slider
                min={0}
                max={1}
                step={0.05}
                value={card.songLevel}
                onChange={(e) => card.onSongLevel(Number(e.target.value))}
                aria-label="Song volume"
                aria-valuetext={`${Math.round(card.songLevel * 100)}%`}
              />
            </label>
          )}
          {!card.hasSong && (
            <p className="border-t border-rule py-2.5 text-[13px] leading-[18px] text-ink-muted">
              Open the song in the player once to hear it here with your bass.
            </p>
          )}
        </section>

        <section aria-label="File" className="rounded-lg bg-paper px-[18px] pb-2">
          <div className="-mt-4 [&_dl>div:first-child]:border-t-0">
            <Details meta={meta} folderName={folderName} />
          </div>
          {videoSaving ? (
            <div role="status" className="flex items-center gap-3 border-t border-rule py-2.5 text-[13px] leading-[18px]">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Saving video… {Math.round(videoSaving.progress * 100)}%</span>
                <span className="block text-ink-muted">It plays through once. Keep this tab open.</span>
              </span>
              <Button variant="ghost" size="sm" onClick={card.onCancelSaveVideo} className="-mr-2">
                Cancel
              </Button>
            </div>
          ) : (
            <div className="-mx-3 flex flex-wrap items-center border-t border-rule pt-1.5">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => take && card.onSave(take)}>
                <Download className="h-4 w-4" strokeWidth={2} />
                Save WAV
              </Button>
              {meta.video && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  title="A copy with what you hear now"
                  onClick={() => take && card.onSaveVideo(take)}
                >
                  <Video className="h-4 w-4" strokeWidth={2} />
                  Save a copy
                </Button>
              )}
              <DeleteButton
                files={!!meta.folder}
                disabled={busy || !!take?.pinned}
                title={take?.pinned ? "Unpin to delete" : "Delete"}
                onDelete={async () => {
                  if (await remove()) onClose();
                }}
              />
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function LooseView({ meta, songTitle, folderName, onClose }: ViewerProps) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Header
        title={<h3 className="truncate text-[17px] font-semibold">{meta.name}</h3>}
        detail={[songTitle, sessionDate(meta.recordedAt, true)].join(" · ")}
      >
        <EditLink meta={meta} />
      </Header>
      {error && (
        <p role="alert" className="rounded-md bg-accent-wash px-4 py-2.5 text-sm leading-5 text-accent">
          {error}
        </p>
      )}
      <LooseMedia take={meta} className={VIDEO} />
      <section aria-label="File" className="rounded-lg bg-paper px-[18px] pb-2">
        <div className="-mt-4 [&_dl>div:first-child]:border-t-0">
          <Details meta={meta} folderName={folderName} />
        </div>
        <div className="-mx-3 flex border-t border-rule pt-1.5">
          <DeleteButton
            files
            onDelete={async () => {
              const folder = folderLibrary();
              try {
                await folder?.exclusive(() => folder.remove(meta.key));
                onClose();
              } catch (err) {
                console.warn("[recordings] could not delete a file", err);
                setError("This file couldn’t be deleted.");
              }
            }}
          />
        </div>
      </section>
    </>
  );
}

/** Asks once more: there is no Trash to get it back from. */
function DeleteButton({
  files,
  disabled,
  title,
  onDelete,
}: {
  /** It is a file in the player's folder. */
  files: boolean;
  disabled?: boolean;
  title?: string;
  onDelete: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button variant="ghost" size="sm" disabled={disabled} title={title} onClick={() => setAsking(true)} className="ml-auto">
        <Trash2 className="h-4 w-4" strokeWidth={2} />
        Delete
      </Button>
    );
  }
  return (
    <div role="group" aria-label="Delete this take?" className="ml-auto flex flex-wrap items-center justify-end gap-1 pl-4">
      <span className="text-[13px] text-ink-muted">{files ? "Deletes the file for good." : "Deletes it for good."}</span>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
        Keep
      </Button>
      <Button variant="ghost" size="sm" autoFocus onClick={onDelete} className="text-accent">
        Delete
      </Button>
    </div>
  );
}

export function Segments<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-1 rounded-full bg-ink/[0.07] p-[3px] md:flex-none dark:bg-ink/[0.11]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "press h-11 flex-1 whitespace-nowrap rounded-full px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
            value === o.value && "bg-segment shadow-sm",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

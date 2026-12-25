"use client";

/**
 * Takes made with the Record button: pick one, play it alone or with the song,
 * and switch Clean bass on or off. Beside the score on desktop, a sheet on a
 * phone (`Panel`). See docs/recorder-plan.md, step 3.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, Pencil, Pin, PinOff, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Panel } from "@/components/ui/Panel";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import { Slider } from "@/components/ui/Slider";
import { SwitchRow } from "@/components/ui/Switch";
import { cn } from "@/lib/cn";
import { isUpright } from "./CameraSection";
import {
  cleanRecordingName,
  formatSec,
  MAX_NAME_LENGTH,
  recordingDetail,
  recordingName,
  recordingSec,
  type Recording,
} from "@/features/player/data/playAlong/recordings";
import { isTooLoud } from "@/features/player/data/playAlong/inputLevel";
import { waveformPeaks } from "@/features/player/data/playAlong/waveform";
import { followTake } from "@/features/player/data/playAlong/videoExport";
import type { RecordingVideo } from "@/features/player/data/playAlong/videoTake";
import type { RecordingListen, useRecordingPlayer } from "@/features/player/data/playAlong/useRecordingPlayer";

/** What the take's card shows and does; see `useRecordingPlayer`. */
export type RecordingCard = ReturnType<typeof useRecordingPlayer>["card"];

const BARS = 72;
const LISTEN: Array<{ value: RecordingListen; label: string }> = [
  { value: "bass", label: "Your bass" },
  { value: "song", label: "With the song" },
];

export function RecordingsPanel({
  recordings,
  selected,
  card,
  recordingNow,
  dropped,
  saveFailed,
  videoSaveError,
  onSelect,
  onDelete,
  onRename,
  onPin,
  onDismissDropped,
  allHref,
  onClose,
}: {
  recordings: readonly Recording[];
  selected: Recording | null;
  card: RecordingCard;
  recordingNow: boolean;
  dropped: number;
  /** A take couldn't be kept on this device, so it goes on reload. */
  saveFailed: boolean;
  videoSaveError: string | null;
  onSelect: (id: number) => void;
  onDelete: (r: Recording) => void;
  /** An empty name gives back "Take 4". */
  onRename: (r: Recording, name: string | undefined) => void;
  onPin: (r: Recording) => void;
  onDismissDropped: () => void;
  /** The Recordings page, at this song: every part's takes, not only this one's. */
  allHref: string;
  onClose: () => void;
}) {
  return (
    <Panel title="Recordings" onClose={onClose}>
      <div className="flex flex-col gap-3 pb-1">
        {recordingNow && (
          <p role="status" className="flex items-center gap-2 px-1 text-sm font-semibold text-accent">
            <span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-accent" />
            Recording your bass and the song
          </p>
        )}
        {dropped > 0 && (
          <p className="flex items-center justify-between gap-3 rounded-md bg-ink/[0.045] px-4 py-2.5 text-[13px] leading-[18px] text-ink-muted">
            <span>
              {dropped === 1 ? "Your oldest take was" : `Your ${dropped} oldest takes were`} removed to
              make room. Pin a take to keep it.
            </span>
            <Button variant="ghost" size="sm" onClick={onDismissDropped} className="-mr-2">
              OK
            </Button>
          </p>
        )}

        {saveFailed && (
          <p role="alert" className="rounded-md bg-accent-wash px-4 py-2.5 text-[13px] leading-[18px] text-accent">
            A take couldn’t be saved on this device, so it will be gone after a reload. Save a
            WAV of any you want to keep.
          </p>
        )}

        {videoSaveError && (
          <p role="alert" className="rounded-md bg-accent-wash px-4 py-2.5 text-[13px] leading-[18px] text-accent">
            {videoSaveError}
          </p>
        )}

        {selected ? (
          <TakeCard take={selected} card={card} onDelete={onDelete} onRename={onRename} onPin={onPin} />
        ) : (
          !recordingNow && (
            <div className="rounded-lg bg-ink/[0.045] px-4 py-5 text-[15px] leading-[22px] dark:bg-ink/[0.07]">
              <p className="font-semibold">No takes yet</p>
              <p className="mt-1 text-ink-muted">
                Press Record in the playback bar. The song starts and your bass is recorded along
                with it. You hear yourself through your interface’s direct monitoring. Takes are
                kept on this device.
              </p>
            </div>
          )
        )}

        {recordings.length > 0 && (
          <ul aria-label="Takes" className="overflow-hidden rounded-lg bg-ink/[0.045] dark:bg-ink/[0.07]">
            {recordings.map((r, i) => {
              const on = r.id === selected?.id;
              return (
                <li key={r.id} className={cn(i > 0 && "border-t border-rule")}>
                  <button
                    type="button"
                    aria-current={on}
                    onClick={() => onSelect(r.id)}
                    className={cn(
                      "flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-left focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-2 focus-visible:outline-accent",
                      on && "bg-ink/[0.06]",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-[15px] font-semibold">
                        <span className="truncate">{recordingName(r)}</span>
                        {r.pinned && (
                          <Pin aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2.25} />
                        )}
                      </span>
                      <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
                        {recordingDetail(r)}
                      </span>
                    </span>
                    <span className="shrink-0 text-[13px] text-ink-muted">
                      {formatSec(recordingSec(r))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {!recordingNow && (
          <Link href={allHref} className="self-center px-3 py-2 text-sm font-semibold text-accent">
            All recordings of this song
          </Link>
        )}
      </div>
    </Panel>
  );
}

/** One take with its video, wave and controls. Also used by the Recordings page. */
export function TakeCard({
  take,
  card,
  onDelete,
  onRename,
  onPin,
}: {
  take: Recording;
  card: RecordingCard;
  onDelete: (r: Recording) => void;
  onRename: (r: Recording, name: string | undefined) => void;
  onPin: (r: Recording) => void;
}) {
  const { playing, positionSec, listen, hasSong, songLevel, cleanOn, clean, videoSaving } = card;
  const { onPlay, onPause, onSeek, onListen, onSongLevel, onClean, onSave, onSaveVideo, onCancelSaveVideo } = card;
  const length = recordingSec(take);
  const bars = useMemo(() => waveformPeaks(take.samples, BARS), [take]);
  const tooLoud = useMemo(() => isTooLoud(take.samples), [take]);
  const played = length > 0 ? positionSec / length : 0;
  const cleanDetail = !cleanOn
    ? "Off: the take exactly as recorded"
    : clean.failed
      ? "Couldn’t be made for this take, so it plays as recorded"
      : clean.ready
        ? "Evens out loud and soft notes, cuts hum"
        : "Getting it ready…";

  return (
    <section
      aria-label={recordingName(take)}
      className="rounded-lg bg-ink/[0.045] px-4 pb-2 pt-3.5 dark:bg-ink/[0.07]"
    >
      <TakeTitle take={take} onRename={onRename} />

      {take.video && (
        <TakeVideo video={take.video} positionSec={positionSec} playing={playing} label={recordingName(take)} />
      )}

      {tooLoud && (
        <p className="mt-3 rounded-md bg-accent-wash px-3 py-2 text-[13px] leading-[18px] text-accent">
          Parts of this take were too loud and may crackle. Turn the gain down on your interface for the next one.
        </p>
      )}

      <div aria-hidden className="mt-3 flex h-14 items-center gap-[2px]">
        {bars.map((h, i) => (
          <span
            key={i}
            className={cn("min-w-0 flex-1 rounded-[1px]", i / BARS < played ? "bg-ink" : "bg-track")}
            style={{ height: `${Math.round(h * 100)}%` }}
          />
        ))}
      </div>
      <Slider
        min={0}
        max={Math.max(0.01, length)}
        step={0.01}
        value={Math.min(positionSec, length)}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Position in take"
        aria-valuetext={`${formatSec(positionSec)} of ${formatSec(length)}`}
        className="mt-1"
      />
      <div className="flex justify-between text-[12px] text-ink-muted">
        <span>{formatSec(positionSec)}</span>
        <span>{formatSec(length)}</span>
      </div>

      <div className="mt-2 flex items-center gap-3">
        <Button
          size="icon"
          aria-label={playing ? "Pause take" : "Play take"}
          onClick={playing ? onPause : onPlay}
          disabled={videoSaving !== null}
          className="h-12 w-12"
        >
          <PlayPauseSymbol playing={playing} />
        </Button>
        {hasSong ? (
          <div role="group" aria-label="What to hear" className="flex min-w-0 flex-1 rounded-full bg-ink/[0.07] p-0.5">
            {LISTEN.map((m) => (
              <button
                key={m.value}
                type="button"
                aria-pressed={listen === m.value}
                onClick={() => onListen(m.value)}
                className={cn(
                  "press h-10 min-w-0 flex-1 truncate rounded-full px-2 text-[13px] font-semibold text-ink-muted",
                  listen === m.value && "bg-paper text-ink shadow-sm",
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-[13px] leading-[18px] text-ink-muted">
            Your bass only. Open the song in the player once to hear it here too.
          </p>
        )}
      </div>

      {listen === "song" && (
        <label className="mt-3 block">
          <span className="flex items-center justify-between text-sm leading-5">
            <span>Song volume</span>
            <span className="text-ink-muted">{Math.round(songLevel * 100)}%</span>
          </span>
          <Slider
            min={0}
            max={1}
            step={0.05}
            value={songLevel}
            onChange={(e) => onSongLevel(Number(e.target.value))}
            aria-label="Song volume"
            aria-valuetext={`${Math.round(songLevel * 100)}%`}
          />
        </label>
      )}

      <div className="mt-1">
        <SwitchRow label="Clean bass" detail={cleanDetail} checked={cleanOn} onChange={onClean} />
      </div>

      {videoSaving && (
        <div role="status" className="flex items-center gap-3 border-t border-rule py-2.5 text-[13px] leading-[18px]">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">
              Saving video… {Math.round(videoSaving.progress * 100)}%
            </span>
            <span className="block text-ink-muted">It plays through once. Keep this tab open.</span>
          </span>
          <Button variant="ghost" size="sm" onClick={onCancelSaveVideo} className="-mr-2">
            Cancel
          </Button>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-rule pt-1">
        <div className="-ml-3 flex flex-wrap items-center">
          <Button variant="ghost" size="sm" onClick={() => onSave(take)} disabled={videoSaving !== null}>
            <Download className="h-4 w-4" strokeWidth={2} />
            Save WAV
          </Button>
          {take.video && (
            <Button variant="ghost" size="sm" onClick={() => onSaveVideo(take)} disabled={videoSaving !== null}>
              <Video className="h-4 w-4" strokeWidth={2} />
              Save video
            </Button>
          )}
        </div>
        <div className="-mr-2 flex items-center">
          <Button
            variant="ghost"
            size="icon"
            aria-label={take.pinned ? `Unpin ${recordingName(take)}` : `Pin ${recordingName(take)}`}
            aria-pressed={!!take.pinned}
            title={take.pinned ? "Unpin" : "Pin: never removed to make room"}
            onClick={() => onPin(take)}
            className={take.pinned ? "text-accent" : "text-ink-muted"}
          >
            {take.pinned ? (
              <PinOff className="h-5 w-5" strokeWidth={1.75} />
            ) : (
              <Pin className="h-5 w-5" strokeWidth={1.75} />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${recordingName(take)}`}
            title={take.pinned ? "Unpin to delete" : "Delete"}
            onClick={() => onDelete(take)}
            disabled={videoSaving !== null || !!take.pinned}
            className="text-ink-muted"
          >
            <Trash2 className="h-5 w-5" strokeWidth={1.75} />
          </Button>
        </div>
      </div>
    </section>
  );
}

/** The take's name, with a button that turns it into a text box. */
export function TakeTitle({
  take,
  onRename,
  detail = true,
}: {
  /** Its bars and speed at the end of the row. */
  detail?: boolean;
  take: Recording;
  onRename: (r: Recording, name: string | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const done = useRef(false);

  // Another take was picked while renaming.
  useEffect(() => setEditing(false), [take.id]);

  function start() {
    done.current = false;
    setDraft(take.name ?? "");
    setEditing(true);
  }
  function finish(save: boolean) {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    if (!save) return;
    const name = cleanRecordingName(draft);
    if (name !== take.name) onRename(take, name);
  }

  if (editing) {
    return (
      <Input
        autoFocus
        value={draft}
        maxLength={MAX_NAME_LENGTH}
        placeholder={recordingName({ ...take, name: undefined })}
        aria-label="Take name"
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(true);
          if (e.key === "Escape") {
            e.stopPropagation();
            finish(false);
          }
        }}
        className="h-10"
      />
    );
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-1">
        <h3 className="truncate text-[17px] font-semibold">{recordingName(take)}</h3>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Rename ${recordingName(take)}`}
          title="Rename"
          onClick={start}
          className="h-8 w-8 shrink-0 text-ink-muted"
        >
          <Pencil className="h-4 w-4" strokeWidth={1.75} />
        </Button>
      </div>
      {detail && <span className="shrink-0 text-[13px] text-ink-muted">{recordingDetail(take)}</span>}
    </div>
  );
}

/** A take's camera clip, kept at the take's playhead. */
export function TakeVideo({
  video,
  positionSec,
  playing,
  label,
  speed = 1,
  className,
}: {
  speed?: number;
  /** Its size, in place of the card's. */
  className?: string;
  video: RecordingVideo;
  positionSec: number;
  playing: boolean;
  label: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [upright, setUpright] = useState(false);
  useEffect(() => {
    const u = URL.createObjectURL(video.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [video.blob]);
  useEffect(() => {
    const el = ref.current;
    if (el && url) followTake(el, video, positionSec, playing, speed);
  }, [video, positionSec, playing, speed, url]);
  return (
    <video
      ref={ref}
      src={url ?? undefined}
      muted
      playsInline
      preload="auto"
      aria-label={`Video of ${label}`}
      onLoadedMetadata={(e) => setUpright(isUpright(e.currentTarget))}
      className={cn(
        "rounded-md bg-black object-contain",
        className ?? cn("mt-3", upright ? "mx-auto aspect-[9/16] h-[44dvh]" : "aspect-video w-full"),
      )}
    />
  );
}

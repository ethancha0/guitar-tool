"use client";

/**
 * Takes made with the Record button: pick one, play it alone or with the song,
 * and switch Clean bass on or off. Beside the score on desktop, a sheet on a
 * phone (`Panel`). See docs/recorder-plan.md, step 3.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import { Slider } from "@/components/ui/Slider";
import { SwitchRow } from "@/components/ui/Switch";
import { cn } from "@/lib/cn";
import {
  formatSec,
  recordingDetail,
  recordingName,
  recordingSec,
  type Recording,
} from "@/features/player/data/playAlong/recordings";
import { waveformPeaks } from "@/features/player/data/playAlong/waveform";
import type { CameraState } from "@/features/player/data/playAlong/useCamera";
import { followTake } from "@/features/player/data/playAlong/videoExport";
import type { RecordingVideo } from "@/features/player/data/playAlong/videoTake";

export type RecordingListen = "bass" | "song";

/** Save video in progress: how far, 0 to 1. */
export type VideoSaving = { progress: number } | null;

const BARS = 72;
const LISTEN: Array<{ value: RecordingListen; label: string }> = [
  { value: "bass", label: "Your bass" },
  { value: "song", label: "With the song" },
];

export function RecordingsPanel({
  recordings,
  selected,
  playing,
  positionSec,
  listen,
  songLevel,
  cleanOn,
  clean,
  recordingNow,
  dropped,
  saveFailed,
  videoOn,
  camera,
  videoSaving,
  videoSaveError,
  onVideo,
  onSaveVideo,
  onCancelSaveVideo,
  onSelect,
  onPlay,
  onPause,
  onSeek,
  onListen,
  onSongLevel,
  onClean,
  onSave,
  onDelete,
  onDismissDropped,
  onClose,
}: {
  recordings: readonly Recording[];
  selected: Recording | null;
  playing: boolean;
  /** Where the selected take is, playing or not. */
  positionSec: number;
  listen: RecordingListen;
  songLevel: number;
  cleanOn: boolean;
  clean: { ready: boolean; failed: boolean };
  recordingNow: boolean;
  dropped: number;
  /** A take couldn't be kept on this device, so it goes on reload. */
  saveFailed: boolean;
  /** Record films with the camera too. */
  videoOn: boolean;
  camera: CameraState;
  videoSaving: VideoSaving;
  videoSaveError: string | null;
  onVideo: () => void;
  onSaveVideo: (r: Recording) => void;
  onCancelSaveVideo: () => void;
  onSelect: (id: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (sec: number) => void;
  onListen: (m: RecordingListen) => void;
  onSongLevel: (level: number) => void;
  onClean: () => void;
  onSave: (r: Recording) => void;
  onDelete: (r: Recording) => void;
  onDismissDropped: () => void;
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
              make room. Save a WAV of any you want to keep.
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

        <CameraSection
          on={videoOn}
          camera={camera}
          // The live picture would compete with a take's own video.
          showPreview={!playing || recordingNow}
          onToggle={onVideo}
        />

        {selected ? (
          <TakeCard
            take={selected}
            playing={playing}
            positionSec={positionSec}
            listen={listen}
            songLevel={songLevel}
            cleanOn={cleanOn}
            clean={clean}
            onPlay={onPlay}
            onPause={onPause}
            onSeek={onSeek}
            onListen={onListen}
            onSongLevel={onSongLevel}
            onClean={onClean}
            onSave={onSave}
            onDelete={onDelete}
            videoSaving={videoSaving}
            onSaveVideo={onSaveVideo}
            onCancelSaveVideo={onCancelSaveVideo}
          />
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
                      <span className="block truncate text-[15px] font-semibold">{recordingName(r)}</span>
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
      </div>
    </Panel>
  );
}

function TakeCard({
  take,
  playing,
  positionSec,
  listen,
  songLevel,
  cleanOn,
  clean,
  onPlay,
  onPause,
  onSeek,
  onListen,
  onSongLevel,
  onClean,
  onSave,
  onDelete,
  videoSaving,
  onSaveVideo,
  onCancelSaveVideo,
}: {
  take: Recording;
  playing: boolean;
  positionSec: number;
  listen: RecordingListen;
  songLevel: number;
  cleanOn: boolean;
  clean: { ready: boolean; failed: boolean };
  onPlay: () => void;
  onPause: () => void;
  onSeek: (sec: number) => void;
  onListen: (m: RecordingListen) => void;
  onSongLevel: (level: number) => void;
  onClean: () => void;
  onSave: (r: Recording) => void;
  onDelete: (r: Recording) => void;
  videoSaving: VideoSaving;
  onSaveVideo: (r: Recording) => void;
  onCancelSaveVideo: () => void;
}) {
  const length = recordingSec(take);
  const bars = useMemo(() => waveformPeaks(take.samples, BARS), [take]);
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
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="truncate text-[17px] font-semibold">{recordingName(take)}</h3>
        <span className="shrink-0 text-[13px] text-ink-muted">{recordingDetail(take)}</span>
      </div>

      {take.video && (
        <TakeVideo video={take.video} positionSec={positionSec} playing={playing} label={recordingName(take)} />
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
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete ${recordingName(take)}`}
          onClick={() => onDelete(take)}
          disabled={videoSaving !== null}
          className="-mr-2 text-ink-muted"
        >
          <Trash2 className="h-5 w-5" strokeWidth={1.75} />
        </Button>
      </div>
    </section>
  );
}

/** The Record video switch, and the camera's live picture to line yourself up. */
function CameraSection({
  on,
  camera,
  showPreview,
  onToggle,
}: {
  on: boolean;
  camera: CameraState;
  showPreview: boolean;
  onToggle: () => void;
}) {
  const detail = !on
    ? "Off: sound only"
    : camera.status === "error"
      ? camera.error ?? "Couldn’t open the camera."
      : camera.status === "live"
        ? "Films you with each take. Saved with the take on this device."
        : "Opening the camera…";
  return (
    <section aria-label="Camera" className="rounded-lg bg-ink/[0.045] px-4 pb-1 pt-1 dark:bg-ink/[0.07]">
      <SwitchRow label="Record video" detail={detail} checked={on} onChange={onToggle} />
      {on && showPreview && camera.stream && (
        <div className="mb-3 mt-1">
          <LivePreview stream={camera.stream} />
        </div>
      )}
    </section>
  );
}

/** Mirrored, like a selfie camera: moving your hand right moves it right. */
export function LivePreview({ stream, className }: { stream: MediaStream; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={ref}
      muted
      playsInline
      aria-label="Camera preview"
      className={cn("aspect-video w-full -scale-x-100 rounded-md bg-black object-cover", className)}
    />
  );
}

/** A take's camera clip, kept at the take's playhead. */
function TakeVideo({
  video,
  positionSec,
  playing,
  label,
}: {
  video: RecordingVideo;
  positionSec: number;
  playing: boolean;
  label: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(video.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [video.blob]);
  useEffect(() => {
    const el = ref.current;
    if (el && url) followTake(el, video, positionSec, playing);
  }, [video, positionSec, playing, url]);
  return (
    <video
      ref={ref}
      src={url ?? undefined}
      muted
      playsInline
      preload="auto"
      aria-label={`Video of ${label}`}
      className="mt-3 aspect-video w-full rounded-md bg-black object-contain"
    />
  );
}

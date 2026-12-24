"use client";

/**
 * Every recording on this device, by song. Picking one opens it with the same
 * card as the player's Recordings panel. See docs/practice-history.md.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AudioLines, Pin } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Select } from "@/components/ui/Select";
import { useAllSongs } from "@/features/library/data/songStore";
import { TakeCard } from "@/features/player/components/playAlong/RecordingsPanel";
import { getBackingAudio } from "@/features/player/data/audioStore";
import {
  DEFAULT_PLAY_ALONG_SETTINGS,
  loadPlayAlongSettings,
  savePlayAlongSettings,
  type PlayAlongSettings,
} from "@/features/player/data/playAlong/playAlongSettings";
import { formatBytes, groupBySong, type RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { deviceRecordingStore } from "@/features/player/data/playAlong/recordingStore";
import { formatSec, recordingName, type Recording } from "@/features/player/data/playAlong/recordings";
import { useRecordingPlayer } from "@/features/player/data/playAlong/useRecordingPlayer";
import { useTakePlayer } from "@/features/player/data/playAlong/useTakePlayer";
import { cn } from "@/lib/cn";
import { loadRecording, useRecordingList } from "../data/useRecordingList";
import { sessionDate } from "./ProgressChart";

type Filter = "all" | "video" | "pinned";
const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All" },
  { value: "video", label: "Videos" },
  { value: "pinned", label: "Pinned" },
];

const ALL_SONGS = "";

export function RecordingsBrowser() {
  const { recordings, loading, failed } = useRecordingList();
  const songs = useAllSongs();
  const [filter, setFilter] = useState<Filter>("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  /** One song's takes, or every song's. */
  const [songId, setSongId] = useState(ALL_SONGS);
  // A link from the heatmap opens one take; one from the player picks its song.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setOpenKey(q.get("take"));
    setSongId(q.get("song") ?? ALL_SONGS);
  }, []);
  const pickSong = (id: string) => {
    setSongId(id);
    // So a reload or a bookmark keeps it.
    window.history.replaceState(null, "", id === ALL_SONGS ? window.location.pathname : `?song=${encodeURIComponent(id)}`);
  };

  const groups = useMemo(
    () =>
      groupBySong(
        recordings.filter(
          (r) =>
            (songId === ALL_SONGS || r.songId === songId) &&
            (filter === "all" ? true : filter === "video" ? r.video : r.pinned),
        ),
      ),
    [recordings, filter, songId],
  );
  const open = recordings.find((r) => r.key === openKey) ?? null;
  const titleOf = (songId: string) => songs.find((s) => s.id === songId)?.title ?? "A song no longer here";

  const songOptions = [
    { value: ALL_SONGS, label: "All songs" },
    ...[...new Set([...recordings.map((r) => r.songId), ...(songId === ALL_SONGS ? [] : [songId])])]
      .map((id) => ({ value: id, label: titleOf(id) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
  const shown = groups.flatMap((g) => g.takes);

  if (loading) return <p className="text-ink-muted">Loading…</p>;
  if (failed) {
    return <p role="alert" className="text-[15px] text-accent">Your recordings couldn’t be read. Reload to try again.</p>;
  }
  if (!recordings.length) {
    return (
      <div className="rounded-[28px] bg-paper px-6 py-16 text-center">
        <p className="text-xl font-bold tracking-[-0.02em]">No recordings yet</p>
        <p className="mx-auto mt-2 max-w-sm text-[15px] leading-[22px] text-ink-muted">
          Open a song from your{" "}
          <Link href="/library" className="font-semibold text-accent">
            library
          </Link>{" "}
          and press Record. Recordings are kept in the browser you made them in.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap gap-x-1.5 gap-y-2">
          <Select aria-label="Song" value={songId} options={songOptions} onChange={pickSong} />
          <div role="group" aria-label="Show" className="flex gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  "press h-10 rounded-full bg-ink/[0.07] px-4 text-[15px] font-semibold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent dark:bg-ink/[0.11]",
                  filter === f.value && "bg-ink text-paper dark:bg-ink",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        {shown.length > 0 && (
          <p className="text-sm text-ink-muted">
            {shown.length} {shown.length === 1 ? "take" : "takes"},{" "}
            {formatBytes(shown.reduce((s, r) => s + r.bytes, 0))} on this device
          </p>
        )}
      </div>

      {!groups.length && (
        <p className="text-[15px] text-ink-muted">
          {songId !== ALL_SONGS
            ? filter === "all"
              ? "No takes of this song yet. Open it and press Record."
              : `No ${filter === "video" ? "videos" : "pinned takes"} of this song yet.`
            : filter === "video"
              ? "No videos yet. Turn on Record video in the menu beside Record."
              : "Nothing pinned yet. Pin a take to keep it for good."}
        </p>
      )}

      {groups.map((g) => {
        const song = songs.find((s) => s.id === g.songId);
        return (
          <section key={g.songId} aria-label={titleOf(g.songId)} className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="min-w-0 truncate text-xl font-bold tracking-[-0.02em]">
                {song ? (
                  <Link href={`/player/${g.songId}`} className="hover:underline">
                    {song.title}
                  </Link>
                ) : (
                  titleOf(g.songId)
                )}
                {song?.artist && <span className="ml-2 text-[15px] font-normal text-ink-muted">{song.artist}</span>}
              </h2>
              <span className="shrink-0 text-sm text-ink-muted">
                {g.takes.length} {g.takes.length === 1 ? "take" : "takes"}
              </span>
            </div>
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {g.takes.map((t) => (
                <li key={t.key} className="min-w-0">
                  <TakeTile take={t} onOpen={() => setOpenKey(t.key)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <Dialog open={open !== null} onOpenChange={(on) => !on && setOpenKey(null)}>
        {open && <TakeDialog key={open.key} meta={open} songTitle={titleOf(open.songId)} onClose={() => setOpenKey(null)} />}
      </Dialog>
    </div>
  );
}

function TakeTile({ take, onOpen }: { take: RecordingMeta; onOpen: () => void }) {
  const bars = take.barRange
    ? take.barRange.from === take.barRange.to
      ? `Bar ${take.barRange.from}`
      : `Bars ${take.barRange.from}–${take.barRange.to}`
    : null;
  const speed = take.rate !== null && take.rate !== 1 ? `${Math.round(take.rate * 100)}%` : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="press block w-full rounded-lg bg-paper p-2 text-left [--press-scale:1.02] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
    >
      <span className="relative block aspect-video overflow-hidden rounded-md bg-ink/[0.07] dark:bg-ink/[0.11]">
        {take.video ? (
          <Thumbnail takeKey={take.key} />
        ) : (
          <span className="grid h-full place-items-center text-ink-muted">
            <AudioLines aria-label="Sound only" className="h-7 w-7" strokeWidth={1.5} />
          </span>
        )}
        <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[12px] font-semibold text-white">
          {formatSec(take.sec)}
        </span>
      </span>
      <span className="block px-1.5 pb-1 pt-2">
        <span className="flex items-center gap-1.5 text-[15px] font-semibold">
          <span className="truncate">{recordingName(take)}</span>
          {take.pinned && <Pin aria-label="Pinned" className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={2.25} />}
        </span>
        <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
          {[sessionDate(take.recordedAt), bars, speed].filter(Boolean).join(" · ")}
        </span>
      </span>
    </button>
  );
}

/** Takes are read one after another: each holds its whole sound for a moment. */
let queue: Promise<unknown> = Promise.resolve();

/** A frame of the take's video, read only once it scrolls into view. */
function Thumbnail({ takeKey }: { takeKey: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let gone = false;
    let made: string | null = null;
    const seen = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      queue = queue
        .then(async () => {
          if (gone) return;
          const blob = (await loadRecording(takeKey))?.video?.blob;
          if (!blob || gone) return;
          made = URL.createObjectURL(blob);
          setUrl(made);
        })
        .catch(() => undefined);
    });
    seen.observe(el);
    return () => {
      gone = true;
      seen.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, [takeKey]);
  return (
    <video
      ref={ref}
      src={url ?? undefined}
      muted
      playsInline
      preload="metadata"
      tabIndex={-1}
      aria-hidden
      // A moment in: cameras often open on a dark frame.
      onLoadedMetadata={(e) => {
        const el = e.currentTarget;
        el.currentTime = Number.isFinite(el.duration) ? Math.min(1, el.duration / 2) : 1;
      }}
      className="h-full w-full object-cover"
    />
  );
}

function TakeDialog({ meta, songTitle, onClose }: { meta: RecordingMeta; songTitle: string; onClose: () => void }) {
  const [take, setTake] = useState<Recording | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<PlayAlongSettings>(DEFAULT_PLAY_ALONG_SETTINGS);
  const updateSettings = useCallback((patch: Partial<PlayAlongSettings>) => {
    // Read again: the player may have changed other settings in another tab.
    const next = { ...loadPlayAlongSettings(), ...patch };
    savePlayAlongSettings(next);
    setSettings(next);
  }, []);
  /** Only its source is used; see `useTakePlayer`. */
  const songRef = useRef<HTMLAudioElement | null>(null);
  const [hasSong, setHasSong] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    setSettings(loadPlayAlongSettings());
    Promise.all([loadRecording(meta.key), getBackingAudio(meta.songId)])
      .then(([rec, song]) => {
        if (cancelled) return;
        if (!rec) return setError("This take is no longer on this device.");
        if (song) {
          url = URL.createObjectURL(song);
          songRef.current = new Audio();
          songRef.current.preload = "none";
          songRef.current.src = url;
          setHasSong(true);
        }
        setTake(rec);
      })
      .catch((err) => {
        console.warn("[recordings] could not open a take", err);
        if (!cancelled) setError("This take couldn’t be opened.");
      });
    return () => {
      cancelled = true;
      songRef.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [meta.key, meta.songId]);

  const takePlayer = useTakePlayer(songRef);
  const player = useRecordingPlayer({
    recordings: useMemo(() => (take ? [take] : []), [take]),
    selected: take,
    visible: true,
    takePlayer,
    settings,
    updateSettings,
    songTitle,
    hasSong,
  });

  const change = (patch: Partial<Pick<Recording, "name" | "pinned">>) => {
    if (!take) return;
    const next = { ...take, ...patch };
    setTake(next);
    deviceRecordingStore()
      ?.save(meta.songId, meta.track, next)
      .catch((err) => {
        console.warn("[recordings] could not save a change", err);
        setTake(take);
        setError("That change couldn’t be saved on this device.");
      });
  };
  const remove = () => {
    takePlayer.stop();
    deviceRecordingStore()
      ?.remove(meta.songId, meta.track, meta.number)
      .then(onClose)
      .catch((err) => {
        console.warn("[recordings] could not delete a take", err);
        setError("This take couldn’t be deleted.");
      });
  };

  return (
    <DialogContent
      aria-describedby={undefined}
      // Escape while renaming only leaves the name box.
      onEscapeKeyDown={(e) => {
        if (document.activeElement?.matches("input:not([type=range])")) e.preventDefault();
      }}
      className="max-h-[calc(100dvh-32px)] overflow-y-auto"
    >
      <DialogHeader className="pr-12">
        <DialogTitle className="truncate">{songTitle}</DialogTitle>
        <p className="text-sm text-ink-muted">
          {sessionDate(meta.recordedAt, true)} · {formatBytes(meta.bytes)}
        </p>
      </DialogHeader>
      {(error || player.videoSaveError) && (
        <p role="alert" className="rounded-md bg-accent-wash px-4 py-2.5 text-[13px] leading-[18px] text-accent">
          {error ?? player.videoSaveError}
        </p>
      )}
      {take ? (
        <TakeCard
          take={take}
          card={player.card}
          onDelete={remove}
          onRename={(_, name) => change({ name })}
          onPin={(r) => change({ pinned: !r.pinned })}
        />
      ) : (
        !error && <p className="text-ink-muted">Loading…</p>
      )}
    </DialogContent>
  );
}

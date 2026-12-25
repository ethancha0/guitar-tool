"use client";

/** A whole session: find the good moments and save each as a clip. See docs/sessions.md. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronLeft, Loader2, Minus, Plus, Scissors, SkipBack, SkipForward } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import type { Song } from "@/features/library/types/song";
import { useAllSongs } from "@/features/library/data/songStore";
import { getBackingAudio } from "@/features/player/data/audioStore";
import { folderLibrary, useFolder } from "@/features/player/data/playAlong/folder";
import { formatBytes } from "@/features/player/data/playAlong/recordingIndex";
import { recordingKey } from "@/features/player/data/playAlong/recordingStore";
import { formatSec, MAX_NAME_LENGTH } from "@/features/player/data/playAlong/recordings";
import { followTake } from "@/features/player/data/playAlong/videoExport";
import { sessionDate } from "@/features/progress/components/ProgressChart";
import { Segments } from "@/features/progress/components/TakeViewer";
import { loadGuide, type Guide } from "@/features/studio/data/guide";
import { clock } from "@/features/studio/components/time";
import { nextClipName } from "../data/clipNames";
import { saveClip } from "../data/saveClip";
import { clipSpan, MAX_CLIP_SEC, playedStretches, sessionSec, spanOfMark, takeOf, videoFor, videoSecAt, type Span } from "../data/session";
import { openSession, runningSessions, type SessionMedia } from "../data/sessionStore";
import { useSessionPlayer } from "../data/useSessionPlayer";
import { DeleteSession } from "./DeleteSession";
import { CloseUp, Overview } from "./SessionWave";

const VIEW_SEC = 60;
const MIN_VIEW_SEC = 10;
const SKIP_SEC = 5;
const NO_SAMPLES = new Float32Array(0);

export function SessionPage() {
  const id = useSearchParams().get("id") ?? "";
  const [media, setMedia] = useState<SessionMedia | null | "gone" | "running" | "failed">(null);
  const load = useCallback(async () => {
    if ((await runningSessions()).has(id)) return setMedia("running");
    setMedia((await openSession(id)) ?? "gone");
  }, [id]);
  useEffect(() => {
    setMedia(null);
    load().catch((err) => {
      console.warn("[session] could not open", err);
      setMedia("failed");
    });
  }, [load]);
  const songs = useAllSongs();

  if (media === null || typeof media === "string" || !sessionSec(media.session)) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        {media === null ? (
          <p className="text-ink-muted">Loading…</p>
        ) : (
          <div>
            <p className="text-[17px] font-semibold">
              {media === "running" ? "This session is still recording" : media === "failed" ? "This session couldn’t be opened" : "This session isn’t here"}
            </p>
            <p className="mt-1 text-[15px] text-ink-muted">
              {media === "running" ? "Stop it in the player first." : media === "failed" ? "Reload to try again." : "It was deleted, or recorded in another browser."}
            </p>
            <Link href="/progress/recordings" className={buttonVariants({ variant: "secondary", className: "mt-4" })}>
              All recordings
            </Link>
          </div>
        )}
      </div>
    );
  }
  return <Opened media={media} song={songs.find((s) => s.id === media.session.songId)} onChanged={load} />;
}

/** The song's sound and its bar lines, each when it can be had. */
function useSong(media: SessionMedia, song: Song | undefined) {
  const { session } = media;
  const [sound, setSound] = useState<AudioBuffer | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  useEffect(() => {
    let gone = false;
    (async () => {
      const file = await getBackingAudio(session.songId);
      if (!file || gone) return;
      const decoded = await new OfflineAudioContext(1, 1, session.sampleRate).decodeAudioData(await file.arrayBuffer());
      if (!gone) setSound(decoded);
    })().catch((err) => console.warn("[session] no song under this session", err));
    return () => {
      gone = true;
    };
  }, [session.id, session.songId, session.sampleRate]);
  const tab = song?.tabData;
  useEffect(() => {
    if (!tab) return;
    let gone = false;
    loadGuide({ id: session.songId, tabData: tab }, takeOf(session, NO_SAMPLES, 0, sessionSec(session)), session.track, sessionSec(session))
      .then((g) => !gone && setGuide(g))
      .catch((err) => console.warn("[session] no bar lines", err));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, tab]);
  return { sound, guide };
}

function Opened({ media, song, onChanged }: { media: SessionMedia; song: Song | undefined; onChanged: () => Promise<void> }) {
  const router = useRouter();
  const { session, peaks, films } = media;
  const length = sessionSec(session);
  const played = useMemo(() => playedStretches(peaks), [peaks]);
  const { sound, guide } = useSong(media, song);
  const [listen, setListen] = useState<"song" | "bass">("song");
  const player = useSessionPlayer(media, sound, listen === "song");
  const { playing, positionSec, play, pause, seek } = player;
  const folder = useFolder();
  useEffect(() => folderLibrary()?.knowTitles([{ id: session.songId, title: song?.title ?? session.songTitle }]), [session, song]);

  const [picked, setPicked] = useState<Span | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [told, setTold] = useState<{ text: string; bad?: boolean } | null>(null);

  const [view, setView] = useState<Span>(() => ({ from: 0, to: Math.min(length, VIEW_SEC) }));
  const span = view.to - view.from;
  const show = useCallback(
    (from: number, size: number) => {
      const s = Math.min(length, Math.max(Math.min(MIN_VIEW_SEC, length), size));
      const at = Math.max(0, Math.min(length - s, from));
      setView((v) => (v.from === at && v.to === at + s ? v : { from: at, to: at + s }));
    },
    [length],
  );
  // The view turns the page as it plays, and goes to where someone jumped.
  useEffect(() => {
    if (positionSec < view.from - 0.01 || positionSec > view.to) show(positionSec - span * (playing ? 0.05 : 0.5), span);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionSec]);

  const pick = useCallback((s: Span) => {
    setPicked(s);
    setTold(null);
  }, []);
  const pickAndShow = (s: Span) => {
    pick(s);
    const size = Math.max(VIEW_SEC, (s.to - s.from) * 1.4);
    show((s.from + s.to - size) / 2, size);
    if (playing) pause();
    seek(s.from);
  };
  const pickMark = (m: number) => pickAndShow(spanOfMark(m, played, length));
  const jump = (way: 1 | -1) => {
    const to = way > 0 ? played.find((s) => s.from > positionSec + 0.1) : [...played].reverse().find((s) => s.from < positionSec - 1.5);
    if (to) seek(to.from);
    else if (way < 0) seek(0);
  };
  const save = async () => {
    if (!picked || saving) return;
    pause();
    setSaving(true);
    setTold(null);
    try {
      const clip = await saveClip(media, picked, name, guide);
      setName("");
      setPicked(null);
      await onChanged();
      setTold({ text: `Saved ${clip.name}.` });
    } catch (err) {
      console.warn("[session] could not save a clip", err);
      const full = (err as { name?: string } | null)?.name === "QuotaExceededError";
      setTold({ text: full ? "The disk is full, so the clip wasn’t saved." : "The clip couldn’t be saved. Try again.", bad: true });
    } finally {
      setSaving(false);
    }
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("[role=dialog]")) return;
    if ((e.target as Element | null)?.closest("input, button, a")) return;
    const key = e.key.toLowerCase();
    if (key === " ") (playing ? pause : play)();
    else if (key === "arrowleft") seek(positionSec - SKIP_SEC);
    else if (key === "arrowright") seek(positionSec + SKIP_SEC);
    else if (e.repeat) return;
    else if (key === "i") pick(clipSpan(positionSec, picked && picked.to > positionSec ? picked.to : positionSec + 30, length));
    else if (key === "o") pick(clipSpan(picked && picked.from < positionSec ? picked.from : positionSec - 30, positionSec, length));
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const playedSec = played.reduce((s, x) => s + x.to - x.from, 0);
  const shared = { peaks, length, played, marks: session.marks, clips: session.clips, picked, positionSec };
  const where = folder.status === "ready" ? `your ${folder.name} folder` : "Recordings";

  return (
    <div className="flex h-full flex-col gap-3.5 overflow-y-auto bg-ground px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-[calc(env(safe-area-inset-top)+12px)] md:px-5">
      <header className="flex items-center gap-3">
        <Link href="/progress/recordings" aria-label="All recordings" className={buttonVariants({ variant: "secondary", size: "icon" })}>
          <ChevronLeft className="h-6 w-6" strokeWidth={2} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold leading-[26px] tracking-[-0.01em]">Session, {sessionDate(session.startedAt, true)}</h1>
          <p className="truncate text-sm leading-5 text-ink-muted">
            {[song?.title ?? session.songTitle, formatSec(length), `${formatSec(playedSec)} of playing`, formatBytes(session.bytes)].join(" · ")}
          </p>
        </div>
        <DeleteSession session={session} onBefore={pause} onDeleted={() => router.push("/progress/recordings")} />
      </header>

      <div className="flex flex-col gap-3.5 md:min-h-0 md:flex-1 md:flex-row">
        <div className="flex min-w-0 flex-col gap-3.5 md:min-h-0 md:flex-1">
          {session.videos.length > 0 && <Film media={media} films={films} sec={positionSec} playing={playing} />}
          <section aria-label="Session" className="rounded-lg bg-paper px-3.5 pb-3.5 pt-3.5 md:px-[18px]">
            <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button size="icon" aria-label={playing ? "Pause" : "Play"} onClick={() => (playing ? pause() : play())} className="h-12 w-12">
                <PlayPauseSymbol playing={playing} />
              </Button>
              <p className="min-w-[118px] text-[15px] tabular-nums">
                <span className="font-semibold">{clock(positionSec)}</span> <span className="text-ink-muted">of {formatSec(length)}</span>
              </p>
              <div className="flex gap-1.5">
                <Button variant="secondary" size="iconSm" aria-label="Back to where you last started playing" title="Previous stretch of playing" onClick={() => jump(-1)}>
                  <SkipBack className="h-4 w-4 fill-current" strokeWidth={1.75} />
                </Button>
                <Button variant="secondary" size="iconSm" aria-label="On to where you next play" title="Next stretch of playing" onClick={() => jump(1)}>
                  <SkipForward className="h-4 w-4 fill-current" strokeWidth={1.75} />
                </Button>
              </div>
              {sound && (
                <div className="md:ml-auto">
                  <Segments
                    label="What you hear"
                    value={listen}
                    options={[
                      { value: "song", label: "Song and bass" },
                      { value: "bass", label: "Bass only" },
                    ]}
                    onChange={setListen}
                  />
                </div>
              )}
            </div>
            <Overview {...shared} view={view} onGo={seek} onMark={pickMark} />
            <div className="mt-3">
              <CloseUp {...shared} view={view} bars={guide?.bars ?? NO_BARS} onView={(v) => show(v.from, v.to - v.from)} onGo={seek} onPick={pick} />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-3">
              <p className="text-[13px] leading-[18px] text-ink-muted">
                <span className="md:hidden">Drag across the large wave to pick a part.</span>
                <span className="hidden md:inline">
                  Drag across the large wave to pick a part. Dark is where you played{session.marks.length ? ", red is what you marked" : ""}.
                </span>
              </p>
              <div className="flex shrink-0">
                <Button variant="ghost" size="icon" aria-label="Zoom out" disabled={span >= length - 0.01} onClick={() => show(positionSec - span, span * 2)}>
                  <Minus className="h-5 w-5" strokeWidth={2} />
                </Button>
                <Button variant="ghost" size="icon" aria-label="Zoom in" disabled={span <= MIN_VIEW_SEC + 0.01} onClick={() => show(positionSec - span / 4, span / 2)}>
                  <Plus className="h-5 w-5" strokeWidth={2} />
                </Button>
              </div>
            </div>
          </section>
        </div>

        <aside aria-label="Clips" className="flex flex-col gap-6 rounded-lg bg-paper p-[18px] md:min-h-0 md:w-[340px] md:shrink-0 md:overflow-y-auto">
          <section aria-label="New clip">
            <h2 className="text-[17px] font-semibold leading-6">New clip</h2>
            {picked ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <p className="mt-0.5 text-sm leading-5 text-ink-muted">
                  {clock(picked.from)} to {clock(picked.to)}, {clock(picked.to - picked.from)} long
                  {picked.to - picked.from >= MAX_CLIP_SEC - 0.01 ? ". Clips are 10 minutes at most." : ""}
                </p>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={MAX_NAME_LENGTH}
                  placeholder={nextClipName(session.clips)}
                  aria-label="Name of the clip"
                  className="mt-3 h-11 w-full"
                />
                <div className="mt-2.5 flex gap-2">
                  <Button type="button" variant="secondary" className="flex-1" onClick={() => play(picked.from, picked.to)}>
                    Hear it
                  </Button>
                  <Button type="submit" className="flex-1" disabled={saving}>
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Save clip
                  </Button>
                </div>
              </form>
            ) : (
              <p className="mt-0.5 text-sm leading-5 text-ink-muted">Drag across the large wave{session.marks.length ? ", or press a moment you marked" : ""}.</p>
            )}
            {told && (
              <p role={told.bad ? "alert" : "status"} className={told.bad ? "mt-2.5 text-sm leading-5 text-accent" : "mt-2.5 flex items-center gap-1.5 text-sm font-semibold leading-5"}>
                {!told.bad && <Check aria-hidden className="h-4 w-4" strokeWidth={2.5} />}
                {told.text}
              </p>
            )}
          </section>

          {session.marks.length > 0 && (
            <section aria-label="Moments you marked">
              <h2 className="text-[17px] font-semibold leading-6">You marked</h2>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {session.marks.map((m) => (
                  <li key={m}>
                    <Button variant="secondary" size="sm" onClick={() => pickMark(m)} aria-label={`Pick what you played before ${formatSec(m)}`}>
                      <span aria-hidden className="h-2 w-2 rotate-45 rounded-[1px] bg-accent" />
                      {formatSec(m)}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Saved clips">
            <h2 className="text-[17px] font-semibold leading-6">Saved clips</h2>
            {session.clips.length ? (
              <>
                <ul className="mt-1">
                  {session.clips.map((c) => (
                    <li key={c.recordedAt} className="flex min-h-14 items-center justify-between gap-2 border-b border-rule last:border-b-0">
                      <button
                        type="button"
                        onClick={() => pickAndShow({ from: c.from, to: c.to })}
                        className="min-w-0 rounded-sm text-left focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
                      >
                        <span className="block truncate text-[15px] font-semibold leading-5">{c.name}</span>
                        <span className="block text-[13px] leading-[18px] text-ink-muted">
                          {formatSec(c.from)}, {formatSec(c.to - c.from)} long
                        </span>
                      </button>
                      <Link
                        href={`/progress/recordings/edit?take=${encodeURIComponent(recordingKey(session.songId, session.track, c.number))}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                        aria-label={`Edit ${c.name}`}
                      >
                        <Scissors className="h-4 w-4" strokeWidth={2.25} />
                        Edit
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[13px] leading-[18px] text-ink-muted">
                  They are in {where}, on their own. When you have what you want, delete the session to free {formatBytes(session.bytes)}.
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-sm leading-5 text-ink-muted">None yet. Each one is saved to {where} and stays when you delete the session.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

const NO_BARS: Guide["bars"] = [];

/** The camera's picture at this moment of the session. */
function Film({ media, films, sec, playing }: { media: SessionMedia; films: ReadonlyMap<number, Blob>; sec: number; playing: boolean }) {
  const { session } = media;
  const ref = useRef<HTMLVideoElement>(null);
  const v = videoFor(session, { from: sec, to: sec + 0.5 });
  const film = v ? films.get(v.stream) : undefined;
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!film) return setUrl(undefined);
    const made = URL.createObjectURL(film);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [film]);
  useEffect(() => {
    // Where its first frame is, by the clocks as they were here.
    if (ref.current && url && v) followTake(ref.current, { startSec: sec - videoSecAt(session, v, sec) }, sec, playing);
  }, [url, v, session, sec, playing]);
  return (
    <div className="relative grid min-h-[200px] place-items-center overflow-hidden rounded-lg bg-black max-md:aspect-video md:min-h-0 md:flex-1">
      {url ? (
        <video ref={ref} src={url} muted playsInline preload="auto" aria-label="Video of the session" className="absolute inset-0 h-full w-full object-contain" />
      ) : (
        <p className="text-sm text-white/70">The camera was off here.</p>
      )}
    </div>
  );
}

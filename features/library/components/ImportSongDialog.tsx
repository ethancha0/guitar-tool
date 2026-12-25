"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
  type ReactElement,
} from "react";
import { useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "motion/react";
import { Check, ExternalLink, Loader2, Plus, Search, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";
import {
  addImportedSong,
  getAudioSync,
  setPreferredTrackIndex,
  type ImportedSong,
} from "../data/songStore";
import {
  getSongAwaitingTab,
  replaceSongTab,
  setSongAwaitingTab,
  type SongAwaitingTab,
} from "../data/replaceTab";
import { uploadSongToAccount } from "../data/supabaseSongStore";
import { bytesToBase64 } from "../data/tabFile";
import {
  deleteBackingAudio,
  putBackingAudio,
} from "@/features/player/data/audioStore";
import { useAccount } from "@/lib/supabase/useAccount";
import { SignInButton } from "@/components/auth/SignInButton";
import { queueAlignment } from "@/features/player/data/alignmentQueue";
import { Select } from "@/components/ui/Select";
import type { YouTubeSearchResult } from "@/lib/youtube/types";
import { pickBassTrack, songsterrPageFor } from "@/lib/songsterr/api";
import {
  downloadTab,
  findSongs,
  isUnreachable,
  lookUpSong,
  type SongsterrTab,
} from "@/lib/songsterr/client";
import { readHandoff } from "@/lib/songsterr/handoff";
import { tabProblems } from "@/lib/songsterr/problems";
import type {
  SongsterrSong,
  SongsterrSource,
  SongsterrTrack,
} from "@/lib/songsterr/types";
import { songNameFromLink, type SongsterrRef } from "@/lib/songsterr/url";
import { tuningLabel } from "@/lib/songsterr/tuning";
import { readScoreTempo } from "@/features/player/data/trackSynth";
import type { Song } from "../types/song";
import { formatDuration } from "./formatDuration";
import { SongsterrBookmark } from "./SongsterrBookmark";

const overlayVariants = {
  hidden: { opacity: 0 },
  show: { opacity: 1 },
};

const modalVariants = {
  hidden: { opacity: 0, y: 24, scale: 0.94 },
  show: { opacity: 1, y: 0, scale: 1 },
};

type ImportStage = "compose" | "generating" | "success";

/** What a song is given for an artist when nothing says who it is. */
const NO_ARTIST = "Imported";

const TAB_EXTENSIONS = [
  ".gp",
  ".gp3",
  ".gp4",
  ".gp5",
  ".gp6",
  ".gp7",
  ".gp8",
  ".gpx",
  ".ptb",
];
const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".webm", ".flac", ".wav"];

function hasAllowedExtension(name: string, allowed: string[]): boolean {
  const lower = name.toLowerCase();
  return allowed.some((ext) => lower.endsWith(ext));
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "song"
  );
}

/** A bare id or anything on songsterr.com is a direct lookup, not a search. */
function looksLikeSongsterrLink(value: string): boolean {
  const raw = value.trim();
  return /songsterr\.com/i.test(raw) || /^\d+$/.test(raw);
}

/** Songsterr's own three levels: it rates tabs 1-8, and calls 1-2 easy and 6-8 hard. */
function difficultyFromSongsterr(
  value?: number,
): Song["difficulty"] | undefined {
  if (value === undefined) return undefined;
  if (value <= 2) return "beginner";
  if (value <= 5) return "intermediate";
  return "advanced";
}

function titleFromFileName(name: string): string {
  return name
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim();
}

function decodeHtmlEntities(value: string): string {
  if (typeof document === "undefined") return value;
  const textarea = document.createElement("textarea");
  textarea.innerHTML = value;
  return textarea.value;
}

function fileNameFromContentDisposition(value: string | null): string | null {
  if (!value) return null;
  const utf8 = value.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8?.[1]) return decodeURIComponent(utf8[1]);
  const quoted = value.match(/filename="([^"]+)"/i);
  if (quoted?.[1]) return quoted[1];
  const plain = value.match(/filename=([^;]+)/i);
  return plain?.[1]?.trim() ?? null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/** Why a save failed, in brackets, or nothing when that isn't known. */
function saveErrorReason(err: unknown): string {
  // Supabase rejects with plain objects as well as Errors.
  const message =
    err && typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : "";
  return message ? ` (${message.replace(/\.$/, "")})` : "";
}

function isQuotaExceededError(err: unknown): boolean {
  return err instanceof DOMException && err.name === "QuotaExceededError";
}

/** Best-effort read of an audio file's duration; falls back to 0 on failure. */
function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = "metadata";
    let settled = false;
    const done = (value: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(value);
    };
    audio.onloadedmetadata = () =>
      done(Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0);
    audio.onerror = () => done(0);
    // Some codecs never fire metadata events in every browser; don't hang import.
    setTimeout(() => done(0), 5000);
    audio.src = url;
  });
}

interface SourceSectionProps {
  title: string;
  /** File types, shown until something is chosen. */
  hint: string;
  accept: string;
  multiple?: boolean;
  files: File[];
  onFiles: (files: File[]) => void;
  allowed: string[];
  /** Flags this half as the remaining blocker once the other is done. */
  needed?: boolean;
  busy?: boolean;
  children: React.ReactNode;
}

/**
 * One half of an import (the tab, or the recording): search for it, choose a
 * file, or drop a file anywhere on the section.
 */
function SourceSection({
  title,
  hint,
  accept,
  multiple,
  files,
  onFiles,
  allowed,
  needed,
  busy,
  children,
}: SourceSectionProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function acceptFiles(list: FileList | null) {
    if (!list) return;
    const next = Array.from(list).filter((f) =>
      hasAllowedExtension(f.name, allowed),
    );
    if (next.length) onFiles(multiple ? next : next.slice(0, 1));
  }

  return (
    <section
      aria-label={title}
      onDragOver={(e: DragEvent) => {
        // The Songsterr bookmark is dragged out of here, and is not a file.
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e: DragEvent) => {
        // Moving onto a child also fires this; only leaving counts.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(e: DragEvent) => {
        e.preventDefault();
        setDragging(false);
        acceptFiles(e.dataTransfer.files);
      }}
      className={cn(
        "-mx-3 flex flex-col gap-2 rounded-lg p-3 transition-colors",
        dragging && "bg-accent-wash",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[17px] font-semibold tracking-[-0.015em]">
          {title}
        </h3>
        <Button
          type="button"
          variant="plain"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="-mr-2"
        >
          {files.length > 0 ? "Choose another file" : "Choose a file"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={busy}
          aria-label={`${title} file`}
          className="hidden"
          onChange={(e) => acceptFiles(e.target.files)}
        />
      </div>

      {children}

      {busy ? (
        <p className="flex items-center gap-2 text-[13px] text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Downloading…
        </p>
      ) : files.length > 0 ? (
        <ul className="text-[13px] leading-5">
          {files.map((f) => (
            <li key={f.name} className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0 text-accent" />
              <span className="truncate">{f.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p
          className={cn(
            "text-[13px] leading-5 text-ink-muted",
            needed && "text-accent",
          )}
        >
          {needed ? "Still needed. " : "Or drop a file here: "}
          {hint}
        </p>
      )}
    </section>
  );
}

const RESULT_LIST =
  "max-h-[188px] overflow-y-auto rounded-lg border border-rule";
const RESULT_ROW =
  "press press-row flex min-h-[60px] w-full items-center gap-3.5 border-b border-rule px-3.5 py-2 text-left last:border-b-0 hover:bg-fill/60 focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-accent";

function SearchSkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div className={RESULT_LIST} aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <motion.div
          key={index}
          className="px-3.5 py-3"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: "easeOut", delay: index * 0.04 }}
        >
          <motion.div
            className="h-3.5 w-3/4 rounded-full bg-fill"
            animate={{ opacity: [0.35, 0.8, 0.35] }}
            transition={{ duration: 1.05, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            className="mt-2 h-2.5 w-1/2 rounded-full bg-fill"
            animate={{ opacity: [0.25, 0.65, 0.25] }}
            transition={{
              duration: 1.05,
              repeat: Infinity,
              ease: "easeInOut",
              delay: 0.08,
            }}
          />
        </motion.div>
      ))}
    </div>
  );
}

function SearchField({
  label,
  placeholder,
  value,
  onChange,
  onSubmit,
  loading,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  loading: boolean;
}) {
  return (
    <div className="flex gap-2">
      <div className="relative min-w-0 flex-1">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-muted"
        />
        <Input
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
          }}
          className="pl-[42px]"
          placeholder={placeholder}
        />
      </div>
      <Button
        type="button"
        variant="secondary"
        onClick={onSubmit}
        disabled={loading || !value.trim()}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        Search
      </Button>
    </div>
  );
}

function ResultText({
  title,
  detail,
  selected,
}: {
  title: string;
  detail: string;
  selected?: boolean;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span
        className={cn(
          "block truncate text-[15px] leading-5",
          selected && "font-semibold",
        )}
      >
        {title}
      </span>
      <span className="block truncate text-[13px] leading-[18px] text-ink-muted">
        {detail}
      </span>
    </span>
  );
}

function SourceLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-fill hover:text-ink focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
    >
      <ExternalLink className="h-[18px] w-[18px]" strokeWidth={1.75} />
    </a>
  );
}

function GeneratingState({ title }: { title: string }) {
  return (
    <motion.div
      key="generating"
      className="flex min-h-[360px] flex-col items-center justify-center gap-5 text-center"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
    >
      <div className="flex h-14 items-end justify-center gap-1.5">
        {[0, 1, 2, 3].map((i) => (
          <motion.span
            key={i}
            className="w-1.5 rounded-full bg-accent"
            animate={{ height: ["35%", "100%", "45%"] }}
            transition={{
              duration: 0.72,
              repeat: Infinity,
              ease: "easeInOut",
              delay: i * 0.08,
            }}
          />
        ))}
      </div>
      <div className="space-y-1">
        <p className="text-2xl font-bold tracking-[-0.026em]">{title}</p>
        <p className="text-[15px] text-ink-muted">
          Saving the tab and lining it up with the recording.
        </p>
      </div>
    </motion.div>
  );
}

function SuccessState() {
  return (
    <motion.div
      key="success"
      className="flex min-h-[360px] flex-col items-center justify-center gap-5 text-center"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
    >
      <motion.div
        className="grid h-16 w-16 place-items-center rounded-full bg-ink text-paper"
        initial={{ scale: 0.88 }}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 360, damping: 22 }}
      >
        <motion.svg
          viewBox="0 0 24 24"
          className="h-8 w-8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <motion.path
            d="M20 6 9 17l-5-5"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.28, ease: "easeOut", delay: 0.05 }}
          />
        </motion.svg>
      </motion.div>
      <div className="space-y-1">
        <p className="text-2xl font-bold tracking-[-0.026em]">Ready</p>
        <p className="text-[15px] text-ink-muted">Opening the player.</p>
      </div>
    </motion.div>
  );
}

interface ImportSongDialogProps {
  /** A song that needs another tab. The dialog then looks for one, and adds nothing. */
  replaces?: SongAwaitingTab & { artist: string };
  /** What opens the dialog. The library's own button by default. */
  trigger?: ReactElement;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Tells a late answer from the latest. `start` is called for each request of one kind,
 * and returns whether nothing newer was started, or everything called off, since.
 */
function useLatest() {
  const count = useRef(0);
  const [latest] = useState(() => ({
    start() {
      const id = ++count.current;
      return () => count.current === id;
    },
    callOff() {
      count.current += 1;
    },
  }));
  return latest;
}

export function ImportSongDialog({ replaces, trigger, onOpenChange }: ImportSongDialogProps) {
  const account = useAccount();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<ImportStage>("compose");
  const [tabFiles, setTabFiles] = useState<File[]>([]);
  const [audioFiles, setAudioFiles] = useState<File[]>([]);
  const [youtubeQuery, setYoutubeQuery] = useState("");
  const [youtubeResults, setYoutubeResults] = useState<YouTubeSearchResult[]>(
    [],
  );
  const [selectedYoutube, setSelectedYoutube] =
    useState<YouTubeSearchResult | null>(null);
  const [youtubeSearching, setYoutubeSearching] = useState(false);
  const [youtubeDownloadingId, setYoutubeDownloadingId] = useState<
    string | null
  >(null);
  const [youtubeError, setYoutubeError] = useState<string | null>(null);
  const [songsterrQuery, setSongsterrQuery] = useState("");
  const [songsterrResults, setSongsterrResults] = useState<SongsterrSong[]>([]);
  const [songsterrSong, setSongsterrSong] = useState<SongsterrSong | null>(
    null,
  );
  const [songsterrTrackIndex, setSongsterrTrackIndex] = useState<number | null>(
    null,
  );
  const [songsterrLoading, setSongsterrLoading] = useState(false);
  const [songsterrError, setSongsterrError] = useState<string | null>(null);
  /** The page to open on Songsterr when it couldn't be asked from here. */
  const [songsterrPage, setSongsterrPage] = useState<string | null>(null);
  const [tabDownloading, setTabDownloading] = useState(false);
  const [tabError, setTabError] = useState<string | null>(null);
  const [songsterrTab, setSongsterrTab] = useState<SongsterrTab | null>(null);
  /** The song that gets the tab, when it isn't for a new one. */
  const [target, setTarget] = useState<SongAwaitingTab | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const songsterrQuestion = useLatest();
  const songsterrDownload = useLatest();
  const youtubeSearch = useLatest();
  const youtubeDownload = useLatest();

  const ready =
    tabFiles.length > 0 && (target !== null || audioFiles.length > 0) && !tabDownloading;
  const songsterrTrack: SongsterrTrack | null =
    songsterrSong?.tracks.find(
      (track) => track.index === songsterrTrackIndex,
    ) ?? null;
  const problems =
    songsterrSong && songsterrTab
      ? tabProblems(songsterrTab.warnings, songsterrSong.tracks, songsterrTrackIndex)
      : null;
  const tabComplaint = tabError ?? problems?.missing;

  function reset() {
    setTabFiles([]);
    setAudioFiles([]);
    setYoutubeQuery("");
    setYoutubeResults([]);
    setSelectedYoutube(null);
    setYoutubeSearching(false);
    setYoutubeDownloadingId(null);
    setYoutubeError(null);
    setSongsterrQuery("");
    setSongsterrResults([]);
    setSongsterrSong(null);
    setSongsterrTrackIndex(null);
    setSongsterrLoading(false);
    setSongsterrError(null);
    setSongsterrPage(null);
    setTabDownloading(false);
    setTabError(null);
    setSongsterrTab(null);
    songsterrQuestion.callOff();
    songsterrDownload.callOff();
    youtubeSearch.callOff();
    youtubeDownload.callOff();
    setTarget(null);
    setBusy(false);
    setError(null);
    setStage("compose");
  }

  /** Back to the form with everything still chosen, so it can be retried. */
  function failImport(message: string) {
    setBusy(false);
    setStage("compose");
    setError(message);
  }

  /** The picked part's place in the file, which lacks any that didn't download. */
  function pickedFileTrack(): number | undefined {
    const index = songsterrTab?.partIds.indexOf(songsterrTrackIndex ?? -1) ?? -1;
    return index >= 0 ? index : undefined;
  }

  function pickedSource(): SongsterrSource | undefined {
    if (!songsterrSong) return undefined;
    return {
      songId: songsterrSong.songId,
      revisionId: songsterrSong.revisionId,
      trackIndex: songsterrTrack?.index,
      trackName: songsterrTrack?.name,
      title: songsterrSong.title,
      artist: songsterrSong.artist,
      tuning: songsterrTrack?.tuning,
      url: songsterrSong.url,
    };
  }

  async function handleReplace(song: SongAwaitingTab) {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setStage("generating");

    try {
      await replaceSongTab(song.id, {
        file: tabFiles[0],
        track: pickedFileTrack(),
        source: pickedSource(),
      });
    } catch (err) {
      console.error("[ImportSongDialog] could not replace the tab", err);
      failImport(
        `The new tab could not be saved${saveErrorReason(err)}. The song still has its old one, and you can try again.`,
      );
      return;
    }
    setSongAwaitingTab(null);
    setOpen(false);
    onOpenChange?.(false);
    reset();
    if (!replaces) router.push(`/player/${song.id}`);
  }

  async function handleFinish() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setStage("generating");

    try {
      const tabFile = tabFiles[0];
      const [durationSec, tabBytes] = await Promise.all([
        readAudioDuration(audioFiles[0]),
        tabFile.arrayBuffer().then((buf) => new Uint8Array(buf)),
      ]);
      // The tab's own tempo, so the library shows it instead of a placeholder.
      const bpm = (await readScoreTempo(tabBytes)) ?? 120;
      const tabData = bytesToBase64(tabBytes);
      // Songsterr's catalogue metadata beats a YouTube uploader's video title.
      const title =
        songsterrSong?.title ||
        (selectedYoutube && decodeHtmlEntities(selectedYoutube.title)) ||
        titleFromFileName(tabFile.name) ||
        "Imported song";
      const id = `${slugify(title)}-${Date.now().toString(36)}`;

      // Audio can be several MB, so it goes to IndexedDB rather than localStorage.
      try {
        await putBackingAudio(id, audioFiles[0]);
      } catch (err) {
        if (isQuotaExceededError(err)) {
          failImport(
            "That audio file is too large to store on this device. Try a shorter YouTube result or import a smaller local audio file.",
          );
          return;
        }
        throw err;
      }

      const song: ImportedSong = {
        id,
        title,
        artist:
          songsterrSong?.artist ||
          (selectedYoutube
            ? decodeHtmlEntities(selectedYoutube.channelTitle)
            : NO_ARTIST),
        durationSec: durationSec || selectedYoutube?.durationSec || 0,
        bpm,
        difficulty:
          difficultyFromSongsterr(songsterrTrack?.difficulty) ?? "intermediate",
        hasAudio: true,
        hasTab: true,
        tabData,
        createdAt: Date.now(),
        tabFileName: tabFile.name,
        audioFileNames: audioFiles.map((f) => f.name),
        youtubeSource: selectedYoutube ?? undefined,
        songsterrSource: pickedSource(),
      };

      // The song joins the library only once the account has it. `null` means
      // this build has no accounts, and then the browser is where songs live.
      let uploaded: ImportedSong | null;
      try {
        uploaded = await uploadSongToAccount({
          song,
          tabFile,
          audioFile: audioFiles[0],
        });
      } catch (err) {
        console.error("[ImportSongDialog] upload failed", err);
        await deleteBackingAudio(id).catch(() => undefined);
        failImport(
          `The song could not be saved to your account${saveErrorReason(err)}. Your files are still here, so you can try again.`,
        );
        return;
      }
      const savedSong = uploaded ?? song;
      addImportedSong(savedSong);

      const fileTrack = pickedFileTrack();
      if (fileTrack !== undefined) setPreferredTrackIndex(savedSong.id, fileTrack);

      // Deliberately not awaited: DTW takes tens of seconds to minutes. The
      // player opens behind an alignment overlay and becomes playable when the
      // job writes the real mapping.
      void queueAlignment({
        songId: savedSong.id,
        gpBytes: tabBytes,
        audioBlob: audioFiles[0],
        audioDurationSec:
          durationSec || selectedYoutube?.durationSec || undefined,
      });

      setStage("success");
      await wait(520);
      setOpen(false);
      reset();
      router.push(`/player/${savedSong.id}`);
    } catch (err) {
      failImport(
        isQuotaExceededError(err)
          ? "That tab file is too large to store locally."
          : "Could not import that song. Check the file and try again.",
      );
    }
  }

  /** A song was found: pick its bass part, and get the tab and the recordings. */
  function startSong(song: SongsterrSong, ref: SongsterrRef, hasRecording = target !== null) {
    setSongsterrSong(song);
    setSongsterrTrackIndex(pickBassTrack(song, ref)?.index ?? null);
    if (!hasRecording) startYoutubeSearch(`${song.artist} ${song.title}`);
    void downloadSongsterrTab(song);
  }

  /** Looks for another tab for a song that is in the library already. */
  function startReplacing({ id, title, artist }: NonNullable<typeof replaces>) {
    setTarget({ id, title });
    setSongAwaitingTab({ id, title });
    const query = artist && artist !== NO_ARTIST ? `${artist} ${title}` : title;
    setSongsterrQuery(query);
    searchSongsterr(query, true);
  }

  function addAsNewSong() {
    setTarget(null);
    setSongAwaitingTab(null);
    if (songsterrSong) startYoutubeSearch(`${songsterrSong.artist} ${songsterrSong.title}`);
  }

  function startYoutubeSearch(query: string) {
    if (!query) return;
    setYoutubeQuery(query);
    void runYoutubeSearch(query);
  }

  async function downloadSongsterrTab(song: SongsterrSong) {
    // Two tabs of one song share its id, so that doesn't tell their downloads apart.
    const isLatest = songsterrDownload.start();
    setTabDownloading(true);
    setTabError(null);
    setTabFiles([]);
    setSongsterrTab(null);

    try {
      const tab = await downloadTab(song);
      if (!isLatest()) return;
      setTabFiles([
        // Copied: as typed, the bytes could be shared memory, which a File can't take.
        new File([new Uint8Array(tab.data)], tab.fileName, { type: "application/gp" }),
      ]);
      setSongsterrTab(tab);
    } catch (err) {
      if (!isLatest()) return;
      setTabError(errorText(err, "Songsterr tab download failed."));
    }
    setTabDownloading(false);
  }

  /**
   * Puts one question to Songsterr. `page` is where the player can go on its own site
   * when it can't be asked from here.
   */
  async function askSongsterr<T>(
    page: string,
    question: () => Promise<T>,
    onAnswer: (answer: T) => void,
    onFail?: () => void,
  ) {
    const isLatest = songsterrQuestion.start();
    setSongsterrLoading(true);
    setSongsterrError(null);
    setSongsterrPage(null);

    let finish: () => void;
    try {
      const answer = await question();
      finish = () => onAnswer(answer);
    } catch (err) {
      finish = () => {
        setSongsterrError(errorText(err, "Songsterr lookup failed."));
        if (isUnreachable(err)) setSongsterrPage(page);
        onFail?.();
      };
    }
    // Meanwhile the dialog was closed, or the bookmark brought a song.
    if (!isLatest()) return;
    setSongsterrLoading(false);
    finish();
  }

  /** Looks up a link, or a song picked from the results. `name` is what is known of it. */
  function lookUpSongsterr(input: string, page: string, name: string) {
    void askSongsterr(
      page,
      () => lookUpSong(input),
      ({ song, ref }) => {
        setSongsterrResults([]);
        startSong(song, ref);
      },
      () => findRecordingAnyway(name),
    );
  }

  /** Songsterr didn't answer, but finding the recording doesn't need it. */
  function findRecordingAnyway(query: string, hasRecording = target !== null) {
    if (hasRecording || audioFiles.length || youtubeDownloadingId) return;
    startYoutubeSearch(query);
  }

  function handleSongsterrLookup() {
    const q = songsterrQuery.trim();
    if (!q || songsterrLoading) return;
    setSongsterrResults([]);
    if (looksLikeSongsterrLink(q)) lookUpSongsterr(q, songsterrPageFor(q), songNameFromLink(q));
    else searchSongsterr(q);
  }

  function searchSongsterr(q: string, hasRecording = target !== null) {
    void askSongsterr(
      songsterrPageFor(q),
      () => findSongs(q),
      (results) => {
        setSongsterrSong(null);
        setSongsterrTrackIndex(null);
        setSongsterrResults(results);
        if (!results.length) setSongsterrError("No Songsterr results found.");
      },
      () => findRecordingAnyway(q, hasRecording),
    );
  }

  function handleSongsterrPick(song: SongsterrSong) {
    if (songsterrLoading) return;
    lookUpSongsterr(String(song.songId), song.url, `${song.artist} ${song.title}`);
  }

  /** Opens the song that the Songsterr bookmark put in the page's address. */
  const receiveHandoff = useEffectEvent(() => {
    if (stage !== "compose") return;
    let handedOver: ReturnType<typeof readHandoff> = null;
    let problem: string | null = null;
    try {
      handedOver = readHandoff(window.location.hash);
    } catch (err) {
      problem = errorText(err, "That Songsterr link could not be read.");
    }
    if (!handedOver && !problem) return;

    // Taken out of the address, or a reload would open it again. The state is Next's own:
    // without it, Back does nothing.
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", pathname + search);
    reset();
    setOpen(true);
    setSongsterrError(problem);
    const awaiting = getSongAwaitingTab();
    setTarget(awaiting);
    if (handedOver) startSong(handedOver.song, handedOver.ref, awaiting !== null);
  });

  const canImport = account.status === "signed-in" || account.status === "unconfigured";
  useEffect(() => {
    // The bookmark opens the library, so only the library's dialog answers it.
    if (!canImport || replaces) return;
    const listener = () => receiveHandoff();
    listener();
    // Fires when the bookmark is used again and the library is still open.
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, [canImport, replaces]);

  async function handleYoutubeSearch() {
    await runYoutubeSearch(youtubeQuery);
  }

  async function runYoutubeSearch(query: string) {
    const q = query.trim();
    if (!q) return;
    const isLatest = youtubeSearch.start();
    setYoutubeSearching(true);
    setYoutubeError(null);
    setSelectedYoutube(null);

    try {
      const response = await fetch(
        `/api/youtube/search?q=${encodeURIComponent(q)}`,
      );
      const body = (await response.json()) as {
        results?: YouTubeSearchResult[];
        error?: string;
      };
      if (!isLatest()) return;
      if (!response.ok) {
        throw new Error(body.error ?? "YouTube search failed.");
      }
      setYoutubeResults(body.results ?? []);
      if (!body.results?.length) {
        setYoutubeError("No YouTube results found.");
      }
    } catch (err) {
      if (!isLatest()) return;
      setYoutubeResults([]);
      setYoutubeError(
        err instanceof Error ? err.message : "YouTube search failed.",
      );
    }
    setYoutubeSearching(false);
  }

  async function handleYoutubeSelect(result: YouTubeSearchResult) {
    if (youtubeDownloadingId) return;
    const isLatest = youtubeDownload.start();
    setSelectedYoutube(result);
    setYoutubeError(null);
    setYoutubeDownloadingId(result.videoId);
    setAudioFiles([]);

    try {
      const response = await fetch("/api/youtube/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId: result.videoId }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
          details?: string;
        } | null;
        throw new Error(
          body?.error ?? `Download failed with ${response.status}.`,
        );
      }

      const blob = await response.blob();
      // Meanwhile the dialog was closed, or a file was dropped in.
      if (!isLatest()) return;
      const fileName =
        fileNameFromContentDisposition(
          response.headers.get("Content-Disposition"),
        ) ?? `${result.videoId}.m4a`;
      setAudioFiles([
        new File([blob], fileName, {
          type:
            blob.type || response.headers.get("Content-Type") || "audio/mp4",
        }),
      ]);
    } catch (err) {
      if (!isLatest()) return;
      setYoutubeError(
        err instanceof Error ? err.message : "YouTube audio download failed.",
      );
    }
    setYoutubeDownloadingId(null);
  }

  // Not while the dialog is open: a session that ends mid-import should not
  // throw away the files already chosen.
  if (account.status === "signed-out" && !open && !replaces) {
    return <SignInButton>Sign in to import</SignInButton>;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && stage !== "compose") return;
        setOpen(next);
        onOpenChange?.(next);
        if (next && replaces) startReplacing(replaces);
        if (!next) {
          if (target) setSongAwaitingTab(null);
          reset();
        }
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button disabled={account.status === "loading"}>
            <Plus className="h-[18px] w-[18px]" />
            Import song
          </Button>
        )}
      </DialogTrigger>

      <AnimatePresence>
        {open && (
          <DialogPortal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-50 bg-black/25"
                variants={overlayVariants}
                initial="hidden"
                animate="show"
                exit="hidden"
                transition={{ duration: 0.18, ease: "easeOut" }}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content asChild forceMount>
              <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4 focus:outline-none">
                <motion.div
                  className="glass glass-thick pointer-events-auto flex max-h-[92dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-xl"
                  variants={modalVariants}
                  initial="hidden"
                  animate="show"
                  exit="hidden"
                  transition={{ type: "spring", duration: 0.45, bounce: 0.2 }}
                >
                  {stage === "compose" && (
                    <DialogPrimitive.Close
                      className={buttonVariants({
                        variant: "secondary",
                        size: "icon",
                        className: "!absolute right-5 top-5 z-10",
                      })}
                      aria-label="Close"
                    >
                      <X className="h-5 w-5" strokeWidth={2} />
                    </DialogPrimitive.Close>
                  )}

                  <div className="min-h-0 overflow-y-auto overscroll-contain">
                    <AnimatePresence mode="wait">
                      {stage === "generating" ? (
                        <GeneratingState
                          title={target ? "Replacing the tab…" : "Adding your song…"}
                        />
                      ) : stage === "success" ? (
                        <SuccessState />
                      ) : (
                        <motion.div
                          key="compose"
                          layout
                          className="grid grid-cols-1 gap-4 p-6 sm:p-7"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -8 }}
                          transition={{ duration: 0.18, ease: "easeOut" }}
                        >
                          <DialogHeader>
                            <DialogTitle>
                              {target ? "Get the tab again" : "Add a song"}
                            </DialogTitle>
                          </DialogHeader>

                          {target && (
                            <div className="flex flex-col items-start gap-1 text-[15px] leading-6 text-ink-muted">
                              <p>
                                “{target.title}” gets the new tab and keeps its
                                recording.
                                {getAudioSync(target.id)?.syncMap?.anchors?.length
                                  ? " The sync corrections you made are dropped, because they belong to the old tab."
                                  : ""}
                              </p>
                              {!replaces && (
                                <Button
                                  variant="plain"
                                  size="sm"
                                  className="-ml-3"
                                  onClick={addAsNewSong}
                                >
                                  Add it as a new song instead
                                </Button>
                              )}
                            </div>
                          )}

                          <SourceSection
                            title="Tab"
                            hint="Guitar Pro 1–8 or PowerTab"
                            accept={TAB_EXTENSIONS.join(",")}
                            allowed={TAB_EXTENSIONS}
                            files={tabFiles}
                            onFiles={(files) => {
                              songsterrDownload.callOff();
                              setTabDownloading(false);
                              setTabError(null);
                              setSongsterrTab(null);
                              setTabFiles(files);
                            }}
                            busy={tabDownloading}
                            needed={
                              tabFiles.length === 0 &&
                              !tabDownloading &&
                              (audioFiles.length > 0 || Boolean(songsterrSong))
                            }
                          >
                            <SearchField
                              label="Search Songsterr"
                              placeholder="Songsterr song or link"
                              value={songsterrQuery}
                              onChange={setSongsterrQuery}
                              onSubmit={handleSongsterrLookup}
                              loading={songsterrLoading}
                            />

                            {songsterrError && (
                              <p className="text-sm text-accent" role="alert">
                                {songsterrError}
                              </p>
                            )}

                            {songsterrPage && <SongsterrBookmark page={songsterrPage} />}

                            {songsterrLoading &&
                              songsterrResults.length === 0 && (
                                <SearchSkeletonRows />
                              )}

                            {songsterrResults.length > 0 && (
                              <div className={RESULT_LIST}>
                                {songsterrResults.map((result) => {
                                  const bass = result.tracks.find(
                                    (t) => t.family === "bass",
                                  );
                                  return (
                                    <button
                                      key={result.songId}
                                      type="button"
                                      onClick={() => handleSongsterrPick(result)}
                                      className={RESULT_ROW}
                                    >
                                      <ResultText
                                        title={result.title}
                                        detail={`${result.artist}${
                                          bass
                                            ? ` · Bass ${tuningLabel(bass.tuning) ?? ""}`
                                            : ""
                                        }`}
                                      />
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {songsterrSong && (
                              <div className="rounded-lg border border-rule">
                                <div className="flex min-h-[60px] items-center gap-3.5 px-3.5 py-2">
                                  <ResultText
                                    selected
                                    title={songsterrSong.title}
                                    detail={songsterrSong.artist}
                                  />
                                  <SourceLink
                                    href={songsterrSong.url}
                                    label="Open on Songsterr"
                                  />
                                </div>

                                {songsterrSong.tracks.length > 0 && (
                                  <div className="flex min-h-[52px] items-center justify-between gap-4 border-t border-rule px-3.5 text-[15px]">
                                    Part
                                    <Select
                                      variant="plain"
                                      aria-label="Part"
                                      value={songsterrTrackIndex ?? -1}
                                      onChange={setSongsterrTrackIndex}
                                      className="max-w-[75%]"
                                      options={songsterrSong.tracks.map(
                                        (track) => ({
                                          value: track.index,
                                          label:
                                            track.name === track.instrument
                                              ? track.name
                                              : `${track.name} · ${track.instrument}`,
                                        }),
                                      )}
                                    />
                                  </div>
                                )}

                                {songsterrTrack && (
                                  <p className="border-t border-rule px-3.5 py-2.5 text-[13px] text-ink-muted">
                                    {tuningLabel(songsterrTrack.tuning) ??
                                      "No tuning"}
                                    {songsterrTrack.difficulty
                                      ? ` · Difficulty ${songsterrTrack.difficulty} of 8`
                                      : ""}
                                  </p>
                                )}

                                {problems?.bars && (
                                  <p className="border-t border-rule px-3.5 py-2.5 text-[13px] leading-5">
                                    {problems.bars}
                                  </p>
                                )}

                                {tabComplaint && (
                                  <div className="flex items-center justify-between gap-3 border-t border-rule px-3.5 py-2">
                                    <p
                                      className="text-sm text-accent"
                                      role="alert"
                                    >
                                      {tabComplaint}
                                    </p>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      size="sm"
                                      onClick={() =>
                                        void downloadSongsterrTab(songsterrSong)
                                      }
                                      disabled={tabDownloading}
                                    >
                                      Try again
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )}
                          </SourceSection>

                          {!target && (
                            <SourceSection
                              title="Recording"
                              hint="MP3, M4A, FLAC or WAV"
                              accept={AUDIO_EXTENSIONS.join(",")}
                              allowed={AUDIO_EXTENSIONS}
                              multiple
                              files={audioFiles}
                              onFiles={(files) => {
                                youtubeDownload.callOff();
                                setYoutubeDownloadingId(null);
                                setAudioFiles(files);
                              }}
                              busy={Boolean(youtubeDownloadingId)}
                              needed={
                                audioFiles.length === 0 &&
                                !youtubeDownloadingId &&
                                tabFiles.length > 0
                              }
                            >
                              <SearchField
                                label="Search YouTube"
                                placeholder="YouTube song or artist"
                                value={youtubeQuery}
                                onChange={setYoutubeQuery}
                                onSubmit={() => void handleYoutubeSearch()}
                                loading={youtubeSearching}
                              />

                              {youtubeError && (
                                <p className="text-sm text-accent" role="alert">
                                  {youtubeError}
                                </p>
                              )}

                              {youtubeSearching &&
                                youtubeResults.length === 0 && (
                                  <SearchSkeletonRows />
                                )}

                              {youtubeResults.length > 0 && (
                                <div className={RESULT_LIST}>
                                  {youtubeResults.map((result) => {
                                    const selected =
                                      selectedYoutube?.videoId === result.videoId;
                                    const detail = [
                                      decodeHtmlEntities(result.channelTitle),
                                      result.durationSec
                                        ? formatDuration(result.durationSec)
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ");
                                    return (
                                      <button
                                        key={result.videoId}
                                        type="button"
                                        aria-pressed={selected}
                                        onClick={() =>
                                          void handleYoutubeSelect(result)
                                        }
                                        className={RESULT_ROW}
                                      >
                                        <span className="h-10 w-[71px] shrink-0 overflow-hidden rounded-[8px] bg-fill">
                                          {result.thumbnailUrl && (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img
                                              src={result.thumbnailUrl}
                                              alt=""
                                              className="h-full w-full object-cover"
                                            />
                                          )}
                                        </span>
                                        <ResultText
                                          selected={selected}
                                          title={decodeHtmlEntities(result.title)}
                                          detail={detail}
                                        />
                                        {youtubeDownloadingId ===
                                        result.videoId ? (
                                          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-ink-muted" />
                                        ) : (
                                          selected && (
                                            <Check className="h-5 w-5 shrink-0 text-accent" />
                                          )
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {selectedYoutube &&
                                !audioFiles.length &&
                                !youtubeDownloadingId && (
                                  <p className="text-sm leading-5 text-accent">
                                    That audio could not be downloaded. Pick
                                    another result or choose a file.
                                  </p>
                                )}
                            </SourceSection>
                          )}

                          {error && (
                            <p className="text-sm text-accent" role="alert">
                              {error}
                            </p>
                          )}

                          <DialogFooter>
                            <Button
                              onClick={() =>
                                void (target ? handleReplace(target) : handleFinish())
                              }
                              disabled={!ready || busy}
                            >
                              {busy && (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              )}
                              {target ? "Replace tab" : "Add song"}
                            </Button>
                          </DialogFooter>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              </div>
            </DialogPrimitive.Content>
          </DialogPortal>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

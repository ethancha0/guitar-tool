"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, Play } from "lucide-react";
import { SignInButton } from "@/components/auth/SignInButton";
import { Button, buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { Account } from "@/lib/supabase/useAccount";
import { saveSongToAccount } from "../data/saveToAccount";
import { getAudioSync, isBrowserOnly, isPlayableMap } from "../data/songStore";
import type { Song } from "../types/song";
import { formatDuration } from "./formatDuration";
import { DeleteSongDialog } from "./DeleteSongDialog";

/** Shared by the header row and every song so the columns stay aligned. */
export const SONG_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 md:grid-cols-[minmax(0,1fr)_140px_80px_64px_152px] md:gap-x-6";

const LEVELS: Song["difficulty"][] = ["beginner", "intermediate", "advanced"];

function Level({ difficulty }: { difficulty: Song["difficulty"] }) {
  const level = LEVELS.indexOf(difficulty);
  return (
    <span className="flex items-center gap-2.5">
      <span aria-hidden className="flex items-end gap-0.5">
        {LEVELS.map((name, i) => (
          <span
            key={name}
            className={cn(
              "w-1 rounded-[1px]",
              i <= level ? "bg-ink" : "bg-track",
            )}
            style={{ height: 6 + 4 * i }}
          />
        ))}
      </span>
      <span className="capitalize">{difficulty}</span>
    </span>
  );
}

/** File status is only worth a word when something is missing. */
function missingFile(song: Song): string | null {
  if (!song.hasTab) return "No tab";
  if (!song.hasAudio) return "No recording";
  return null;
}

/**
 * The row's link is a layer over the whole row rather than wrapped around its
 * content, because Practice and Delete are their own controls and can't nest
 * inside another anchor. Those two sit above it.
 *
 * A song left over from before importing needed an account only exists in this
 * browser, and can't be aligned from here. Its row says so, and trades Practice
 * for the way out.
 */
export function SongRow({
  song,
  account,
}: {
  song: Song;
  account: Account["status"];
}) {
  const missing = missingFile(song);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stranded =
    isBrowserOnly(song) && (account === "signed-in" || account === "signed-out");
  const aligned = isPlayableMap(getAudioSync(song.id)?.syncMap);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // The song changes id, so this row goes away when it works.
      await saveSongToAccount(song.id);
    } catch (err) {
      console.error("[SongRow] could not save to account", err);
      setError(
        (err as { message?: string } | null)?.message ||
          "Could not save this song. Please try again.",
      );
      setSaving(false);
    }
  }

  return (
    <li
      className={cn(
        SONG_COLUMNS,
        // The hairline starts at the text, not the edge, as in an inset list.
        "group relative min-h-[72px] py-2 pl-5 pr-2.5 before:absolute before:bottom-0 before:left-5 before:right-5 before:h-px before:bg-rule last:before:hidden md:px-5 md:before:left-[80px]",
      )}
    >
      <Link
        href={`/player/${song.id}`}
        aria-label={`${song.title}, ${song.artist}`}
        className="press press-row !absolute inset-0 hover:bg-ink/[0.025] focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-accent"
      />
      <div className="pointer-events-none flex min-w-0 items-center gap-4">
        <span
          aria-hidden
          className="hidden h-11 w-11 shrink-0 place-items-center rounded-full bg-ink/[0.07] transition-colors duration-200 group-hover:bg-ink group-hover:text-paper dark:bg-ink/[0.11] md:grid"
        >
          <Play className="ml-0.5 h-4 w-4 fill-current" strokeWidth={1.5} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[17px] font-semibold leading-[22px] tracking-[-0.015em]">
            {song.title}
          </p>
          <p className="mt-0.5 truncate text-sm leading-[18px] text-ink-muted">
            {song.artist}
            <span className="md:hidden"> · {formatDuration(song.durationSec)}</span>
            {missing && <span className="text-ink"> · {missing}</span>}
          </p>
          {stranded && (
            <p
              role={error ? "alert" : undefined}
              className="mt-0.5 text-[13px] leading-[18px] text-accent"
            >
              {error ??
                `${aligned ? "Only in this browser" : "Not aligned"}. ${
                  account === "signed-in"
                    ? "Save it to your account"
                    : "Sign in"
                } to ${aligned ? "keep it" : "fix"}.`}
            </p>
          )}
        </div>
      </div>
      <span className="pointer-events-none hidden text-sm text-ink-muted md:block">
        <Level difficulty={song.difficulty} />
      </span>
      <span className="pointer-events-none hidden text-right text-sm text-ink-muted md:block">
        {song.bpm} bpm
      </span>
      <span className="pointer-events-none hidden text-right text-sm text-ink-muted md:block">
        {formatDuration(song.durationSec)}
      </span>
      <div className="pointer-events-none relative z-[1] flex items-center justify-end gap-1 [&>*]:pointer-events-auto">
        {!stranded ? (
          <Link
            href={`/practice/${song.id}`}
            className={buttonVariants({
              variant: "plain",
              className: "hidden md:inline-flex",
            })}
          >
            Practice
          </Link>
        ) : account === "signed-in" ? (
          <Button
            type="button"
            variant="plain"
            onClick={save}
            disabled={saving}
            aria-label={`Save ${song.title} to your account`}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </Button>
        ) : (
          <SignInButton variant="plain">Sign in</SignInButton>
        )}
        <DeleteSongDialog song={song} />
      </div>
    </li>
  );
}

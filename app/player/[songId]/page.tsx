"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import { notFound, useSearchParams } from "next/navigation";
import {
  addImportedSong,
  useSongById,
} from "@/features/library/data/songStore";
import { hydrateSupabaseSong } from "@/features/library/data/supabaseSongStore";
import {
  AlphaTabPlayer,
  type ScoreMeta,
} from "@/features/player/components/AlphaTabPlayer";
import { CutPlayer } from "@/features/cuts/components/CutPlayer";
import { SongBar } from "@/components/layout/SongBar";
import { Message } from "@/components/ui/Message";

export default function PlayerPage({
  params,
}: {
  params: Promise<{ songId: string }>;
}) {
  const { songId } = use(params);
  const song = useSongById(songId);
  const searchParams = useSearchParams();
  /** A cut to play instead of the whole song. */
  const cutId = searchParams.get("cut");
  const initialLoopRange = useMemo(() => {
    const startBar = Number(searchParams.get("loopStart"));
    const endBar = Number(searchParams.get("loopEnd"));
    if (!Number.isFinite(startBar) || !Number.isFinite(endBar)) return undefined;
    if (startBar < 1 || endBar < 1) return undefined;
    return { startBar, endBar };
    // Read once on the landing navigation; a later search-param change (there
    // isn't one from inside the player) shouldn't re-trigger the one-shot
    // apply in AlphaTabPlayer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songId, cutId]);
  const [hydrated, setHydrated] = useState(false);
  const [checkingAccount, setCheckingAccount] = useState(false);
  const [accountChecked, setAccountChecked] = useState(false);
  const [accountLoadError, setAccountLoadError] = useState<string | null>(null);
  // Tuning and metre are only known once alphaTab has parsed the score, and
  // they arrive in two separate passes, so they accumulate here.
  const [scoreMeta, setScoreMeta] = useState<ScoreMeta>({});

  const handleScoreMeta = useCallback(
    (next: ScoreMeta) => setScoreMeta((prev) => ({ ...prev, ...next })),
    [],
  );

  useEffect(() => setScoreMeta({}), [songId]);

  useEffect(() => setHydrated(true), []);

  // Also when a tab that was here goes: the song got another one in a different browser tab.
  const hasTab = Boolean(song?.tabData);
  useEffect(() => {
    setAccountChecked(false);
    setAccountLoadError(null);
  }, [songId, hasTab]);

  useEffect(() => {
    if (!hydrated || song?.tabData || accountChecked) return;

    let cancelled = false;
    setCheckingAccount(true);
    setAccountLoadError(null);
    hydrateSupabaseSong(songId)
      .then((remoteSong) => {
        if (cancelled) return;
        if (remoteSong) {
          addImportedSong(remoteSong);
        } else {
          setAccountLoadError("That song was not found in your account.");
        }
      })
      .catch((err) => {
        console.error("[PlayerPage] could not hydrate account song", err);
        setAccountLoadError(
          err instanceof Error
            ? err.message
            : "Could not download this song from your account.",
        );
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingAccount(false);
          setAccountChecked(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accountChecked, hydrated, song?.tabData, songId]);

  if (!song) {
    // Account songs are hydrated after mount, so wait before deciding a song
    // truly doesn't exist.
    if (!hydrated || checkingAccount || !accountChecked) {
      return <Message title="Loading song…" />;
    }
    if (accountLoadError) {
      return (
        <Message
          title="Could not load this song"
          detail={accountLoadError}
          backToLibrary
        />
      );
    }
    notFound();
  }

  const tempo = song.bpm ? `${song.bpm} bpm` : undefined;
  const songInfo = { title: song.title, artist: song.artist ?? "" };
  const join = (...parts: (string | null | undefined)[]) =>
    parts.filter(Boolean).join(" · ");
  const heading = {
    title: song.title,
    subtitle: join(song.artist, tempo, scoreMeta.metre, scoreMeta.tuning),
    mobileSubtitle: join(tempo, scoreMeta.tuning) || undefined,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The player draws the bar itself, with its own controls in it. */}
      {!song.tabData && <SongBar songId={songId} {...heading} view="score" />}

      {song.tabData && cutId ? (
        <CutPlayer
          key={`${songId} ${cutId}`}
          cutId={cutId}
          songId={songId}
          tabData={song.tabData}
          onScoreMeta={handleScoreMeta}
          heading={heading}
          songInfo={songInfo}
        />
      ) : song.tabData ? (
        <AlphaTabPlayer
          // Another tab needs a player of its own: this one is wired to the score it loaded.
          key={song.tabData}
          songId={songId}
          tabData={song.tabData}
          onScoreMeta={handleScoreMeta}
          heading={heading}
          songInfo={songInfo}
          initialLoopRange={initialLoopRange}
        />
      ) : accountLoadError ? (
        <Message
          title="Could not load this song"
          detail={accountLoadError}
          backToLibrary
        />
      ) : song.persisted && (checkingAccount || !accountChecked) ? (
        <Message title="Loading song…" />
      ) : (
        <Message
          title="No tab yet"
          detail="Import this song again with a Guitar Pro or PowerTab file to play it."
          backToLibrary
        />
      )}
    </div>
  );
}

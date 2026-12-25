"use client";

import { use, useEffect, useState } from "react";
import { notFound } from "next/navigation";
import {
  addImportedSong,
  useSongById,
} from "@/features/library/data/songStore";
import { hydrateSupabaseSong } from "@/features/library/data/supabaseSongStore";
import { Message } from "@/components/ui/Message";
import { CutsView } from "@/features/cuts/components/CutsView";

export default function CutsPage({
  params,
}: {
  params: Promise<{ songId: string }>;
}) {
  const { songId } = use(params);
  const song = useSongById(songId);
  const [hydrated, setHydrated] = useState(false);
  const [checkingAccount, setCheckingAccount] = useState(false);
  const [accountChecked, setAccountChecked] = useState(false);
  const [accountLoadError, setAccountLoadError] = useState<string | null>(null);

  useEffect(() => setHydrated(true), []);

  useEffect(() => {
    setAccountChecked(false);
    setAccountLoadError(null);
  }, [songId]);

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
        console.error("[CutsPage] could not hydrate account song", err);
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

  if (!song || !song.tabData) {
    if (!hydrated || checkingAccount || !accountChecked) {
      return <Message title="Loading song…" />;
    }
    if (accountLoadError) {
      return (
        <Message
          title="Could not open this song"
          detail={accountLoadError}
          backToLibrary
        />
      );
    }
    if (!song) notFound();
    return (
      <Message
        title="No tab yet"
        detail="Import this song again with a Guitar Pro or PowerTab file to make cuts from it."
        backToLibrary
      />
    );
  }

  const subtitle = [song.artist, "Cuts"].filter(Boolean).join(" · ");
  return <CutsView songId={songId} tabData={song.tabData} heading={{ title: song.title, subtitle }} />;
}

"use client";

import type { ComponentProps } from "react";
import Link from "next/link";

import { SongBar } from "@/components/layout/SongBar";
import { buttonVariants } from "@/components/ui/Button";
import { Message } from "@/components/ui/Message";
import { AlphaTabPlayer } from "@/features/player/components/AlphaTabPlayer";
import { useCutsDoc } from "../data/cutsStore";
import { useCutPlayback } from "../data/useCutPlayback";

/** The player with a cut in it: the same page as for the whole song, with everything it does. */
export function CutPlayer({
  cutId,
  ...player
}: Omit<ComponentProps<typeof AlphaTabPlayer>, "cut" | "initialLoopRange"> & { cutId: string }) {
  const { songId, tabData, heading } = player;
  const cuts = useCutsDoc(songId);
  const state = useCutPlayback(songId, tabData, cutId, cuts);
  const known = cuts.doc.cuts.some((c) => c.id === cutId);
  if (state.status === "ready") {
    return (
      <AlphaTabPlayer
        {...player}
        key={state.key}
        tabData={state.tabData}
        cut={state.cut}
        heading={{ ...heading, mobileSubtitle: state.cut.name }}
      />
    );
  }
  return (
    <>
      <SongBar songId={songId} {...heading} view="score" cutId={known ? cutId : undefined} />
      {state.status === "loading" ? (
        <Message title="Loading the cut…" />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center pb-16">
          <div className="[&>div]:flex-none [&>div]:py-4">
            <Message title={state.title} detail={state.detail} />
          </div>
          <Link href={`/player/${encodeURIComponent(songId)}`} className={buttonVariants({ variant: "secondary" })}>
            Whole song
          </Link>
        </div>
      )}
    </>
  );
}

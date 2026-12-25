"use client";

/** Gets a cut ready for the player: its sound rendered, its own tab, and the sync between them. */

import { useEffect, useMemo, useState } from "react";

import { bytesToBase64 } from "@/features/library/data/tabFile";
import { getAudioContext } from "@/features/player/data/audioEngine";
import { samplesToWav } from "@/features/player/data/playbackAudio";
import { useNoBassFile } from "@/features/player/data/useNoBass";
import { decodeAudio } from "@/features/player/data/waveform";
import { renderCut } from "./cutMix";
import { cutSync, cutTabParts, songBars, songPlaces, type CutPlayback } from "./cutPlayback";
import { buildCutTimeline, type CutTimeline } from "./cutTimeline";
import type { CutEnding } from "./cutTypes";
import type { SongCuts } from "./cutsStore";
import { useCutSong } from "./useCutSong";

export type CutPlaybackState =
  | { status: "loading" }
  | { status: "error"; title: string; detail: string }
  /** `key` changes when the player has to start over. */
  | { status: "ready"; key: string; tabData: string; cut: CutPlayback };

function render(buffer: AudioBuffer, timeline: CutTimeline, ending: CutEnding): Blob {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c));
  const pcm = renderCut({ channels, sampleRate: buffer.sampleRate }, timeline, ending);
  return samplesToWav(pcm.channels, pcm.sampleRate);
}

export function useCutPlayback(songId: string, tabData: string, cutId: string, cuts: SongCuts): CutPlaybackState {
  const state = useCutSong(songId, tabData);
  const song = state.status === "ready" ? state.song : null;
  // As text: a copy from the account that says the same shouldn't start the player over.
  const found = cuts.doc.cuts.find((c) => c.id === cutId);
  const recipe = found
    ? JSON.stringify({
        name: found.name,
        entries: found.entries,
        ending: found.ending,
        sections: cuts.doc.sections.filter((s) => found.entries.some((e) => e.sectionId === s.id)),
      })
    : null;
  const made = useMemo(() => {
    if (!song || !recipe) return null;
    const cut = JSON.parse(recipe) as Pick<NonNullable<typeof found>, "name" | "entries" | "ending"> & { sections: typeof cuts.doc.sections };
    return { cut, song, timeline: buildCutTimeline(cut, cut.sections, song.grid) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `recipe` stands for the cut
  }, [song, recipe]);

  const [ready, setReady] = useState<{ made: typeof made; key: string; tabData: string; cut: CutPlayback } | null>(null);
  const [failed, setFailed] = useState<typeof made>(null);
  useEffect(() => {
    if (!made?.timeline.parts.length) return;
    let cancelled = false;
    void (async () => {
      const { cut, song: s, timeline } = made;
      try {
        const tab = await s.builder.build(cutTabParts(timeline), cut.name);
        if (cancelled) return;
        const next: CutPlayback = {
          id: cutId,
          name: cut.name,
          audio: render(s.buffer, timeline, cut.ending),
          noBass: null,
          sync: cutSync(timeline, s.grid, tab.timeline, timeline.duration),
          guessed: !s.grid.synced,
          places: songPlaces(timeline),
          songBars: songBars(timeline, s.grid),
        };
        setReady({ made, key: `${cutId} ${Date.now()}`, tabData: bytesToBase64(tab.bytes), cut: next });
      } catch (err) {
        console.error("[cuts] could not get the cut ready to play", err);
        if (!cancelled) setFailed(made);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [made, cutId]);

  // Afterwards, so the cut can be played meanwhile.
  const noBassFile = useNoBassFile(songId);
  const [noBass, setNoBass] = useState<{ made: typeof made; file: Blob; blob: Blob } | null>(null);
  useEffect(() => {
    if (!made?.timeline.parts.length || !noBassFile) return;
    let cancelled = false;
    decodeAudio(noBassFile, getAudioContext() ?? undefined).then(
      (buffer) => !cancelled && setNoBass({ made, file: noBassFile, blob: render(buffer, made.timeline, made.cut.ending) }),
      (err) => console.error("[cuts] could not read the no-bass track", err),
    );
    return () => {
      cancelled = true;
    };
  }, [made, noBassFile]);

  return useMemo((): CutPlaybackState => {
    if (!found) {
      return cuts.settled
        ? { status: "error", title: "This cut isn’t here any more", detail: "It was deleted, or it is in another account." }
        : { status: "loading" };
    }
    if (state.status === "error") return state;
    if (made && !made.timeline.parts.length) {
      return { status: "error", title: "This cut is empty", detail: "Add sections to it on the Cuts page, then play it here." };
    }
    if (made && failed === made) {
      return { status: "error", title: "Could not get this cut ready", detail: "Its tab or sound couldn’t be made. Try opening it on the Cuts page." };
    }
    if (!made || ready?.made !== made) return { status: "loading" };
    const { key, tabData: tab, cut } = ready;
    return { status: "ready", key, tabData: tab, cut: { ...cut, noBass: noBass?.made === made && noBass.file === noBassFile ? noBass.blob : null } };
  }, [found, cuts.settled, state, made, failed, ready, noBass, noBassFile]);
}

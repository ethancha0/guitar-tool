"use client";

/**
 * The editor: pick the parts of a recording worth keeping, trim them, cut the
 * middle out, mix them, and save each as a file. See docs/recording-studio-plan.md,
 * step 3.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, Plus, Redo2, Scissors, Undo2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { PlayPauseSymbol } from "@/components/ui/PlayPauseSymbol";
import type { Song } from "@/features/library/types/song";
import type { FolderState } from "@/features/player/data/playAlong/folderLibrary";
import { safeFileName, takeFileName } from "@/features/player/data/playAlong/folderFiles";
import type { RecordingMeta } from "@/features/player/data/playAlong/recordingIndex";
import { recordingName } from "@/features/player/data/playAlong/recordings";
import { barsText, speedText } from "@/features/progress/components/takeText";
import {
  activeCuts,
  addCut,
  addPart,
  keptSpans,
  moveEdge,
  newEdit,
  partLength,
  toFileTime,
  withPart,
  type Edit,
} from "../data/edit";
import { useEditor } from "../data/useEditor";
import { useEditPlayer } from "../data/useEditPlayer";
import { useSaving } from "../data/useSaving";
import { EditorPanel, type PanelTab } from "./EditorPanel";
import { Stage } from "./Stage";
import { Timeline } from "./Timeline";
import { clock } from "./time";

const NEW_PART_SEC = 30;
const CUT_SEC = 2;
const SKIP_SEC = 1;

export function StudioEditor({
  meta,
  song,
  songTitle,
  folder,
}: {
  meta: RecordingMeta;
  song: Song | undefined;
  songTitle: string;
  folder: FolderState;
}) {
  const { source, edit, peaks, guide, error, change, settle, undo, redo } = useEditor(meta, song);
  const [picked, setPicked] = useState(0);
  const part = edit?.parts.find((p) => p.id === picked) ?? edit?.parts[0] ?? null;
  const [tab, setTab] = useState<PanelTab>("parts");
  const element = useRef<HTMLMediaElement | null>(null);
  const player = useEditPlayer(source, edit, part, element);
  const { playing, positionSec, play, pause, seek } = player;
  const [told, setTold] = useState<string | null>(null);

  // Opens on the start of the part, not on a stretch it leaves out.
  const opened = useRef<unknown>(null);
  useEffect(() => {
    if (!source || !part || opened.current === source.length) return;
    opened.current = source.length;
    seek(part.from);
  }, [source, part, seek]);

  const loose = !!meta.loose;
  const baseName = loose ? meta.name || "Video" : takeFileName(meta);
  const { saving, save, cancel, clear } = useSaving({
    source,
    song: { id: meta.songId, title: songTitle },
    baseName,
    folderReady: folder.status === "ready",
  });
  // "Saved" is about the edit as it was.
  useEffect(() => clear(), [edit, clear]);
  useEffect(() => {
    if (!told) return;
    const t = setTimeout(() => setTold(null), 4000);
    return () => clearTimeout(t);
  }, [told]);

  const update = (next: (e: Edit) => Edit, tag: string | null = null) => change(next, tag);
  const setEdge = (which: "from" | "to") => {
    if (!part || !source) return;
    // Past the other end, that end moves along instead of the press doing nothing.
    update((e) =>
      withPart(e, part.id, (p) => {
        if (which === "from" && positionSec >= p.to - 0.5) return { ...p, from: positionSec, to: source.length };
        if (which === "to" && positionSec <= p.from + 0.5) return { ...p, from: 0, to: positionSec };
        return moveEdge(p, which, positionSec, source.length);
      }),
    );
  };
  const cut = () => {
    if (!part) return;
    // A whole bar out keeps the song's beat going across the join.
    const bars = guide?.bars.map((b) => b.sec) ?? [];
    const near = bars.findIndex((b) => Math.abs(b - positionSec) < 0.15);
    const at = near >= 0 ? bars[near] : positionSec;
    const bar = near >= 0 && bars[near + 1] ? bars[near + 1] - at : CUT_SEC;
    const next = at > part.from && at < part.to ? addCut(part, at, bar) : null;
    if (!next) return setTold("Move the playhead to the middle of the part first.");
    update((e) => withPart(e, part.id, () => next));
  };
  const newPart = () => {
    if (!edit || !source) return;
    const made = addPart(edit, positionSec, NEW_PART_SEC, source.range);
    if (!made) return setTold("There is no room for a part here.");
    update(() => made.edit);
    setPicked(made.id);
  };
  const pick = (id: number) => {
    setPicked(id);
    const p = edit?.parts.find((x) => x.id === id);
    if (p && (positionSec < p.from || positionSec > p.to)) seek(p.from);
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e) => {
    if (!edit || !source) return;
    const typing = (e.target as Element | null)?.closest("input:not([type=range]), textarea, [role=listbox]");
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z" && !typing) {
      e.preventDefault();
      (e.shiftKey ? redo : undo)?.();
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const control = (e.target as Element | null)?.closest("button, a, input");
    const key = e.key.toLowerCase();
    // Space presses a focused button; the arrows move a focused slider.
    if (key === " " && !control) (playing ? pause : play)();
    else if (key === "arrowleft" && !control) seek(positionSec - (e.shiftKey ? 0.1 : SKIP_SEC));
    else if (key === "arrowright" && !control) seek(positionSec + (e.shiftKey ? 0.1 : SKIP_SEC));
    else if (e.repeat) return;
    else if (key === "i") setEdge("from");
    else if (key === "o") setEdge("to");
    else if (key === "x") cut();
    else if (key === "n") newPart();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const back = `/progress/recordings?take=${encodeURIComponent(meta.key)}`;
  const detail = [songTitle, barsText(meta), speedText(meta)].filter(Boolean).join(" · ");
  const place =
    folder.status === "ready"
      ? [folder.name, ...(meta.folder?.dir ?? safeFileName(songTitle, "Other songs")).split("/")].filter(Boolean).join(" › ")
      : null;
  const inside = !!part && positionSec >= part.from - 0.001 && positionSec <= part.to + 0.001;

  return (
    <div className="flex h-full flex-col gap-3.5 overflow-y-auto bg-ground px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-[calc(env(safe-area-inset-top)+12px)] md:px-5">
      <header className="flex items-center gap-3">
        <Link href={back} aria-label="Back to the recording" className={buttonVariants({ variant: "secondary", size: "icon" })}>
          <ChevronLeft className="h-6 w-6" strokeWidth={2} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold leading-[26px] tracking-[-0.01em]">{loose ? meta.name : recordingName(meta)}</h1>
          <p className="truncate text-sm leading-5 text-ink-muted">{detail}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Undo" disabled={!undo} onClick={() => undo?.()}>
          <Undo2 className="h-5 w-5" strokeWidth={1.75} />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Redo" disabled={!redo} onClick={() => redo?.()}>
          <Redo2 className="h-5 w-5" strokeWidth={1.75} />
        </Button>
        <Button
          variant="secondary"
          disabled={!source || !edit || JSON.stringify(edit) === JSON.stringify(newEdit(source.range))}
          onClick={() => source && update(() => newEdit(source.range))}
          className="max-md:hidden"
        >
          Back to original
        </Button>
      </header>

      {error && (
        <p role="alert" className="rounded-md bg-accent-wash px-4 py-2.5 text-sm leading-5 text-accent">
          {error}
        </p>
      )}
      {!source || !edit || !part ? (
        !error && <p className="grid flex-1 place-items-center text-ink-muted">Opening…</p>
      ) : (
        <div className="flex flex-col gap-3.5 md:min-h-0 md:flex-1 md:flex-row">
          <div className="flex min-w-0 flex-col gap-3.5 md:min-h-0 md:flex-1">
            <Stage
              source={source}
              edit={edit}
              part={part}
              positionSec={positionSec}
              playing={playing}
              element={element}
              label={recordingName(meta)}
              onCrop={(cropX) => update((e) => ({ ...e, cropX }), "cropX")}
              onCropDone={settle}
            />
            <section aria-label="Timeline" className="rounded-lg bg-paper px-3.5 pb-1.5 pt-3.5 md:px-[18px]">
              <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button size="icon" aria-label={playing ? "Pause" : "Play"} onClick={() => (playing ? pause() : play())} className="h-12 w-12">
                  <PlayPauseSymbol playing={playing} />
                </Button>
                <p className="min-w-[118px] text-[15px]">
                  {inside ? (
                    <>
                      <span className="font-semibold">{clock(toFileTime(keptSpans(part), positionSec))}</span>{" "}
                      <span className="text-ink-muted">of {clock(partLength(part))}</span>
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">{clock(positionSec)}</span> <span className="text-ink-muted">not in this part</span>
                    </>
                  )}
                </p>
                <div className="-mx-1 flex max-w-full gap-1.5 overflow-x-auto p-1 md:ml-auto">
                  <Button variant="secondary" size="sm" onClick={() => setEdge("from")}>
                    Start here
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setEdge("to")}>
                    End here
                  </Button>
                  <Button variant="secondary" size="sm" onClick={cut} disabled={activeCuts(part).some((c) => positionSec >= c.from && positionSec < c.to)}>
                    <Scissors className="h-4 w-4" strokeWidth={2} />
                    Cut out
                  </Button>
                  <Button variant="secondary" size="sm" onClick={newPart}>
                    <Plus className="h-4 w-4" strokeWidth={2.25} />
                    New part
                  </Button>
                </div>
              </div>
              {told && (
                <p role="status" className="mb-2 text-sm leading-5 text-ink-muted">
                  {told}
                </p>
              )}
              <Timeline
                source={source}
                edit={edit}
                part={part}
                peaks={peaks}
                guide={guide}
                positionSec={positionSec}
                playing={playing}
                onSeek={seek}
                onPart={pick}
                onChange={update}
                onSettle={settle}
              />
            </section>
          </div>
          <EditorPanel
            source={source}
            edit={edit}
            part={part}
            guide={guide}
            tab={tab}
            onTab={setTab}
            onPart={pick}
            onNewPart={newPart}
            onChange={update}
            onSettle={settle}
            place={place}
            songId={meta.songId}
            saving={saving}
            onSave={(parts, as) => {
              pause();
              void save(edit, parts, as);
            }}
            onCancelSave={cancel}
          />
        </div>
      )}
    </div>
  );
}

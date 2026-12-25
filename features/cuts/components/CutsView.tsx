"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Copy, FolderDown, Maximize2, Pencil, Plus, Sparkles, Trash2, Undo2 } from "lucide-react";

import { setPreferredTrackIndex } from "@/features/library/data/songStore";
import { getAudioContext } from "@/features/player/data/audioEngine";
import { scheduleClick } from "@/features/player/data/clickTrack";
import { samplesToWav } from "@/features/player/data/playbackAudio";
import { clampSpeed, speedToPercent } from "@/features/player/data/playbackSpeed";
import { useNoBassFile } from "@/features/player/data/useNoBass";
import { decodeAudio } from "@/features/player/data/waveform";
import { SongBar } from "@/components/layout/SongBar";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Message } from "@/components/ui/Message";
import { Select } from "@/components/ui/Select";
import { cn } from "@/lib/cn";
import { download, fileName } from "@/lib/download";
import { findCleanJoin } from "../data/autoNudge";
import { renderCut } from "../data/cutMix";
import type { CutTab } from "../data/cutTab";
import { DEFAULT_ENDING, FADE_LIMIT_SEC, newCut, newId, type EndingType, type SongCut, type SongSection } from "../data/cutTypes";
import {
  addSection,
  confirmSections,
  editSection,
  insertEntry,
  moveEntry,
  putCut,
  removeCut,
  removeEntry,
  removeSection,
  sectionsFromMarkers,
  setJoin,
  splitSection,
  uncoveredBars,
  type CutsDoc,
} from "../data/cutsDoc";
import { useSongCuts, type CutsSaveState, type SongCutsHandle } from "../data/cutsStore";
import { buildCutTimeline, cutBarAt, cutToSong, EMPTY_TIMELINE, joinWindow, type CutTimeline } from "../data/cutTimeline";
import { addDetected, fitsRecording, parseDetected, snapDetected } from "../data/detectedSections";
import { scoreJoins } from "../data/joinScore";
import { DEFAULT_PRACTICE, passCountIn, passPercent } from "../data/practiceLoop";
import { sectionHues } from "../data/sectionKinds";
import { suggestionEntries, type Suggestion } from "../data/suggestCuts";
import { soundFor, useCutPlayer } from "../data/useCutPlayer";
import { useCutSong, type CutSong } from "../data/useCutSong";
import { CutBar } from "./CutBar";
import { CutRow } from "./CutRow";
import { CutScore, printTab, type ScoreHandle } from "./CutScore";
import { FilesDialog } from "./FilesDialog";
import { JoinPanel } from "./JoinPanel";
import { cutHref, PartMenu } from "./PartMenu";
import { PracticePanel } from "./PracticePanel";
import { blockClass, blockStyle, formatTime } from "./SectionBlock";
import { SectionPanel } from "./SectionPanel";
import { SongTimeline } from "./SongTimeline";
import { Stepper } from "./Stepper";
import { SuggestPanel } from "./SuggestPanel";

const SAVED: Record<CutsSaveState, string> = {
  device: "Saved on this device",
  saving: "Saving…",
  account: "Saved to your account",
  failed: "Saved on this device only: your account couldn’t be reached",
  full: "Not saved: this browser’s storage is full",
};

const ENDINGS: Array<{ value: EndingType; label: string }> = [
  { value: "cut", label: "Stop on the last bar" },
  { value: "fade", label: "Fade out" },
  { value: "ring", label: "Let it ring" },
  { value: "song", label: "The song’s own ending" },
];

export function CutsView({
  songId,
  tabData,
  heading,
}: {
  songId: string;
  tabData: string;
  heading: { title: string; subtitle: string };
}) {
  const state = useCutSong(songId, tabData);
  const cuts = useSongCuts(songId);
  const router = useRouter();
  const playId = useSearchParams().get("play");
  /** The cut whose tab fills the page. Without one, the page is for making cuts. */
  const playing = cuts?.doc.cuts.find((c) => c.id === playId && c.entries.length > 0);
  // Without the router, so the page keeps its state and the sound goes on.
  const open = useCallback(
    (cutId?: string) => window.history.pushState(null, "", cutHref(songId, cutId)),
    [songId],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-ground">
      <SongBar
        songId={songId}
        {...heading}
        mobileSubtitle={playing?.name}
        leading={
          playing &&
          state.status === "ready" && (
            <PartMenu
              trackNames={state.song.timeline.trackNames}
              cuts={cuts?.doc.cuts ?? []}
              shown={{ cutId: playing.id }}
              onTrack={(index) => {
                setPreferredTrackIndex(songId, index);
                router.push(`/player/${encodeURIComponent(songId)}`);
              }}
              onCut={open}
            />
          )
        }
      />
      {state.status === "error" ? (
        <Message title={state.title} detail={state.detail} backToLibrary />
      ) : state.status === "loading" || !cuts ? (
        <Message title="Loading the recording…" />
      ) : (
        <Editor
          key={songId}
          song={state.song}
          cuts={cuts}
          title={heading.title}
          playingId={playing?.id ?? null}
          onOpen={open}
        />
      )}
    </div>
  );
}

/** Something being dragged to the cut: a section from the song, or a part of the cut itself. */
interface Drag {
  what: { section: SongSection } | { index: number };
  name: string;
  hue: number;
  x: number;
  y: number;
}

function Editor({
  song,
  cuts,
  title,
  playingId,
  onOpen,
}: {
  song: CutSong;
  cuts: SongCutsHandle;
  title: string;
  /** Set when only this cut's tab is shown, for playing along. */
  playingId: string | null;
  onOpen: (cutId?: string) => void;
}) {
  const { songId, grid, facts, tab, builder, buffer, trackIndex } = song;
  const { doc, update, fresh, fillIn } = cuts;
  const { sections } = doc;
  const barCount = grid.bars.length;

  // --- the cut on screen ----------------------------------------------------

  const [activeId, setActiveId] = useState<string | null>(null);
  // Going back to editing stays on the cut that was played.
  if (playingId && activeId !== playingId) setActiveId(playingId);
  const [draft] = useState(() => newCut(songId, "My cut"));
  const cut = doc.cuts.find((c) => c.id === activeId) ?? doc.cuts[0] ?? draft;
  const timeline = useMemo(
    () => buildCutTimeline({ entries: cut.entries, ending: cut.ending }, sections, grid),
    [cut.entries, cut.ending, sections, grid],
  );
  const editCut = useCallback(
    (change: (cut: SongCut) => SongCut, merge?: string) =>
      update(
        (d) => {
          const now = d.cuts.find((c) => c.id === cut.id) ?? cut;
          const next = change(now);
          return next === now ? d : putCut(d, next);
        },
        { merge },
      ),
    [cut, update],
  );

  // --- sections -------------------------------------------------------------

  const markers = useMemo(
    () => sectionsFromMarkers(songId, tab.sections ?? [], grid.bars),
    [songId, tab.sections, grid.bars],
  );
  useEffect(() => {
    if (fresh && markers.length) fillIn((d) => ({ ...d, sections: markers }));
  }, [fresh, markers, fillIn]);

  const hues = useMemo(() => sectionHues(sections.map((s) => s.name)), [sections]);
  const hueOf = (id: string) => hues[sections.findIndex((s) => s.id === id)] ?? 0;
  const usedIds = useMemo(() => new Set(cut.entries.map((e) => e.sectionId)), [cut.entries]);
  const [editing, setEditing] = useState(false);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const section = editing ? sections.find((s) => s.id === sectionId) : undefined;
  const [entryId, setEntryId] = useState<string | null>(null);
  const entryIndex = timeline.parts.findIndex((p) => p.entry.id === entryId);

  function createSection(startBar: number, endBar: number) {
    const id = newId();
    const name = `Section ${sections.length + 1}`;
    update((d) => addSection(d, { id, songId, name, startBar, endBar, source: "manual" }));
    setEditing(true);
    setSectionId(id);
  }
  function createAnySection() {
    const [from, to] = uncoveredBars(sections, barCount)[0] ?? [0, barCount];
    createSection(from, Math.min(to, from + 8));
  }

  const scores = useMemo(() => scoreJoins(timeline, grid, facts), [timeline, grid, facts]);
  const rough = useMemo(
    () => new Map([...scores].flatMap(([id, s]) => (s.problem ? [[id, s.problem] as const] : []))),
    [scores],
  );
  const [suggesting, setSuggesting] = useState(false);

  /** A changed cut on screen, or a new one next to it. An empty cut is filled instead. */
  function takeSuggestion(s: Suggestion) {
    const empty = cut.entries.length === 0;
    const next: SongCut = {
      ...(empty ? cut : newCut(songId, s.name)),
      name: s.name,
      entries: suggestionEntries(s),
      ending: s.ending,
    };
    update((d) => putCut(d, next));
    setActiveId(next.id);
    setEntryId(null);
    setSuggesting(false);
  }

  function autoNudge(id: string) {
    const index = timeline.parts.findIndex((p) => p.entry.id === id);
    const first = timeline.bars.find((b) => b.entry === index);
    const last = timeline.bars.findLast((b) => b.entry === index - 1);
    if (!first || !last) return;
    const bar = grid.bars[last.songBar];
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    const found = findCleanJoin(
      { channels, sampleRate: buffer.sampleRate },
      bar.audioEnd,
      grid.bars[first.songBar].audioStart,
      (bar.audioEnd - bar.audioStart) / bar.beats,
    );
    previewNext.current = id;
    editCut((c) => setJoin(c, id, found));
  }

  // --- playing --------------------------------------------------------------

  const { transport, state } = useCutPlayer();
  const { transport: listener, state: listening } = useCutPlayer();
  const listenTl = useRef<CutTimeline>(EMPTY_TIMELINE);
  const previewNext = useRef<string | null>(null);
  /** The cut in the transport. Another one starts from its top. */
  const heardCut = useRef(cut.id);

  const preview = useCallback(
    (id: string) => {
      const index = timeline.parts.findIndex((p) => p.entry.id === id);
      const range = index > 0 ? joinWindow(timeline, index, 2, 2) : null;
      if (!range || !transport) return;
      listener?.pause();
      void transport.playRange(range);
    },
    [timeline, transport, listener],
  );

  const [practice, setPractice] = useState(DEFAULT_PRACTICE);
  function loop(index: number) {
    if (!transport) return;
    if (transport.looping) return transport.pause();
    const range = joinWindow(timeline, index, practice.bars, practice.bars);
    const ctx = getAudioContext();
    if (!range || !ctx) return;
    const first = timeline.bars[cutBarAt(timeline, range.from)]?.songBar ?? 0;
    listener?.pause();
    void transport.playRange({
      ...range,
      pass: (n) => {
        const rate = clampSpeed(passPercent(practice, n) / 100);
        const clicks = practice.countIn ? passCountIn(grid, first, rate) : [];
        return {
          rate,
          leadSec: clicks[0]?.leadSec ?? 0,
          onScheduled: (out, at) => {
            for (const c of clicks) scheduleClick(ctx, at(range.from) - c.leadSec, c.accent, out);
          },
        };
      },
    });
  }

  useEffect(() => {
    if (!transport) return;
    transport.setSound("original", soundFor(buffer, 0, timeline, cut.ending));
    transport.setCut(timeline, cut.ending);
    if (heardCut.current !== cut.id) transport.seek(0);
    heardCut.current = cut.id;
    // A changed join is played back at once, to hear what the change did.
    const id = previewNext.current;
    previewNext.current = null;
    if (id) preview(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `preview` changes with `timeline`
  }, [transport, timeline, cut.id, cut.ending, buffer]);

  // --- without the bass -----------------------------------------------------

  const noBassFile = useNoBassFile(songId);
  const [noBassWanted, setNoBassWanted] = useState(false);
  /** Decoded the first time it is asked for: it takes as much memory as the recording. */
  const [noBass, setNoBass] = useState<{ file: Blob; buffer: AudioBuffer } | null>(null);
  const noBassBuffer = noBass && noBass.file === noBassFile ? noBass.buffer : null;
  const noBassOn = noBassWanted && noBassBuffer !== null;
  useEffect(() => {
    if (!noBassWanted || !noBassFile) return;
    let cancelled = false;
    decodeAudio(noBassFile, getAudioContext() ?? undefined).then(
      (b) => !cancelled && setNoBass({ file: noBassFile, buffer: b }),
      (err) => {
        console.error("[cuts] could not read the no-bass track", err);
        if (!cancelled) setNoBassWanted(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [noBassWanted, noBassFile]);
  useEffect(() => {
    transport?.setSound("noBass", noBassBuffer && soundFor(noBassBuffer, 0, timeline, cut.ending));
  }, [transport, noBassBuffer, timeline, cut.ending]);
  useEffect(() => {
    transport?.selectSound(noBassOn ? "noBass" : "original");
  }, [transport, noBassOn]);

  // --- files ----------------------------------------------------------------

  const [filesOpen, setFilesOpen] = useState(false);
  const score = useRef<ScoreHandle | null>(null);
  const exportName = `${fileName(title, "Song")} - ${fileName(cut.name, "cut")}`;

  function saveAudio() {
    const from = noBassOn ? noBassBuffer : buffer;
    const channels = Array.from({ length: Math.min(2, from.numberOfChannels) }, (_, c) => from.getChannelData(c));
    const pcm = renderCut({ channels, sampleRate: from.sampleRate }, timeline, cut.ending);
    download(samplesToWav(pcm.channels, pcm.sampleRate), `${exportName}${noBassOn ? " (no bass)" : ""}.wav`);
  }
  async function saveTab() {
    const { bytes } = await builder.build(JSON.parse(tabParts), cut.name);
    download(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }), `${exportName}.gp`);
  }
  function loadSections(text: string): string {
    const segments = parseDetected(text);
    if (!segments) return "That isn’t a sections file. find-sections.sh makes one that ends in .sections.json.";
    if (!fitsRecording(segments, buffer.duration)) return "That file is for a recording of another length. Make it from the recording saved here.";
    const { doc: next, added } = addDetected(doc, snapDetected(songId, segments, grid), barCount);
    if (!added) return "Nothing was added: your sections already cover this song. Delete the ones you want replaced and load the file again.";
    update(() => next);
    return `${added} ${added === 1 ? "draft" : "drafts"} added. Check them against the song, then keep them.`;
  }

  const toggle = useCallback(() => {
    if (!transport) return;
    listener?.pause();
    if (transport.paused) void transport.play();
    else transport.pause();
  }, [transport, listener]);

  // The space bar should play, not press again what opened or closed the full tab.
  const playButton = useRef<HTMLButtonElement>(null);
  const openedId = useRef(playingId);
  useEffect(() => {
    if (openedId.current !== playingId) playButton.current?.focus({ preventScroll: true });
    openedId.current = playingId;
  }, [playingId]);

  function listenTo(s: SongSection) {
    if (!listener) return;
    if (!listener.paused) return listener.pause();
    transport?.pause();
    const tl = buildCutTimeline(
      { entries: [{ id: "listen", sectionId: s.id, join: { crossfadeMs: 0, nudgeMs: 0, timingMs: 0 } }], ending: DEFAULT_ENDING },
      [s],
      grid,
    );
    listenTl.current = tl;
    listener.setSound("original", { buffer, offsetSec: 0, tail: null });
    listener.setCut(tl, DEFAULT_ENDING);
    listener.seek(0);
    void listener.play();
  }

  const songTime = useCallback(() => {
    if (listener && !listener.paused) return cutToSong(listenTl.current, listener.currentTime)?.songSec ?? null;
    if (transport && !transport.paused) return cutToSong(timeline, transport.currentTime)?.songSec ?? null;
    return null;
  }, [listener, transport, timeline]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input, textarea, button, [role="dialog"]')) return;
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      } else if (!playingId && e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        e.preventDefault();
        cuts.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, cuts, playingId]);

  // --- the cut's tab --------------------------------------------------------

  const tabParts = useMemo(
    () =>
      JSON.stringify(
        timeline.parts.map((p, i) => {
          const bars = timeline.bars.filter((b) => b.entry === i);
          return { name: p.section.name, startBar: bars[0].songBar, endBar: bars[bars.length - 1].songBar + 1 };
        }),
      ),
    [timeline],
  );
  const [cutTab, setCutTab] = useState<CutTab | null>(null);
  useEffect(() => {
    const parts = JSON.parse(tabParts);
    if (!parts.length) return setCutTab(null);
    let cancelled = false;
    const timer = setTimeout(() => {
      builder
        .build(parts)
        .then((t) => !cancelled && setCutTab(t))
        .catch((err) => console.error("[cuts] could not write the cut's tab", err));
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [builder, tabParts]);

  // --- dragging into the cut ------------------------------------------------

  const rowRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  /** A drag ends in a click on what was dragged, which mustn't count as one. */
  const dragged = useRef(false);

  function gapAt(x: number, y: number): number | null {
    const row = rowRef.current;
    const box = row?.getBoundingClientRect();
    if (!row || !box || y < box.top - 30 || y > box.bottom + 30) return null;
    const blocks = [...row.querySelectorAll<HTMLElement>("[data-entry]")];
    const before = blocks.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.left + r.width / 2 < x;
    });
    return before.length;
  }

  function startDrag(e: React.PointerEvent, from: Omit<Drag, "x" | "y">) {
    dragged.current = false;
    // A finger scrolls. Tapping adds a section, and the arrows move a part.
    if (e.pointerType === "touch" || e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      if (!dragged.current && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      dragged.current = true;
      setDrag({ ...from, x: ev.clientX, y: ev.clientY });
      setDropAt(gapAt(ev.clientX, ev.clientY));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDrag(null);
      setDropAt(null);
      const at = ev.type === "pointerup" && dragged.current ? gapAt(ev.clientX, ev.clientY) : null;
      if (at !== null) {
        const { what } = from;
        // Parts the recording doesn't have aren't on screen, so count by entry.
        const gap = timeline.parts[at] ? cut.entries.indexOf(timeline.parts[at].entry) : cut.entries.length;
        editCut((c) =>
          "section" in what
            ? insertEntry(c, what.section.id, gap)
            : moveEntry(c, c.entries.indexOf(timeline.parts[what.index].entry), gap),
        );
      }
      // The click comes straight after this.
      setTimeout(() => (dragged.current = false), 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  const songLength = (grid.bars[barCount - 1]?.audioEnd ?? 0) - (grid.bars[0]?.audioStart ?? 0);
  const drafts = sections.filter((s) => s.draft).length;
  if (!transport) return null;

  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {timeline.parts.length ? (
          <CutScore
            className="flex-1"
            tab={cutTab}
            timeline={timeline}
            grid={grid}
            trackIndex={trackIndex}
            transport={transport}
            onSeek={(t) => transport.seek(t)}
            onHandle={(h) => (score.current = h)}
          />
        ) : (
          <Message
            title={sections.length ? "Build a cut from the sections below" : "Mark this song’s sections first"}
            detail={
              sections.length
                ? "Click a section to add it. The tab here will show only the bars in your cut."
                : "Its tab has no section marks. Choose “Add section”, or turn on “Edit sections” and drag along the bar numbers."
            }
          />
        )}
      </div>

      <div
        className={cn(
          "flex max-h-[58dvh] shrink-0 flex-col gap-3 overflow-y-auto border-t border-rule bg-paper px-3 py-3 md:px-5",
          playingId && "hidden",
        )}
      >
        {!grid.synced && (
          <p role="status" className="rounded-md bg-accent-wash px-4 py-2 text-sm text-accent">
            This song isn’t lined up with its recording yet, so bar lines, and joins with them, can be off. Open it in the player to line it up.
          </p>
        )}

        <section aria-label="Song sections" className="flex flex-col gap-1.5">
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            <h2 className="mr-auto text-[13px] font-semibold text-ink-muted">
              Song, {formatTime(songLength)}
              {editing && <span className="font-normal"> · drag along the bar numbers to mark a new section</span>}
            </h2>
            {sections.length === 0 && markers.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => update((d) => ({ ...d, sections: markers }))}>
                Use the tab’s marks
              </Button>
            )}
            {drafts > 0 && (
              <Button variant="secondary" size="sm" onClick={() => update((d) => confirmSections(d))}>
                Keep all {drafts} drafts
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={createAnySection}>
              <Plus className="h-4 w-4" /> Add section
            </Button>
            <Button
              variant={editing ? "default" : "secondary"}
              size="sm"
              aria-pressed={editing}
              disabled={!sections.length && !editing}
              onClick={() => {
                setEditing(!editing);
                setSectionId(null);
                listener?.pause();
              }}
            >
              {editing ? "Done" : <><Pencil className="h-3.5 w-3.5" /> Edit sections</>}
            </Button>
          </div>
          <SongTimeline
            grid={grid}
            sections={sections}
            hues={hues}
            editing={editing}
            selectedId={sectionId}
            usedIds={usedIds}
            songTime={songTime}
            onPick={(s) => !dragged.current && editCut((c) => insertEntry(c, s.id))}
            onDragStart={(e, s, hue) => startDrag(e, { what: { section: s }, name: s.name, hue })}
            onSelect={setSectionId}
            onResize={(id, change) =>
              update((d) => editSection(d, id, change, barCount), { merge: `resize ${id}` })
            }
            onCreate={createSection}
          />
          {section && (
            <SectionPanel
              section={section}
              grid={grid}
              usedIn={doc.cuts.reduce((n, c) => n + c.entries.filter((e) => e.sectionId === section.id).length, 0)}
              listening={listening.playing}
              onListen={() => listenTo(section)}
              onChange={(change) => update((d) => editSection(d, section.id, change, barCount))}
              onSplit={(at) => update((d) => splitSection(d, section.id, at))}
              onConfirm={() => update((d) => confirmSections(d, new Set([section.id])))}
              onDelete={() => {
                update((d) => removeSection(d, section.id));
                setSectionId(null);
              }}
            />
          )}
        </section>

        <section aria-label="My cut" className="flex flex-col gap-1.5">
          <CutHeader
            doc={doc}
            cut={cut}
            saved={doc.updatedAt ? SAVED[cuts.saved] : ""}
            duration={timeline.duration}
            canUndo={cuts.canUndo}
            onUndo={cuts.undo}
            onOpen={setActiveId}
            onRename={(name) => editCut((c) => ({ ...c, name }))}
            onNew={() => {
              const next = newCut(songId, `Cut ${doc.cuts.length + 1}`);
              update((d) => putCut(d.cuts.length ? d : putCut(d, cut), next));
              setActiveId(next.id);
            }}
            onDuplicate={() => {
              const next: SongCut = { ...cut, id: newId(), name: `${cut.name} copy`, entries: cut.entries.map((e) => ({ ...e, id: newId() })) };
              update((d) => putCut(d, next));
              setActiveId(next.id);
            }}
            onDelete={() => update((d) => removeCut(d, cut.id))}
            onSuggest={sections.length ? () => setSuggesting(!suggesting) : undefined}
          />
          {suggesting && (
            <SuggestPanel
              sections={sections}
              hueOf={hueOf}
              grid={grid}
              facts={facts}
              onUse={takeSuggestion}
              onClose={() => setSuggesting(false)}
            />
          )}
          <CutRow
            ref={rowRef}
            timeline={timeline}
            hueOf={hueOf}
            selectedId={entryId}
            rough={rough}
            dropAt={dropAt}
            transport={transport}
            onSelect={(id) => !dragged.current && setEntryId(id === entryId ? null : id)}
            onDragStart={(e, index, name, hue) => startDrag(e, { what: { index }, name, hue })}
          />
          {timeline.skipped.length > 0 && (
            <p className="text-sm text-ink-muted">
              {timeline.skipped.length === 1 ? "One part is" : `${timeline.skipped.length} parts are`} left out: the recording doesn’t have those bars.
            </p>
          )}
          {entryIndex >= 0 && (
            <JoinPanel
              timeline={timeline}
              index={entryIndex}
              score={(entryId && scores.get(entryId)) || null}
              onMove={(by) =>
                editCut((c) => {
                  const from = c.entries.findIndex((e) => e.id === entryId);
                  return moveEntry(c, from, by < 0 ? from - 1 : from + 2);
                })
              }
              onRemove={() => entryId && editCut((c) => removeEntry(c, entryId))}
              onJoin={(change) => {
                if (!entryId) return;
                previewNext.current = entryId;
                editCut((c) => setJoin(c, entryId, change), `join ${entryId}`);
              }}
              onPreview={() => entryId && preview(entryId)}
              onAutoNudge={() => entryId && autoNudge(entryId)}
            >
              {entryIndex > 0 && (
                <PracticePanel
                  plan={practice}
                  running={state.looping}
                  speed={speedToPercent(state.rate)}
                  onChange={(change) => setPractice((p) => ({ ...p, ...change }))}
                  onToggle={() => loop(entryIndex)}
                />
              )}
            </JoinPanel>
          )}
          {timeline.parts.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-6">
              <div className="flex min-h-11 items-center gap-3">
                <span className="text-sm font-medium">Ending</span>
                <Select
                  aria-label="How the cut ends"
                  value={cut.ending.type}
                  options={ENDINGS}
                  onChange={(type) => editCut((c) => ({ ...c, ending: { ...c.ending, type } }))}
                />
              </div>
              {cut.ending.type === "fade" && (
                <Stepper
                  label="Fade"
                  value={cut.ending.fadeSec}
                  format={(v) => `${v} s`}
                  step={1}
                  min={1}
                  max={FADE_LIMIT_SEC}
                  onChange={(fadeSec) => editCut((c) => ({ ...c, ending: { ...c.ending, fadeSec } }), "fade")}
                />
              )}
              {cut.ending.type === "song" && timeline.bars[timeline.bars.length - 1].songBar !== barCount - 1 && (
                <p className="text-sm text-ink-muted">
                  For this the cut has to end with the song’s last section. Until then it stops on the last bar.
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      <CutBar transport={transport} state={state} duration={timeline.duration} onToggle={toggle} playRef={playButton}>
        {noBassFile && (
          <Button
            variant={noBassWanted ? "default" : "secondary"}
            size="sm"
            aria-pressed={noBassWanted}
            onClick={() => setNoBassWanted(!noBassWanted)}
          >
            No bass
          </Button>
        )}
        {playingId ? (
          <Button variant="secondary" size="sm" onClick={() => onOpen()}>
            <Pencil className="h-3.5 w-3.5" /> Edit cut
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            title="Show only the tab, to play along"
            disabled={!timeline.parts.length}
            onClick={() => {
              listener?.pause();
              onOpen(cut.id);
            }}
          >
            <Maximize2 className="h-3.5 w-3.5" /> Full tab
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={() => setFilesOpen(true)}>
          <FolderDown className="h-4 w-4" /> Files
        </Button>
      </CutBar>
      <FilesDialog
        open={filesOpen}
        onOpenChange={setFilesOpen}
        songId={songId}
        songTitle={title}
        hasNoBass={noBassFile !== null}
        noBassOn={noBassOn}
        hasCut={timeline.parts.length > 0}
        onSaveAudio={saveAudio}
        onSaveTab={saveTab}
        onPrint={() => score.current && printTab(score.current)}
        onSections={loadSections}
      />

      {drag && (
        <div
          aria-hidden
          className={cn(blockClass(), "pointer-events-none fixed z-50 h-11 w-32 -translate-x-1/2 -translate-y-1/2 shadow-float !transition-none", dropAt === null && "opacity-60")}
          style={{ ...blockStyle(drag.hue), left: drag.x, top: drag.y }}
        >
          <span className="truncate">{drag.name}</span>
        </div>
      )}
    </>
  );
}

function CutHeader({
  doc,
  cut,
  saved,
  duration,
  canUndo,
  onUndo,
  onOpen,
  onRename,
  onNew,
  onDuplicate,
  onDelete,
  onSuggest,
}: {
  doc: CutsDoc;
  cut: SongCut;
  saved: string;
  duration: number;
  canUndo: boolean;
  onUndo: () => void;
  onOpen: (id: string) => void;
  onRename: (name: string) => void;
  onNew: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onSuggest?: () => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const kept = doc.cuts.some((c) => c.id === cut.id);
  const save = () => {
    if (name?.trim()) onRename(name.trim());
    setName(null);
  };
  return (
    <div className="flex min-h-9 items-center gap-1.5 md:gap-2">
      {name !== null ? (
        <Input
          autoFocus
          aria-label="Name of the cut"
          value={name}
          maxLength={60}
          className="h-9 w-56"
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setName(null);
          }}
        />
      ) : doc.cuts.length > 1 ? (
        <Select
          aria-label="Cut"
          value={cut.id}
          options={doc.cuts.map((c) => ({ value: c.id, label: c.name }))}
          onChange={onOpen}
        />
      ) : (
        <h2 className="truncate text-[15px] font-semibold">{cut.name}</h2>
      )}
      <span className="text-sm font-semibold">{formatTime(duration)}</span>
      <span role="status" className="mr-auto min-w-0 flex-1 truncate text-[13px] text-ink-muted" title={saved}>
        {saved}
      </span>
      <Button variant="secondary" size="sm" aria-label="Suggest a cut" className="max-md:w-9 max-md:px-0" disabled={!onSuggest} onClick={onSuggest}>
        <Sparkles className="h-4 w-4" /> <span className="max-md:hidden">Suggest</span>
      </Button>
      <Button variant="secondary" size="iconSm" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={onUndo}>
        <Undo2 className="h-4 w-4" />
      </Button>
      <Button variant="secondary" size="iconSm" aria-label="Rename the cut" title="Rename" disabled={!kept} onClick={() => setName(cut.name)}>
        <Pencil className="h-3.5 w-3.5" />
      </Button>
      <Button variant="secondary" size="iconSm" aria-label="Duplicate the cut" title="Duplicate" disabled={!kept} onClick={onDuplicate}>
        <Copy className="h-4 w-4" />
      </Button>
      <Button variant="secondary" size="iconSm" aria-label="Delete the cut" title="Delete" disabled={!kept} onClick={onDelete}>
        <Trash2 className="h-4 w-4" />
      </Button>
      <Button variant="secondary" size="sm" aria-label="New cut" className="max-md:w-9 max-md:px-0" disabled={!kept} onClick={onNew}>
        <Plus className="h-4 w-4" /> <span className="max-md:hidden">New cut</span>
      </Button>
    </div>
  );
}

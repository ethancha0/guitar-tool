"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, Download, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { midiName, VERDICT_WORD } from "@/features/player/data/playAlong/describe";
import { takeForFile, takeRate } from "@/features/player/data/playAlong/takeRecorder";
import { notesToCheck, type Take, type TakeNote } from "@/features/player/data/playAlong/takes";
import type { ListenMode, Sounding } from "@/features/player/data/playAlong/useTakePlayer";
import { encodeWav } from "@/features/player/data/playAlong/wav";
import { cn } from "@/lib/cn";

const MODES: Array<{ value: ListenMode; label: string }> = [
  { value: "bass", label: "Your bass" },
  { value: "song", label: "With the song" },
  { value: "written", label: "Written note" },
];

/** "Bars 9–12, 85%", with the speed when it was slowed down. */
function takeName(t: Take, newest: boolean): string {
  const bars = t.bars.from === t.bars.to ? `Bar ${t.bars.from}` : `Bars ${t.bars.from}–${t.bars.to}`;
  const rate = takeRate(t);
  const speed = rate === null || rate === 1 ? "" : ` at ${Math.round(rate * 100)}% speed`;
  return `${newest ? "Latest: " : ""}${bars}${speed}, ${t.accuracyPct}% right`;
}

/** What happened on a note, in plain words. */
export function noteStory({ note, result }: TakeNote): string {
  const where = note.bar ? `Bar ${note.bar}` : "This note";
  const name = note.timingOnly ? "muted note" : midiName(note.midi);
  if (result.verdict === "miss") return `${where}, ${name}: the app didn’t hear this one`;
  if (result.verdict === "wrong" && result.playedMidi !== null) {
    return `${where}, ${name}: you played ${midiName(result.playedMidi)}`;
  }
  return `${where}, ${name}: ${VERDICT_WORD[result.verdict].toLowerCase()}`;
}

function download(take: Take, title: string) {
  const { samples, aligned } = takeForFile(take);
  const url = URL.createObjectURL(
    new Blob([encodeWav([samples], take.sampleRate)], { type: "audio/wav" }),
  );
  const a = document.createElement("a");
  a.href = url;
  const song = title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Song";
  a.download = `${song} - my bass, bars ${take.bars.from}-${take.bars.to}${aligned ? "" : " (slowed)"}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Hearing a take back. Stands where the play-along strip does, so the score
 * below stays clear for tapping the notes.
 */
export function TakeReview({
  takes,
  take,
  selected,
  mode,
  sounding,
  title,
  onTake,
  onMode,
  onNote,
  onPlayAll,
  onStop,
  onClose,
}: {
  takes: readonly Take[];
  take: Take;
  selected: TakeNote | null;
  mode: ListenMode;
  sounding: Sounding;
  title: string;
  onTake: (id: number) => void;
  onMode: (m: ListenMode) => void;
  onNote: (n: TakeNote) => void;
  onPlayAll: () => void;
  onStop: () => void;
  onClose: () => void;
}) {
  const check = notesToCheck(take);
  const allClean = check === take.notes;
  const index = selected ? check.findIndex((n) => n.note.id === selected.note.id) : -1;
  const step = (dir: 1 | -1) => {
    if (index >= 0) return onNote(check[(index + dir + check.length) % check.length]);
    // From a note outside the list, or none: the nearest one in that direction.
    const at = selected?.note.audioTime ?? -Infinity;
    const next =
      dir === 1
        ? (check.find((n) => n.note.audioTime > at) ?? check[0])
        : ([...check].reverse().find((n) => n.note.audioTime < at) ?? check[check.length - 1]);
    onNote(next);
  };
  const playingAll = sounding?.note === "all";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <section
      aria-label="Review take"
      className="glass pointer-events-auto mx-auto flex min-h-14 max-w-[1240px] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[28px] px-4 py-1.5 text-sm"
    >
      {takes.length > 1 ? (
        <Select
          aria-label="Take"
          value={take.id}
          onChange={onTake}
          options={takes.map((t, i) => ({ value: t.id, label: takeName(t, i === 0) }))}
        />
      ) : (
        <span className="font-semibold">{takeName(take, false)}</span>
      )}

      <div role="group" aria-label="What to hear" className="flex rounded-full bg-ink/[0.07] p-0.5">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            aria-pressed={mode === m.value}
            onClick={() => onMode(m.value)}
            className={cn(
              "press h-9 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold text-ink-muted",
              mode === m.value && "bg-paper text-ink shadow-sm",
            )}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 basis-[260px] items-center gap-1">
        <Button
          variant="ghost"
          size="iconSm"
          aria-label={allClean ? "Previous note" : "Previous note to check"}
          onClick={() => step(-1)}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
        </Button>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label={allClean ? "Next note" : "Next note to check"}
          onClick={() => step(1)}
        >
          <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
        </Button>
        <span role="status" className="min-w-0 truncate" title={selected ? noteStory(selected) : undefined}>
          {selected ? noteStory(selected) : "Tap a note on the tab to hear it"}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <Button variant="secondary" size="sm" onClick={playingAll ? onStop : onPlayAll}>
          {playingAll ? (
            <Square className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
          {playingAll ? "Stop" : "Play all"}
        </Button>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label="Download your bass as a WAV file"
          title={
            takeRate(take) === 1
              ? "Download WAV. It starts at 0:00 of the song, so it lines up in GarageBand."
              : "Download WAV. Played slowed down, so it won’t line up with the song."
          }
          onClick={() => download(take, title)}
        >
          <Download className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </Button>
        <Button size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </section>
  );
}

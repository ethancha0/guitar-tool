"use client";

import { useEffect, useRef, useState } from "react";
import { openMidi, type ExpectedNote } from "../data/exercise";
import { isRightNote, isUnnamed, type NoteMatch } from "../data/match";
import { cn } from "@/lib/cn";

/** A note on the page: like the lab's, with an id and always on a string. */
export interface BoardNote {
  id: number;
  timeMs: number;
  midi: number | null;
  string: number;
}

const STRINGS = [4, 3, 2, 1];
const NAMES = ["", "E", "A", "D", "G"];
const ROW = 26;
const GAP = 58;
const TOP = 30;
const LEFT = 34;
const BOX = 24;
/** From the string names to the first beat. */
const INSET = 28;
const PLAYED_TOP = TOP + 3 * ROW + GAP;
const HEIGHT = PLAYED_TOP + 3 * ROW + 38;
const STEP_MS = 10;

type Tone = "tight" | "loose" | "off" | "vague" | "extra";
const toneOf = (m: NoteMatch): Tone => (isUnnamed(m) ? "vague" : m.band === "tight" ? "tight" : isRightNote(m) ? "loose" : "off");
const FILL: Record<Tone, string> = {
  tight: "fill-mark-mint stroke-mark-mint",
  loose: "fill-mark-yellow stroke-mark-yellow",
  off: "fill-mark-pink stroke-mark-pink",
  vague: "fill-paper stroke-ink-muted [stroke-dasharray:3_3]",
  extra: "fill-paper stroke-mark-pink [stroke-width:2]",
};
const LINE: Record<Tone, string> = { tight: "stroke-mark-mint", loose: "stroke-mark-yellow", off: "stroke-mark-pink", vague: "stroke-ink-muted", extra: "" };
const TONE_WORD: Record<Tone, string> = { tight: "on time", loose: "right note, a bit off", off: "wrong note", vague: "no clear pitch", extra: "extra note" };

/**
 * The written notes above, the played ones below, on one clock, with a line from each played
 * note to the written one the coach took it for. A line to the wrong note is the coach's mistake.
 */
export function LabTimeline({
  expected,
  marks,
  played,
  gone,
  bpm,
  beatsPerBar,
  selected,
  playheadMs,
  onSelect,
  onMove,
  onFret,
  onRemove,
  onAdd,
}: {
  expected: readonly ExpectedNote[];
  marks: readonly NoteMatch[];
  played: readonly BoardNote[];
  /** Played after the coach stopped listening. */
  gone: ReadonlySet<number>;
  bpm: number;
  beatsPerBar: number;
  selected: number | null;
  playheadMs: number | null;
  onSelect: (id: number | null) => void;
  onMove: (id: number, timeMs: number) => void;
  onFret: (id: number, by: number) => void;
  onRemove: (id: number) => void;
  onAdd: (timeMs: number, string: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setRoom(e.contentRect.width));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);

  const beatMs = 60000 / bpm;
  const last = expected[expected.length - 1];
  // Two beats of room after the end: people who hold a note too long end up there.
  const beats = Math.ceil((last.timeMs + last.lengthMs) / beatMs) + 2;
  const step = Math.min(...expected.slice(1).map((n, i) => n.timeMs - expected[i].timeMs)) / beatMs;
  const px = Math.max((BOX + 14) / step, (room - LEFT - INSET) / beats);
  const width = LEFT + beats * px + INSET;
  const x = (ms: number) => LEFT + INSET + (ms / beatMs) * px;
  const minMs = -beatMs / 4;
  const maxMs = beats * beatMs - beatMs / 4;
  const clamp = (ms: number) => Math.round(Math.max(minMs, Math.min(maxMs, ms)));
  const top = (s: number) => TOP + STRINGS.indexOf(s) * ROW;
  const bottom = (s: number) => PLAYED_TOP + STRINGS.indexOf(s) * ROW;

  const drag = useRef<{ id: number; fromX: number; fromMs: number } | null>(null);
  const markOf = new Map(marks.flatMap((m) => (m.played ? [[m.played.id, m] as const] : [])));

  return (
    <div ref={box} className="overflow-x-auto rounded-lg border border-rule bg-paper py-2">
      <svg width={width} height={HEIGHT} className="block select-none" aria-label="Written notes above, played notes below">
        <text x={10} y={12} className="fill-ink-muted text-[12px] font-semibold">Written</text>
        <text x={10} y={PLAYED_TOP - 18} className="fill-ink-muted text-[12px] font-semibold">Played</text>
        {Array.from({ length: beats }, (_, b) => (
          <g key={b}>
            {[TOP, PLAYED_TOP].map((y) => (
              <line key={y} x1={x(b * beatMs)} x2={x(b * beatMs)} y1={y - 6} y2={y + 3 * ROW + 6} className={b % beatsPerBar ? "stroke-rule" : "stroke-ink-muted"} />
            ))}
            <text x={x(b * beatMs)} y={HEIGHT - 6} textAnchor="middle" className="fill-ink-muted text-[11px]">{(b % beatsPerBar) + 1}</text>
          </g>
        ))}
        {STRINGS.map((s) => (
          <g key={s}>
            {[top(s), bottom(s)].map((y) => (
              <g key={y}>
                <text x={10} y={y + 4} className="fill-ink-muted text-[12px]">{NAMES[s]}</text>
                <line x1={LEFT} x2={width} y1={y} y2={y} className="stroke-rule" />
              </g>
            ))}
            <rect
              x={LEFT}
              y={bottom(s) - ROW / 2}
              width={width - LEFT}
              height={ROW}
              className="fill-transparent"
              onClick={() => onSelect(null)}
              onDoubleClick={(e) => onAdd(clamp(((e.nativeEvent.offsetX - LEFT - INSET) / px) * beatMs), s)}
            />
          </g>
        ))}
        {marks.map((m) => {
          const p = m.played && played.find((q) => q.id === m.played!.id);
          if (!p) return null;
          return <line key={m.expected.id} x1={x(m.expected.timeMs)} y1={top(m.expected.string) + BOX / 2} x2={x(p.timeMs)} y2={bottom(p.string) - BOX / 2} strokeWidth={2} className={cn("pointer-events-none opacity-60", LINE[toneOf(m)])} />;
        })}
        {expected.map((n) => {
          const m = marks.find((q) => q.expected.id === n.id);
          const missed = m?.verdict === "missed";
          return (
            <g key={n.id} aria-label={`Written: ${NAMES[n.string]} string fret ${n.fret}${m ? `, ${m.verdict}` : ""}`}>
              <rect x={x(n.timeMs) - BOX / 2} y={top(n.string) - BOX / 2} width={BOX} height={BOX} rx={7} className={cn("fill-paper", missed ? "stroke-mark-pink [stroke-width:2]" : "stroke-ink-muted")} />
              <text x={x(n.timeMs)} y={top(n.string) + 5} textAnchor="middle" className="fill-ink text-[13px] font-semibold">{n.fret}</text>
              {missed && <text x={x(n.timeMs)} y={TOP + 3 * ROW + 26} textAnchor="middle" className="fill-mark-pink text-[11px] font-semibold">missed</text>}
            </g>
          );
        })}
        {played.map((n) => {
          const m = markOf.get(n.id);
          const tone: Tone = m ? toneOf(m) : "extra";
          const fret = n.midi === null ? "?" : n.midi - openMidi(n.string);
          const lost = gone.has(n.id);
          return (
            <g
              key={n.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected === n.id}
              aria-label={`Played: ${NAMES[n.string]} string fret ${fret}, ${lost ? "too late to be heard" : TONE_WORD[tone]}. Arrow keys move it, Delete removes it.`}
              className={cn("cursor-grab touch-none outline-none [&:focus-visible>rect]:stroke-accent [&:focus-visible>rect]:[stroke-width:3]", lost && "opacity-35")}
              onFocus={() => onSelect(n.id)}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { id: n.id, fromX: e.clientX, fromMs: n.timeMs };
                onSelect(n.id);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d?.id === n.id && Math.abs(e.clientX - d.fromX) > 2) onMove(n.id, clamp(d.fromMs + ((e.clientX - d.fromX) / px) * beatMs));
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") onMove(n.id, clamp(n.timeMs - STEP_MS));
                else if (e.key === "ArrowRight") onMove(n.id, clamp(n.timeMs + STEP_MS));
                else if (e.key === "ArrowUp") onFret(n.id, 1);
                else if (e.key === "ArrowDown") onFret(n.id, -1);
                else if (e.key === "Delete" || e.key === "Backspace") onRemove(n.id);
                else return;
                e.preventDefault();
              }}
            >
              <rect x={x(n.timeMs) - BOX / 2} y={bottom(n.string) - BOX / 2} width={BOX} height={BOX} rx={7} className={cn(FILL[tone], selected === n.id && "!stroke-ink [stroke-width:3]")} />
              <text x={x(n.timeMs)} y={bottom(n.string) + 5} textAnchor="middle" className={cn("text-[13px] font-semibold", tone === "extra" || tone === "vague" ? "fill-ink" : "fill-paper")}>{fret}</text>
            </g>
          );
        })}
        {playheadMs !== null && <line x1={x(playheadMs)} x2={x(playheadMs)} y1={16} y2={HEIGHT - 22} strokeWidth={2} className="stroke-accent" />}
      </svg>
    </div>
  );
}

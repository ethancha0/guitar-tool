"use client";

import { useEffect, useRef } from "react";
import type { ExpectedGhost, ExpectedNote } from "../data/exercise";
import type { RingTail } from "../data/analyzeTake";
import { isRightNote, isUnnamed, type NoteMatch } from "../data/match";
import { cn } from "@/lib/cn";

const STRINGS = [4, 3, 2, 1];
const NAMES: Record<number, string> = { 1: "E", 2: "A", 3: "D", 4: "G" };
const TECH: Record<string, string> = { hammer: "h", pull: "p", slide: "/", slap: "T", pop: "P" };
const TECH_NAME: Record<string, string> = { hammer: "hammer-on", pull: "pull-off", slide: "slide", slap: "slap", pop: "pop" };

/**
 * The expected notes as a small tab, coloured as they are played: green tight,
 * yellow for the right note early or late (with the word under the first of a run when
 * it's well off), pink wrong or missed, a dashed outline when something was
 * played but no single note was heard, and a plus underneath for each note that
 * isn't in the tab. Each note also says it in text for
 * screen readers, so colour is never the only cue.
 */
export function MiniTab({
  notes,
  marks,
  beat,
  bpm,
  beatsPerBar,
  slips = 0,
  strays = [],
  rings = [],
  ghosts = [],
}: {
  notes: readonly ExpectedNote[];
  marks: readonly NoteMatch[];
  beat: number | null;
  bpm: number;
  beatsPerBar: number;
  /** Notes played that aren't in the tab, ms from its first beat. */
  strays?: readonly number[];
  /** Goes up on each wrong, missed or extra note; every change flashes the tab once. */
  slips?: number;
  /** Notes that kept sounding after they should have stopped, once the take is measured. */
  rings?: readonly RingTail[];
  /** Ghost notes: drawn, never graded. */
  ghosts?: readonly ExpectedGhost[];
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!slips || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    box.current?.animate([{ boxShadow: "inset 0 0 0 3px rgb(var(--mark-pink))" }, { boxShadow: "inset 0 0 0 3px transparent" }], { duration: 350, easing: "ease-out" });
  }, [slips]);
  if (!notes.length) return null;
  const beatMs = 60000 / bpm;
  const totalBeats = Math.max(beatsPerBar, Math.ceil((notes[notes.length - 1].timeMs + notes[notes.length - 1].lengthMs) / beatMs / beatsPerBar) * beatsPerBar);
  const pxPerBeat = 44;
  const width = totalBeats * pxPerBeat + 40;
  const rowH = 22;
  const byId = new Map(marks.map((m) => [m.expected.id, m]));
  // Only what's on this tab, so a first lesson isn't full of signs it doesn't use.
  const used = new Set<string>(notes.map((n) => n.technique));
  const legend = Object.entries(TECH_NAME).filter(([t]) => used.has(t)).map(([t, name]) => `${TECH[t]} ${name}`);
  if (marks.some(isUnnamed)) legend.push("dashed: no clear note, pluck one string");
  if (strays.length > 0) legend.push("pink +: extra note");
  if (ghosts.length > 0) legend.push("x ghost note (not graded)");
  const shift = (m: NoteMatch | undefined) => (!m || !isRightNote(m) || isUnnamed(m) || m.band !== "off" || !m.offsetMs ? null : m.offsetMs > 0 ? "late" : "early");
  if (rings.length > 0) legend.push("pink dots: kept ringing");

  return (
    <div ref={box} className="overflow-x-auto rounded-lg border border-rule p-3" role="img" aria-label="The exercise as tab">
      <svg width={width} height={rowH * 4 + 20} className="block">
        {STRINGS.map((s, i) => (
          <g key={s}>
            <text x={2} y={12 + i * rowH + 4} className="fill-ink-muted text-[11px]">
              {NAMES[s]}
            </text>
            <line x1={20} x2={width} y1={12 + i * rowH} y2={12 + i * rowH} className="stroke-rule" strokeWidth={1} />
          </g>
        ))}
        {Array.from({ length: totalBeats / beatsPerBar + 1 }, (_, b) => (
          <line key={b} x1={24 + b * beatsPerBar * pxPerBeat} x2={24 + b * beatsPerBar * pxPerBeat} y1={12} y2={12 + 3 * rowH} className="stroke-ink-muted" strokeWidth={1} />
        ))}
        {beat !== null && beat >= 0 && (
          <line x1={24 + beat * pxPerBeat} x2={24 + beat * pxPerBeat} y1={4} y2={rowH * 4} className="stroke-accent" strokeWidth={2} />
        )}
        {rings.map((r) => {
          const n = notes.find((q) => q.id === r.expectedId);
          if (!n) return null;
          const y = 12 + STRINGS.indexOf(n.string) * rowH;
          const x = (ms: number) => 30 + (ms / beatMs) * pxPerBeat;
          return (
            <path
              key={`r${n.id}`}
              d={`M${x(n.timeMs)} ${y}H${Math.min(width, x(r.toMs))}`}
              className="stroke-[rgb(var(--mark-pink))]"
              strokeWidth={5}
              strokeLinecap="round"
              strokeDasharray="1 8"
              aria-label={`${NAMES[n.string]} string fret ${n.fret}: kept ringing`}
            />
          );
        })}
        {strays.map((ms, i) => (
          <text
            key={`x${i}`}
            x={30 + (ms / beatMs) * pxPerBeat}
            y={12 + 3 * rowH + 25}
            textAnchor="middle"
            className="fill-[rgb(var(--mark-pink))] text-[15px] font-bold"
            aria-label="Extra note, not in the tab"
          >
            +
          </text>
        ))}
        {ghosts.map((g, i) => (
          <text
            key={`g${i}`}
            x={30 + (g.timeMs / beatMs) * pxPerBeat}
            y={12 + STRINGS.indexOf(g.string) * rowH + 4}
            textAnchor="middle"
            className="fill-ink-muted text-[12px] font-semibold"
            aria-label={`${NAMES[g.string]} string ghost note`}
          >
            x
          </text>
        ))}
        {notes.map((n, i) => {
          const m = byId.get(n.id);
          const off = shift(m);
          const x = 24 + (n.timeMs / beatMs) * pxPerBeat + 6;
          const y = 12 + STRINGS.indexOf(n.string) * rowH;
          const tone = !m || (!m.final && !m.played) ? "idle" : isUnnamed(m) ? "vague" : m.band === "tight" ? "tight" : isRightNote(m) ? "loose" : "off";
          const label = `${NAMES[n.string]} string fret ${n.fret}${m?.final || m?.played ? `: ${isUnnamed(m) ? "no clear note" : m.verdict === "hit" ? m.band : m.verdict}` : ""}`;
          return (
            <g key={n.id} aria-label={label}>
              <rect
                x={x - 9}
                y={y - 9}
                width={18}
                height={18}
                rx={5}
                className={cn(
                  tone === "idle" && "fill-paper stroke-rule",
                  tone === "vague" && "fill-paper stroke-ink-muted [stroke-dasharray:3_3]",
                  tone === "tight" && "fill-[rgb(var(--mark-mint))] stroke-[rgb(var(--mark-mint))]",
                  tone === "loose" && "fill-[rgb(var(--mark-yellow))] stroke-[rgb(var(--mark-yellow))]",
                  tone === "off" && "fill-[rgb(var(--mark-pink))] stroke-[rgb(var(--mark-pink))]",
                )}
              />
              <text x={x} y={y + 4} textAnchor="middle" className={cn("text-[12px] font-semibold", tone === "idle" ? "fill-ink" : tone === "vague" ? "fill-ink-muted" : "fill-paper")}>
                {n.fret}
              </text>
              {off && off !== shift(byId.get(notes[i - 1]?.id)) && (
                <text x={x} y={12 + 3 * rowH + 25} textAnchor="middle" className="fill-ink-muted text-[11px]">
                  {off}
                </text>
              )}
              {n.technique !== "pluck" && (
                <text x={x - 14} y={y - 8} className="fill-ink-muted text-[10px]">
                  {TECH[n.technique]}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <p className="mt-1 text-[12px] text-ink-muted">{["Green: on time", "yellow: right note, early or late", "pink: wrong or missed", ...legend].join(" · ")}</p>
    </div>
  );
}

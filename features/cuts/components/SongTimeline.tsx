"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import type { SongSection } from "../data/cutTypes";
import { barsDuration, type SongGrid } from "../data/songGrid";
import { blockClass, blockStyle, formatTime } from "./SectionBlock";

const LANE_PX = 44;

/** Sections that overlap go on lines of their own. */
function lanes(sections: readonly SongSection[]): number[] {
  const ends: number[] = [];
  return sections.map((s) => {
    let lane = ends.findIndex((end) => end <= s.startBar);
    if (lane < 0) lane = ends.length;
    ends[lane] = s.endBar;
    return lane;
  });
}

/**
 * The whole song, its sections as blocks at their real length. While editing, a block is
 * selected by a click, its ends are dragged to bar lines, and dragging along the ruler makes
 * a new one. Otherwise a click or a drag puts the section in the cut.
 */
export function SongTimeline({
  grid,
  sections,
  hues,
  editing,
  selectedId,
  usedIds,
  songTime,
  onPick,
  onDragStart,
  onSelect,
  onResize,
  onCreate,
}: {
  grid: SongGrid;
  sections: readonly SongSection[];
  hues: readonly number[];
  editing: boolean;
  selectedId: string | null;
  usedIds: ReadonlySet<string>;
  /** Where the recording is, for the playhead. Null while nothing plays. */
  songTime: (() => number | null) | null;
  onPick: (section: SongSection) => void;
  onDragStart: (e: React.PointerEvent, section: SongSection, hue: number) => void;
  onSelect: (id: string) => void;
  onResize: (id: string, change: { startBar?: number; endBar?: number }) => void;
  onCreate: (startBar: number, endBar: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const [marking, setMarking] = useState<{ from: number; to: number } | null>(null);

  const { bars } = grid;
  const start = bars[0]?.audioStart ?? 0;
  const total = Math.max(0.001, (bars[bars.length - 1]?.audioEnd ?? 1) - start);
  const at = useMemo(
    () => (bar: number) => {
      const t = bars[bar]?.audioStart ?? bars[bars.length - 1]?.audioEnd ?? 0;
      return ((t - start) / total) * 100;
    },
    [bars, start, total],
  );
  const lane = useMemo(() => lanes(sections), [sections]);
  const laneCount = Math.max(1, ...lane.map((l) => l + 1));

  /** The bar line nearest to a place on screen. */
  function lineAt(clientX: number): number {
    const box = trackRef.current!.getBoundingClientRect();
    const t = start + ((clientX - box.left) / box.width) * total;
    let best = 0;
    for (let i = 0; i <= bars.length; i++) {
      const line = (n: number) => bars[n]?.audioStart ?? bars[bars.length - 1].audioEnd;
      if (Math.abs(line(i) - t) < Math.abs(line(best) - t)) best = i;
    }
    return best;
  }

  function dragEdge(e: React.PointerEvent, id: string, edge: "startBar" | "endBar") {
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    onSelect(id);
    const move = (ev: PointerEvent) => onResize(id, { [edge]: lineAt(ev.clientX) });
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  useEffect(() => {
    if (!songTime) return;
    let frame = 0;
    const tick = () => {
      const t = songTime();
      const head = headRef.current;
      if (head) {
        head.style.opacity = t === null ? "0" : "1";
        if (t !== null) head.style.left = `${((t - start) / total) * 100}%`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [songTime, start, total]);

  const every = [1, 2, 4, 8, 16, 32].find((n) => bars.length / n <= 24) ?? 64;

  return (
    <div className="overflow-x-auto pb-1">
      <div ref={trackRef} className={cn("relative", editing ? "min-w-[720px]" : "min-w-[640px]")}>
        <div className="relative rounded-[10px] bg-ink/[0.05]" style={{ height: laneCount * LANE_PX }}>
          {sections.map((s, i) => {
            const left = at(s.startBar);
            const seconds = barsDuration(grid, s.startBar, s.endBar);
            const label = `${s.name}, bars ${s.startBar + 1} to ${s.endBar}, ${formatTime(seconds)}`;
            return (
              <div
                key={s.id}
                className="absolute p-px"
                style={{
                  left: `${left}%`,
                  width: `${at(s.endBar) - left}%`,
                  top: lane[i] * LANE_PX,
                  height: LANE_PX,
                }}
              >
                <button
                  type="button"
                  aria-label={editing ? `Edit ${label}` : `Add ${label} to the cut`}
                  aria-pressed={editing ? s.id === selectedId : undefined}
                  title={label}
                  style={blockStyle(hues[i])}
                  className={cn(
                    blockClass({ draft: s.draft, selected: editing && s.id === selectedId }),
                    "h-full w-full",
                    !editing && "md:cursor-grab",
                  )}
                  onPointerDown={(e) => !editing && onDragStart(e, s, hues[i])}
                  onClick={() => (editing ? onSelect(s.id) : onPick(s))}
                >
                  <span className="truncate">{s.name}</span>
                  {!editing && usedIds.has(s.id) && (
                    <span aria-hidden className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-ink/60" />
                  )}
                </button>
                {editing && s.id === selectedId && (
                  <>
                    {(["startBar", "endBar"] as const).map((edge) => (
                      <span
                        key={edge}
                        aria-hidden
                        className={cn(
                          "absolute inset-y-0 z-10 w-3 cursor-ew-resize touch-none",
                          "after:absolute after:inset-y-2 after:left-1 after:w-1 after:rounded-full after:bg-ink",
                          edge === "startBar" ? "-left-1.5" : "-right-1.5",
                        )}
                        onPointerDown={(e) => dragEdge(e, s.id, edge)}
                      />
                    ))}
                  </>
                )}
              </div>
            );
          })}
          {marking && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 rounded-[10px] border-2 border-ink/60"
              style={{
                left: `${at(Math.min(marking.from, marking.to))}%`,
                width: `${Math.abs(at(marking.to) - at(marking.from))}%`,
              }}
            />
          )}
          <div
            ref={headRef}
            aria-hidden
            className="pointer-events-none absolute -bottom-1 -top-1 w-0.5 -translate-x-1/2 rounded-full bg-accent opacity-0"
          />
        </div>
        {/* Bar numbers. While editing, drag along them to make a section. */}
        <div
          className={cn(
            "relative h-6 select-none text-xs leading-6 text-ink-muted",
            editing && "cursor-crosshair touch-none",
          )}
          onPointerDown={(e) => {
            if (!editing) return;
            const from = lineAt(e.clientX);
            e.currentTarget.setPointerCapture(e.pointerId);
            setMarking({ from, to: from });
          }}
          onPointerMove={(e) => marking && setMarking({ ...marking, to: lineAt(e.clientX) })}
          onPointerUp={() => {
            if (marking && marking.from !== marking.to) {
              onCreate(Math.min(marking.from, marking.to), Math.max(marking.from, marking.to));
            }
            setMarking(null);
          }}
          onPointerCancel={() => setMarking(null)}
        >
          {bars.map(
            (b) =>
              b.index % every === 0 && (
                <span key={b.index} className="absolute border-l border-ink/20 pl-1" style={{ left: `${at(b.index)}%` }}>
                  {b.index + 1}
                </span>
              ),
          )}
        </div>
      </div>
    </div>
  );
}

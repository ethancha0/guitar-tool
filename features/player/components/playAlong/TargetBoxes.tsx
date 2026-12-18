"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  noteTimeMap,
  type Grade,
  type NoteSound,
  type TakeAnalysis,
} from "@/features/player/data/playAlong/takeAnalysis";
import { cn } from "@/lib/cn";

export const GRADE_COLOR: Record<Grade, string> = {
  green: "rgb(var(--mark-mint))",
  yellow: "rgb(var(--mark-yellow))",
  red: "rgb(var(--mark-pink))",
};
export const GRADE_WORD: Record<Grade, string> = { green: "good", yellow: "a little off", red: "needs work" };

/** An earlier take, drawn faded behind this one. */
export interface CompareLine {
  envelopeDb: Float32Array;
  hopSec: number;
  /** Its time → this take's time, matched by shared notes. */
  toThis: (t: number) => number;
}

const HEIGHT = 196;
const PAD_TOP = 14;
const PAD_BOTTOM = 22;
const MIN_SPAN_SEC = 0.8;
/** Shown at first, so notes are wide enough to tap. */
const START_SPAN_SEC = 8;
/** dB range drawn under the typical note. */
const RANGE_DB = 36;

interface View {
  from: number;
  span: number;
}

/**
 * The take's loudness over time, with the tab's target box for each note
 * behind it: the box starts where the note was due, is as wide as its written
 * length, and as tall as the take's typical note. One glance shows which notes
 * were early or late, weak, cut short or left ringing.
 */
export function TargetBoxes({
  analysis,
  selectedId,
  onSelect,
  playheadSec = null,
  compare = null,
  noteLabel,
}: {
  analysis: TakeAnalysis;
  selectedId: number | null;
  onSelect: (note: NoteSound) => void;
  /** Where replay is, take seconds; the view follows it. */
  playheadSec?: number | null;
  compare?: CompareLine | null;
  /** Spoken name of a note, e.g. "Bar 3, beat 2". */
  noteLabel: (note: NoteSound) => string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { notes, envelopeDb, hopSec } = analysis;
  const extent = useMemo(() => {
    const first = notes[0]?.dueSec ?? 0;
    const last = notes.reduce((m, n) => Math.max(m, n.dueSec + n.lengthSec, (n.startSec ?? 0) + (n.heldSec ?? 0)), first);
    return { from: Math.max(0, first - 0.5), to: Math.min(envelopeDb.length * hopSec, last + 0.6) };
  }, [notes, envelopeDb.length, hopSec]);
  const full = Math.max(MIN_SPAN_SEC, extent.to - extent.from);
  const [view, setView] = useState<View>({ from: extent.from, span: Math.min(full, START_SPAN_SEC) });
  useEffect(() => setView({ from: extent.from, span: Math.min(full, START_SPAN_SEC) }), [extent.from, full]);

  const clampView = useCallback(
    (v: View): View => {
      const span = Math.max(MIN_SPAN_SEC, Math.min(full, v.span));
      const from = Math.max(extent.from, Math.min(extent.from + full - span, v.from));
      return { from, span };
    },
    [extent.from, full],
  );

  // Follow replay: keep the playhead in the left part of the view.
  useEffect(() => {
    if (playheadSec === null) return;
    setView((v) =>
      playheadSec < v.from || playheadSec > v.from + v.span * 0.85
        ? clampView({ from: playheadSec - v.span * 0.2, span: v.span })
        : v,
    );
  }, [playheadSec, clampView]);

  // Loudness scale: the typical note near the top, the quiet floor at the bottom.
  const peaks = notes.filter((n) => n.peakDb !== null).map((n) => n.peakDb!);
  const typical = analysis.typicalDb ?? (peaks.length ? Math.max(...peaks) : -20);
  const top = Math.max(typical + 8, peaks.length ? Math.max(...peaks) + 2 : typical + 8);
  const bottom = Math.max(analysis.floorDb, typical - RANGE_DB);
  const plotH = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const y = (db: number) => PAD_TOP + plotH * (1 - (Math.max(bottom, Math.min(top, db)) - bottom) / (top - bottom || 1));
  const x = (t: number) => ((t - view.from) / view.span) * width;
  const baseY = HEIGHT - PAD_BOTTOM;

  /** Loudest point in each pixel column, so peaks never vanish at any zoom. */
  const line = useMemo(() => {
    const cols = new Float32Array(width).fill(-Infinity);
    const a = Math.max(0, Math.floor(view.from / hopSec));
    const b = Math.min(envelopeDb.length, Math.ceil((view.from + view.span) / hopSec));
    for (let f = a; f < b; f++) {
      const c = Math.floor((((f * hopSec - view.from) / view.span) * width));
      if (c >= 0 && c < width && envelopeDb[f] > cols[c]) cols[c] = envelopeDb[f];
    }
    return path(cols, y);
    // `y` follows the scale values listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envelopeDb, hopSec, view, width, top, bottom]);

  const ghost = useMemo(() => {
    if (!compare) return null;
    const cols = new Float32Array(width).fill(-Infinity);
    const env = compare.envelopeDb;
    for (let f = 0; f < env.length; f++) {
      const t = compare.toThis(f * compare.hopSec);
      if (t < view.from || t > view.from + view.span) continue;
      const c = Math.floor(((t - view.from) / view.span) * width);
      if (c >= 0 && c < width && env[f] > cols[c]) cols[c] = env[f];
    }
    return path(cols, y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, view, width, top, bottom]);

  // --- gestures ----------------------------------------------------------------

  const zoomAt = useCallback(
    (factor: number, atX = width / 2) =>
      setView((v) => {
        const at = v.from + (atX / width) * v.span;
        const span = v.span * factor;
        return clampView({ from: at - (atX / width) * span, span });
      }),
    [width, clampView],
  );

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // A trackpad pinch arrives as a wheel with ctrl held.
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        zoomAt(Math.exp(e.deltaY * 0.01), e.clientX - rect.left);
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        setView((v) => clampView({ from: v.from + (e.deltaX / width) * v.span, span: v.span }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, clampView, width]);

  const pointers = useRef(new Map<number, number>());
  const gesture = useRef<{ view: View; x: number; dist: number | null; moved: boolean } | null>(null);
  const onDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, e.clientX);
    const xs = [...pointers.current.values()];
    gesture.current = {
      view,
      x: xs.reduce((a, b) => a + b, 0) / xs.length,
      dist: xs.length === 2 ? Math.abs(xs[0] - xs[1]) : null,
      moved: false,
    };
  };
  const onMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, e.clientX);
    const g = gesture.current;
    const xs = [...pointers.current.values()];
    const mid = xs.reduce((a, b) => a + b, 0) / xs.length;
    if (Math.abs(mid - g.x) > 4) g.moved = true;
    if (xs.length === 2 && g.dist) {
      const dist = Math.max(8, Math.abs(xs[0] - xs[1]));
      const span = g.view.span * (g.dist / dist);
      const rect = boxRef.current!.getBoundingClientRect();
      const at = g.view.from + ((g.x - rect.left) / width) * g.view.span;
      setView(clampView({ from: at - ((mid - rect.left) / width) * span, span }));
      g.moved = true;
    } else if (xs.length === 1 && g.moved) {
      setView(clampView({ from: g.view.from - ((mid - g.x) / width) * g.view.span, span: g.view.span }));
    }
  };
  const onUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      const g = gesture.current;
      gesture.current = null;
      // Let a tap through to the note under it; swallow the end of a drag.
      if (g?.moved) e.preventDefault();
      dragged.current = g?.moved ?? false;
    } else onDown(e);
  };
  const dragged = useRef(false);

  const visible = notes.filter((n) => {
    const end = Math.max(n.dueSec + n.lengthSec, (n.startSec ?? n.dueSec) + (n.heldSec ?? 0));
    return end >= view.from && n.dueSec - 0.1 <= view.from + view.span;
  });
  const typicalY = y(typical);

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={boxRef}
        className="relative w-full touch-pan-y select-none overflow-hidden rounded-lg bg-ink/[0.04]"
        style={{ height: HEIGHT }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <svg width={width} height={HEIGHT} role="img" aria-label="Your loudness over time, with a target box for each note">
          <line x1={0} x2={width} y1={baseY} y2={baseY} stroke="rgb(var(--rule))" />
          {visible.map((n) => {
            const left = x(n.dueSec);
            const w = Math.max(3, x(n.dueSec + n.lengthSec) - left);
            const color = GRADE_COLOR[n.grade];
            const selected = n.id === selectedId;
            const hitEnd = Math.max(n.dueSec + n.lengthSec, (n.startSec ?? n.dueSec) + (n.heldSec ?? 0));
            return (
              <g
                key={n.id}
                role="button"
                tabIndex={0}
                aria-pressed={selected}
                aria-label={`${noteLabel(n)}: ${GRADE_WORD[n.grade]}`}
                className="cursor-pointer outline-none [&:focus-visible>rect:first-child]:stroke-accent"
                onClick={() => {
                  if (dragged.current) {
                    dragged.current = false;
                    return;
                  }
                  onSelect(n);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(n);
                  }
                }}
              >
                <rect
                  x={left}
                  y={typicalY}
                  width={w}
                  height={baseY - typicalY}
                  fill={color}
                  fillOpacity={selected ? 0.28 : 0.13}
                  stroke={color}
                  strokeOpacity={selected ? 1 : 0.55}
                  strokeWidth={selected ? 2 : 1}
                  rx={2}
                />
                {n.startSec !== null && (
                  <circle cx={x(n.startSec)} cy={baseY + 7} r={3} fill={color} />
                )}
                {/* A wider, invisible target than the box, so short notes are easy to tap. */}
                <rect
                  x={x(n.dueSec - 0.04)}
                  y={0}
                  width={Math.max(14, x(hitEnd) - x(n.dueSec - 0.04))}
                  height={HEIGHT}
                  fill="transparent"
                />
              </g>
            );
          })}
          {ghost && <path d={ghost} fill="none" stroke="rgb(var(--ink-muted))" strokeOpacity={0.45} strokeWidth={1.25} strokeDasharray="3 3" pointerEvents="none" />}
          <path d={line} fill="none" stroke="rgb(var(--ink))" strokeWidth={1.5} strokeLinejoin="round" pointerEvents="none" />
          {playheadSec !== null && playheadSec >= view.from && playheadSec <= view.from + view.span && (
            <line x1={x(playheadSec)} x2={x(playheadSec)} y1={0} y2={HEIGHT} stroke="rgb(var(--accent))" strokeWidth={2} pointerEvents="none" />
          )}
        </svg>
      </div>
      <div className="flex items-center justify-between gap-2 text-[13px] text-ink-muted">
        <span>
          Line: your loudness{compare ? ". Dashed: the take before" : ""}. Boxes: where each note should be. Dot: where you played it.
        </span>
        <span className="flex shrink-0 items-center">
          <Button variant="ghost" size="iconSm" aria-label="Zoom out" onClick={() => zoomAt(1.6)}>
            <ZoomOut className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="iconSm" aria-label="Zoom in" onClick={() => zoomAt(1 / 1.6)}>
            <ZoomIn className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="iconSm"
            aria-label="Show the whole take"
            className={cn(view.span >= full - 1e-3 && "opacity-40")}
            onClick={() => setView({ from: extent.from, span: full })}
          >
            <Maximize2 className="h-4 w-4" />
          </Button>
        </span>
      </div>
    </div>
  );
}

/** An SVG path through one value per pixel column, skipping empty columns. */
function path(cols: Float32Array, y: (db: number) => number): string {
  let d = "";
  let pen = false;
  for (let c = 0; c < cols.length; c++) {
    if (!Number.isFinite(cols[c])) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${c} ${y(cols[c]).toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** The earlier take's line, laid onto this take by the notes both share. */
export function compareLine(prev: TakeAnalysis, cur: TakeAnalysis): CompareLine | null {
  const due = new Map(cur.notes.map((n) => [n.id, n.dueSec]));
  const pairs = prev.notes
    .filter((n) => due.has(n.id))
    .map((n) => [n.dueSec, due.get(n.id)!] as const);
  const toThis = noteTimeMap(pairs);
  return toThis ? { envelopeDb: prev.envelopeDb, hopSec: prev.hopSec, toThis } : null;
}

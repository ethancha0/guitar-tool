"use client";

/**
 * A session's sound. Small, all of it, to get about in; large, the minute or so
 * where a clip's ends are set.
 */

import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { snapTo } from "@/features/studio/data/edit";
import { clock, tickText, ticks } from "@/features/studio/components/time";
import { clipSpan, MAX_CLIP_SEC, MIN_CLIP_SEC, PEAKS_PER_SEC, type Span } from "../data/session";

const SNAP_PX = 7;
/** Less than this is a press, not a drag. */
const DRAG_PX = 5;

function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return { box, width };
}

/** Follows the pointer until it lets go. */
function follow(e: React.PointerEvent, move: (ev: PointerEvent) => void, done?: (ev: PointerEvent) => void) {
  const id = e.pointerId;
  const on = (ev: PointerEvent) => ev.pointerId === id && move(ev);
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener("pointermove", on);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    done?.(ev);
  };
  window.addEventListener("pointermove", on);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

const Wave = memo(function Wave({ peaks, view, width, height, played, bars }: { peaks: Float32Array; view: Span; width: number; height: number; played: readonly Span[]; bars?: readonly number[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const look = () => setDark(!!ref.current?.closest(".dark"));
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || !width) return;
    const scale = window.devicePixelRatio || 1;
    el.width = Math.round(width * scale);
    el.height = Math.round(height * scale);
    const c = el.getContext("2d")!;
    c.scale(scale, scale);
    const css = getComputedStyle(el);
    const color = (name: string, alpha = 1) => `rgb(${css.getPropertyValue(name)} / ${alpha})`;
    const span = view.to - view.from;
    c.fillStyle = color("--fill");
    c.beginPath();
    c.roundRect(0, 0, width, height, 10);
    c.fill();
    c.fillStyle = color("--ink", 0.18);
    for (const sec of bars ?? []) if (sec >= view.from && sec <= view.to) c.fillRect(((sec - view.from) / span) * width, 0, 1, height);
    // Its loudest moment fills the height, or a quiet bass would be a flat line.
    let loudest = 0.001;
    for (const v of peaks) if (v > loudest) loudest = v;
    const [on, off] = [color("--ink"), color("--ink-muted", 0.45)];
    const half = height / 2 - 3;
    let k = 0;
    for (let x = 0; x < width; x += 3) {
      const sec = view.from + (x / width) * span;
      const a = Math.floor(sec * PEAKS_PER_SEC);
      const b = Math.max(a + 1, Math.floor((sec + (3 / width) * span) * PEAKS_PER_SEC));
      let v = 0;
      for (let i = Math.max(0, a); i < Math.min(peaks.length, b); i++) if (peaks[i] > v) v = peaks[i];
      while (k < played.length && played[k].to < sec) k += 1;
      c.fillStyle = k < played.length && played[k].from <= sec ? on : off;
      const h = Math.max(0.5, (v / loudest) * half);
      c.fillRect(x, height / 2 - h, 2, h * 2);
    }
  }, [peaks, view, width, height, played, bars, dark]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
});

const pctIn = (view: Span) => (sec: number) => `${((sec - view.from) / (view.to - view.from)) * 100}%`;

function Block({ span, view, className }: { span: Span; view: Span; className: string }) {
  const from = Math.max(view.from, span.from);
  const to = Math.min(view.to, span.to);
  if (to <= from) return null;
  const pct = pctIn(view);
  return <span aria-hidden className={cn("pointer-events-none absolute", className)} style={{ left: pct(from), right: `calc(100% - ${pct(to)})` }} />;
}

interface Shared {
  peaks: Float32Array;
  length: number;
  played: readonly Span[];
  marks: readonly number[];
  clips: readonly Span[];
  picked: Span | null;
  positionSec: number;
}

/** All of it. A press goes there. */
export function Overview(p: Shared & { view: Span; onGo: (sec: number) => void; onMark: (sec: number) => void }) {
  const { box, width } = useWidth();
  const all = { from: 0, to: p.length };
  const [whole] = useState(all);
  const view = whole.to === p.length ? whole : all;
  const pct = pctIn(view);
  const secAt = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(p.length, ((x - r.left) / r.width) * p.length));
  };
  return (
    <div>
      <div className="relative h-7">
        {p.marks.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => p.onMark(m)}
            aria-label={`Moment you marked at ${clock(m)}`}
            title={`Marked at ${clock(m)}`}
            className="absolute bottom-0 grid h-7 w-6 -translate-x-1/2 place-items-end justify-items-center rounded-md hover:bg-ink/[0.07] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
            style={{ left: pct(m) }}
          >
            <span aria-hidden className="mb-1 h-2.5 w-2.5 rotate-45 rounded-[2px] bg-accent" />
          </button>
        ))}
      </div>
      <div
        ref={box}
        className="relative h-14 cursor-pointer touch-none select-none"
        onPointerDown={(e) => {
          if (e.button) return;
          e.preventDefault();
          p.onGo(secAt(e.clientX));
          follow(e, (ev) => p.onGo(secAt(ev.clientX)));
        }}
      >
        <Wave peaks={p.peaks} view={view} width={width} height={56} played={p.played} />
        <Block span={p.view} view={view} className="inset-y-0 rounded-md bg-ink/[0.08] ring-1 ring-ink/40" />
        {p.clips.map((c) => (
          <Block key={c.from + c.to} span={c} view={view} className="-bottom-1.5 h-1 min-w-1 rounded-full bg-ink" />
        ))}
        {p.picked && <Block span={p.picked} view={view} className="inset-y-0 min-w-0.5 rounded-sm bg-accent/30" />}
        <span aria-hidden className="pointer-events-none absolute -inset-y-1 -ml-px w-0.5 bg-accent" style={{ left: pct(p.positionSec) }} />
      </div>
    </div>
  );
}

/** Up close. Drag across it to pick a stretch, drag an end to move it, press to go there. */
export function CloseUp(p: Shared & { view: Span; bars: ReadonlyArray<{ sec: number; bar: number }>; onView: (v: Span) => void; onGo: (sec: number) => void; onPick: (s: Span) => void }) {
  const { box, width } = useWidth();
  const { view, length, picked, onPick } = p;
  const span = view.to - view.from;
  const pct = pctIn(view);
  const [lines, setLines] = useState<number[]>([]);
  useEffect(() => setLines(p.bars.map((b) => b.sec)), [p.bars]);
  const secAt = (x: number, ev?: { altKey: boolean }) => {
    const r = box.current!.getBoundingClientRect();
    const sec = Math.max(0, Math.min(length, view.from + ((x - r.left) / r.width) * span));
    // Alt goes anywhere.
    return !ev || ev.altKey ? sec : snapTo(sec, lines, (SNAP_PX / Math.max(1, width)) * span);
  };
  const shown = p.bars.filter((b) => b.sec >= view.from && b.sec <= view.to);
  const gap = (76 / Math.max(1, width)) * span;
  let last = -Infinity;
  const marks = shown.length
    ? shown.filter((b) => b.sec - last >= gap && ((last = b.sec), true)).map((b) => ({ sec: b.sec, text: `Bar ${b.bar}` }))
    : ticks(view.from, view.to, gap).map((sec) => ({ sec, text: tickText(sec) }));

  // Sideways scrolling moves along.
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    const from = Math.max(0, Math.min(length - span, view.from + (e.deltaX / Math.max(1, width)) * span));
    p.onView({ from, to: from + span });
  };
  useEffect(() => {
    const el = box.current;
    const on = (e: WheelEvent) => wheel.current(e);
    el?.addEventListener("wheel", on, { passive: false });
    return () => el?.removeEventListener("wheel", on);
  }, [box]);

  return (
    <div>
      <div aria-hidden className="relative h-6 overflow-hidden text-xs text-ink-muted">
        {marks.map((m) => (
          <span key={m.sec} className="absolute top-0.5 whitespace-nowrap border-l border-ink/20 pl-1.5" style={{ left: pct(m.sec) }}>
            {m.text}
          </span>
        ))}
      </div>
      <div
        ref={box}
        className="relative h-28 cursor-crosshair touch-pan-y select-none"
        onPointerDown={(e) => {
          if (e.button) return;
          e.preventDefault();
          const x = e.clientX;
          const start = secAt(x, e);
          let dragged = false;
          follow(
            e,
            (ev) => {
              if (!dragged && Math.abs(ev.clientX - x) < DRAG_PX) return;
              dragged = true;
              onPick(clipSpan(start, secAt(ev.clientX, ev), length));
            },
            (ev) => !dragged && ev.type === "pointerup" && p.onGo(secAt(x)),
          );
        }}
      >
        <Wave peaks={p.peaks} view={view} width={width} height={112} played={p.played} bars={span < 200 ? lines : undefined} />
        {p.clips.map((c) => (
          <Block key={c.from + c.to} span={c} view={view} className="bottom-0 h-1.5 rounded-full bg-ink/60" />
        ))}
        {p.marks.map((m) =>
          m >= view.from && m <= view.to ? (
            <span key={m} aria-hidden className="pointer-events-none absolute top-1 -ml-[5px] h-2.5 w-2.5 rotate-45 rounded-[2px] bg-accent" style={{ left: pct(m) }} />
          ) : null,
        )}
        {picked && (
          <>
            <Block span={picked} view={view} className="inset-y-0 border-y-2 border-ink bg-ink/[0.12]" />
            {(["from", "to"] as const).map((which) => {
              const sec = picked[which];
              if (sec < view.from - 0.001 || sec > view.to + 0.001) return null;
              const other = which === "from" ? picked.to : picked.from;
              const set = (v: number) => onPick(
                  which === "from"
                    ? { from: Math.max(0, other - MAX_CLIP_SEC, Math.min(v, other - MIN_CLIP_SEC)), to: other }
                    : { from: other, to: Math.min(length, other + MAX_CLIP_SEC, Math.max(v, other + MIN_CLIP_SEC)) },
                );
              return (
                <div key={which} className="absolute inset-y-0 w-0" style={{ left: pct(sec) }}>
                  <button
                    type="button"
                    role="slider"
                    aria-label={which === "from" ? "Start of the clip" : "End of the clip"}
                    aria-valuemin={0}
                    aria-valuemax={Math.round(length)}
                    aria-valuenow={Math.round(sec * 100) / 100}
                    aria-valuetext={clock(sec)}
                    onPointerDown={(e) => {
                      if (e.button) return;
                      e.preventDefault();
                      e.stopPropagation();
                      follow(e, (ev) => set(secAt(ev.clientX, ev)));
                    }}
                    onKeyDown={(e) => {
                      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
                      if (!step) return;
                      e.preventDefault();
                      e.stopPropagation();
                      set(sec + step * (e.shiftKey ? 1 : 0.05));
                    }}
                    className={cn(
                      "absolute inset-y-0 z-[2] grid w-3.5 cursor-ew-resize touch-none place-items-center bg-ink after:absolute after:inset-y-0 after:-inset-x-2 after:content-[''] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
                      which === "from" ? "right-0 rounded-l-md" : "left-0 rounded-r-md",
                    )}
                  >
                    <span aria-hidden className="h-7 w-0.5 rounded-full bg-paper" />
                  </button>
                </div>
              );
            })}
          </>
        )}
        {p.positionSec >= view.from && p.positionSec <= view.to && (
          <span aria-hidden className="pointer-events-none absolute -inset-y-1 -ml-px w-0.5 bg-accent" style={{ left: pct(p.positionSec) }} />
        )}
      </div>
    </div>
  );
}

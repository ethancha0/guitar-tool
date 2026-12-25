"use client";

/**
 * The recording from end to end: its picture, the song and the bass, with the
 * chosen part's ends and cuts to drag. Zooms from an hour down to three seconds.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { activeCuts, moveCut, moveEdge, partName, snapTo, withPart, type Edit, type EditPart, type Span } from "../data/edit";
import type { Guide } from "../data/guide";
import { frames, PEAKS_PER_SEC, songShift, type Picture, type Source } from "../data/source";
import type { Peaks } from "../data/useEditor";
import { clock, tickText, ticks } from "./time";

const MIN_VIEW_SEC = 3;
/** Handles catch a bar line this near, in pixels. */
const SNAP_PX = 7;
const FRAME_PX = 100;
const LANE = 60;
const PICTURE = 52;
const GAP = 6;

interface Props {
  source: Source;
  edit: Edit;
  part: EditPart;
  peaks: Peaks | null;
  guide: Guide | null;
  positionSec: number;
  playing: boolean;
  onSeek: (sec: number) => void;
  onPart: (id: number) => void;
  onChange: (next: (e: Edit) => Edit, tag: string) => void;
  onSettle: () => void;
}

export function Timeline(p: Props) {
  const { source, edit, part, peaks, guide, positionSec, playing, onSeek, onChange } = p;
  const { length } = source;
  const [view, setView] = useState<Span>({ from: 0, to: length });
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const span = view.to - view.from;
  const zoomed = span < length - 0.01;
  const pct = (sec: number) => `${((sec - view.from) / span) * 100}%`;
  const inView = (s: Span) => s.to > view.from && s.from < view.to;
  const show = useCallback(
    (from: number, size: number) => {
      const s = Math.min(length, Math.max(Math.min(MIN_VIEW_SEC, length), size));
      const at = Math.max(0, Math.min(length - s, from));
      setView((v) => (v.from === at && v.to === at + s ? v : { from: at, to: at + s }));
    },
    [length],
  );
  /** Keeps `at` where it is on the screen. */
  const zoom = useCallback(
    (by: number, at: number) => {
      const size = Math.min(length, Math.max(Math.min(MIN_VIEW_SEC, length), span * by));
      show(at - ((at - view.from) / span) * size, size);
    },
    [length, span, view.from, show],
  );

  // The view turns the page as it plays, and goes to where someone jumped.
  useEffect(() => {
    if (positionSec < view.from - 0.01 || positionSec > view.to) show(positionSec - span * (playing ? 0.05 : 0.5), span);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionSec]);

  // Sideways scrolling moves along; with Ctrl, or a pinch on a trackpad, it zooms.
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined);
  wheel.current = (e) => {
    const rect = box.current!.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoom(Math.exp(e.deltaY * 0.01), view.from + ((e.clientX - rect.left) / rect.width) * span);
    } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && zoomed) {
      e.preventDefault();
      show(view.from + (e.deltaX / rect.width) * span, span);
    }
  };
  useEffect(() => {
    const el = box.current;
    const on = (e: WheelEvent) => wheel.current(e);
    el?.addEventListener("wheel", on, { passive: false });
    return () => el?.removeEventListener("wheel", on);
  }, []);

  const secAt = (clientX: number) => {
    const rect = box.current!.getBoundingClientRect();
    return view.from + ((clientX - rect.left) / rect.width) * span;
  };
  /** Follows the pointer until it lets go. */
  const drag = (e: React.PointerEvent, move: (sec: number, ev: PointerEvent) => void, done?: () => void) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    const id = e.pointerId;
    const on = (ev: PointerEvent) => ev.pointerId === id && move(secAt(ev.clientX), ev);
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", on);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      done?.();
    };
    window.addEventListener("pointermove", on);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const lines = useMemo(() => (guide ? guide.bars.map((b) => b.sec) : []), [guide]);
  const snap = (sec: number, ev?: PointerEvent) =>
    // Alt goes anywhere.
    ev?.altKey ? sec : snapTo(sec, [...lines, positionSec], (SNAP_PX / Math.max(1, width)) * span);

  const edge = (which: "from" | "to", sec: number) =>
    onChange((e) => withPart(e, part.id, (x) => moveEdge(x, which, sec, length)), `${which}${part.id}`);
  const cutEdge = (index: number, which: "from" | "to", sec: number) =>
    onChange((e) => withPart(e, part.id, (x) => moveCut(x, index, which, sec)), `cut${part.id}.${index}${which}`);
  const keys = (value: number, set: (sec: number) => void) => (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    set(value + step * (e.shiftKey ? 1 : 0.05));
  };

  const cuts = activeCuts(part);
  const hasSong = source.kind === "take" && !!source.song;
  const hasPicture = !!source.picture;
  const height = (hasPicture ? PICTURE + GAP : 0) + (hasSong ? LANE + GAP : 0) + LANE;
  const name = partName(edit, part) || "this recording";
  const shift = songShift(edit, source.sampleRate) / source.sampleRate;
  const { songOn, bassOn } = edit;
  const lanes = useMemo<WaveLane[]>(
    () => [
      ...(hasSong ? [peaks?.song ? { peaks: peaks.song, shift, on: songOn, soft: true } : null] : []),
      peaks && { peaks: peaks.bass, shift: 0, on: bassOn, soft: false },
    ],
    [peaks, hasSong, shift, songOn, bassOn],
  );

  return (
    <div>
      <div className="flex gap-3.5">
        <div aria-hidden className="hidden w-12 shrink-0 flex-col pt-6 text-sm font-semibold md:flex" style={{ gap: GAP }}>
          {hasPicture && <Label height={PICTURE}>Video</Label>}
          {hasSong && <Label height={LANE}>Song</Label>}
          <Label height={LANE}>{source.kind === "take" ? "Bass" : "Sound"}</Label>
        </div>
        <div ref={box} className="relative min-w-0 flex-1 select-none">
          <Ruler view={view} width={width} guide={guide} />
          <div
            className="relative cursor-pointer touch-pan-y"
            style={{ height }}
            onPointerDown={(e) => {
              if (e.button) return;
              onSeek(Math.max(0, Math.min(length, secAt(e.clientX))));
              drag(e, (sec) => onSeek(Math.max(0, Math.min(length, sec))));
            }}
          >
            {hasPicture && <Frames picture={source.picture} view={view} width={width} />}
            <Waves
              view={view}
              width={width}
              lanes={lanes}
              top={hasPicture ? PICTURE + GAP : 0}
              guide={guide}
            />

            {/* What the part leaves out. */}
            <Shade from={0} to={(part.from - view.from) / span} />
            <Shade from={(part.to - view.from) / span} to={1} />
            {edit.parts.length > 1 &&
              edit.parts
                .filter((x) => x.id !== part.id && inView(x))
                .map((x) => (
                  <span
                    key={x.id}
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 rounded-md border-2 border-ink/25"
                    style={{ left: pct(Math.max(view.from, x.from)), right: `calc(100% - ${pct(Math.min(view.to, x.to))})` }}
                  />
                ))}
            {cuts.map((c) =>
              inView(c) ? (
                <div
                  key={c.index}
                  className="absolute inset-y-0 bg-paper/85 [background-image:repeating-linear-gradient(135deg,rgb(var(--ink)/0.14)_0_2px,transparent_2px_8px)]"
                  style={{ left: pct(Math.max(view.from, c.from)), right: `calc(100% - ${pct(Math.min(view.to, c.to))})` }}
                >
                  {(["from", "to"] as const).map((which) =>
                    c[which] >= view.from && c[which] <= view.to ? (
                      <Handle
                        key={which}
                        cut
                        side={which}
                        label={`${which === "from" ? "Start" : "End"} of the cut at ${clock(c.from)}`}
                        value={c[which]}
                        max={length}
                        onPointerDown={(e) => drag(e, (sec, ev) => cutEdge(c.index, which, snap(sec, ev)), p.onSettle)}
                        onKeyDown={keys(c[which], (sec) => cutEdge(c.index, which, sec))}
                        onBlur={p.onSettle}
                      />
                    ) : null,
                  )}
                </div>
              ) : null,
            )}
            {(["from", "to"] as const).map((which) =>
              part[which] >= view.from - 0.001 && part[which] <= view.to + 0.001 ? (
                <div key={which} className="absolute inset-y-0 w-0" style={{ left: pct(part[which]) }}>
                  <Handle
                    side={which}
                    label={`${which === "from" ? "Start" : "End"} of ${name}`}
                    value={part[which]}
                    max={length}
                    onPointerDown={(e) => drag(e, (sec, ev) => edge(which, snap(sec, ev)), p.onSettle)}
                    onKeyDown={keys(part[which], (sec) => edge(which, sec))}
                    onBlur={p.onSettle}
                  />
                </div>
              ) : null,
            )}
            {positionSec >= view.from && positionSec <= view.to && (
              <span aria-hidden className="pointer-events-none absolute -inset-y-1 -ml-px w-0.5 bg-accent" style={{ left: pct(positionSec) }} />
            )}
          </div>

          {edit.parts.length > 1 && (
            <div role="group" aria-label="Parts" className="relative mt-1.5 h-7">
              {edit.parts.filter(inView).map((x) => (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={x.id === part.id}
                  onClick={() => p.onPart(x.id)}
                  title={partName(edit, x)}
                  className={cn(
                    "absolute inset-y-0 min-w-2 truncate rounded-md bg-ink/[0.1] px-2 text-left text-[13px] font-semibold focus-visible:z-10 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent dark:bg-ink/[0.16]",
                    x.id === part.id && "z-[1] bg-ink text-paper dark:bg-ink",
                  )}
                  style={{ left: pct(Math.max(view.from, x.from)), right: `calc(100% - ${pct(Math.min(view.to, x.to))})` }}
                >
                  {partName(edit, x)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-2 md:pl-[62px]">
        {zoomed ? (
          <input
            type="range"
            min={0}
            max={length - span}
            step={0.01}
            value={view.from}
            onChange={(e) => show(Number(e.target.value), span)}
            aria-label="Part of the timeline shown"
            aria-valuetext={`${clock(view.from)} to ${clock(view.to)}`}
            className="timeline-scroll h-11 min-w-0 flex-1 cursor-pointer"
            style={{ "--thumb": `${Math.max(6, (span / length) * 100)}%` } as React.CSSProperties}
          />
        ) : (
          <span className="flex-1" />
        )}
        <Button variant="ghost" size="icon" aria-label="Zoom out" disabled={!zoomed} onClick={() => zoom(2, positionSec)}>
          <Minus className="h-5 w-5" strokeWidth={2} />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Zoom in" disabled={span <= MIN_VIEW_SEC + 0.01} onClick={() => zoom(0.5, positionSec)}>
          <Plus className="h-5 w-5" strokeWidth={2} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!zoomed && part.to - part.from > length * 0.9}
          onClick={() => {
            const size = part.to - part.from;
            if (zoomed) show(0, length);
            else show(part.from - size * 0.08, size * 1.16);
          }}
        >
          {zoomed ? "Show all" : "Zoom to part"}
        </Button>
      </div>
    </div>
  );
}

const Label = ({ height, children }: { height: number; children: React.ReactNode }) => (
  <span style={{ height, lineHeight: `${height}px` }}>{children}</span>
);

function Shade({ from, to }: { from: number; to: number }) {
  const a = Math.max(0, from);
  const b = Math.min(1, to);
  if (b <= a) return null;
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 bg-paper/80"
      style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }}
    />
  );
}

function Handle({
  side,
  label,
  value,
  max,
  cut,
  ...on
}: {
  side: "from" | "to";
  label: string;
  value: number;
  max: number;
  cut?: boolean;
} & Pick<React.HTMLAttributes<HTMLButtonElement>, "onPointerDown" | "onKeyDown" | "onBlur">) {
  // A part's handles sit outside what is kept, a cut's inside what is cut: neither hides sound that stays.
  const left = cut ? side === "from" : side === "to";
  return (
    <button
      type="button"
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(max * 10) / 10}
      aria-valuenow={Math.round(value * 100) / 100}
      aria-valuetext={clock(value)}
      {...on}
      className={cn(
        "absolute inset-y-0 z-[2] grid w-3.5 cursor-ew-resize touch-none place-items-center focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
        // A finger needs more to hold than there is to see.
        "after:absolute after:inset-y-0 after:-inset-x-2 after:content-['']",
        cut ? "bg-ink-muted text-paper" : "bg-ink text-paper",
        left ? "left-0 rounded-r-md" : "right-0 rounded-l-md",
      )}
    >
      <span aria-hidden className="h-7 w-0.5 rounded-full bg-paper" />
    </button>
  );
}

const Ruler = memo(function Ruler({ view, width, guide }: { view: Span; width: number; guide: Guide | null }) {
  const span = view.to - view.from;
  const marks = useMemo(() => {
    if (!width) return [];
    const gap = (76 / width) * span;
    if (!guide?.bars.length) return ticks(view.from, view.to, gap).map((sec) => ({ sec, text: tickText(sec) }));
    let last = -Infinity;
    return guide.bars
      .filter((b) => b.sec >= view.from && b.sec <= view.to)
      .filter((b) => b.sec - last >= gap && ((last = b.sec), true))
      .map((b) => ({ sec: b.sec, text: `Bar ${b.bar}` }));
  }, [view, width, span, guide]);
  return (
    <div aria-hidden className="relative h-6 overflow-hidden text-xs text-ink-muted">
      {marks.map((m) => (
        <span key={m.sec} className="absolute top-0.5 whitespace-nowrap border-l border-ink/20 pl-1.5" style={{ left: `${((m.sec - view.from) / span) * 100}%` }}>
          {m.text}
        </span>
      ))}
    </div>
  );
});

type WaveLane = { peaks: Float32Array; shift: number; on: boolean; soft: boolean } | null;

const Waves = memo(function Waves({ view, width, lanes, top, guide }: { view: Span; width: number; lanes: WaveLane[]; top: number; guide: Guide | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const height = lanes.length * LANE + (lanes.length - 1) * GAP;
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
    lanes.forEach((lane, k) => {
      const y = k * (LANE + GAP);
      c.fillStyle = color("--fill");
      c.beginPath();
      c.roundRect(0, y, width, LANE, 10);
      c.fill();
      if (guide) {
        const perBeat = guide.beats.length > 1 ? ((guide.beats[1] - guide.beats[0]) / span) * width : 0;
        for (const [at, alpha] of [[perBeat > 14 ? guide.beats : [], 0.08], [guide.bars.map((b) => b.sec), 0.18]] as const) {
          c.fillStyle = color("--ink", alpha);
          for (const sec of at) if (sec >= view.from && sec <= view.to) c.fillRect(((sec - view.from) / span) * width, y, 1, LANE);
        }
      }
      if (!lane) return;
      const { peaks, shift, on, soft } = lane;
      // Its own loudest moment fills the lane, or a quiet bass would be a flat line.
      let loudest = 0.001;
      for (const v of peaks) if (v > loudest) loudest = v;
      c.fillStyle = color(soft ? "--ink-muted" : "--ink", on ? (soft ? 0.8 : 1) : 0.25);
      const half = LANE / 2 - 4;
      const step = 3;
      for (let x = 0; x < width; x += step) {
        const a = Math.floor((view.from + (x / width) * span + shift) * PEAKS_PER_SEC);
        const b = Math.max(a + 1, Math.floor((view.from + ((x + step) / width) * span + shift) * PEAKS_PER_SEC));
        let v = 0;
        for (let i = Math.max(0, a); i < Math.min(peaks.length, b); i++) if (peaks[i] > v) v = peaks[i];
        const h = Math.max(0.5, (v / loudest) * half);
        c.fillRect(x, y + LANE / 2 - h, 2, h * 2);
      }
    });
  }, [view, width, lanes, height, guide, dark]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute left-0" style={{ top, width: "100%", height }} />;
});

/** Frames of the video along the timeline, fetched again when the view settles. */
const Frames = memo(function Frames({ picture, view, width }: { picture: Picture | null; view: Span; width: number }) {
  const count = Math.max(1, Math.round(width / FRAME_PX));
  const boxes = useRef<Array<HTMLCanvasElement | null>>([]);
  useEffect(() => {
    if (!picture || !width) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      const span = view.to - view.from;
      const times = Array.from({ length: count }, (_, i) => view.from + ((i + 0.5) / count) * span);
      frames(
        picture,
        times,
        PICTURE * 2,
        (i, frame) => {
          const el = boxes.current[i];
          if (!el) return;
          const w = (el.width = Math.round((width / count) * 2));
          const h = (el.height = PICTURE * 2);
          const s = Math.max(w / frame.width, h / frame.height);
          el.getContext("2d")?.drawImage(frame, (w - frame.width * s) / 2, (h - frame.height * s) / 2, frame.width * s, frame.height * s);
        },
        ac.signal,
      ).catch((err) => !ac.signal.aborted && console.warn("[editor] no small pictures", err));
    }, 250);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [picture, view, width, count]);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex overflow-hidden rounded-[10px] bg-ink/80" style={{ height: PICTURE }}>
      {Array.from({ length: count }, (_, i) => (
        <canvas
          key={i}
          ref={(el) => {
            boxes.current[i] = el;
          }}
          className="h-full min-w-0 flex-1 border-r border-black/40 last:border-r-0"
        />
      ))}
    </div>
  );
});

"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { noteKey, type NoteResult } from "@/features/player/data/playAlong/playAlongSession";
import { markLabel } from "@/features/player/data/playAlong/describe";
import { cn } from "@/lib/cn";

interface Geo {
  x: number;
  y: number;
  w: number;
  h: number;
  /** What the tab shows there: the fret, or x for a muted note. */
  label: string;
}

/**
 * Where each rendered fret number sits, read from alphaTab's bounds lookup
 * (needs `core.includeNoteBounds`). Keyed like the scored notes, so a note and
 * its on-screen number find each other after any re-render. When the same note
 * has bounds in both the notation and the tab staff, the lower one is the tab.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readNoteGeometry(api: any): Map<string, Geo> {
  const out = new Map<string, Geo>();
  const lookup = api?.boundsLookup;
  if (!lookup?.staffSystems) return out;
  for (const sys of lookup.staffSystems) {
    for (const masterBar of sys.bars ?? []) {
      for (const bar of masterBar.bars ?? []) {
        for (const beat of bar.beats ?? []) {
          for (const nb of beat.notes ?? []) {
            const note = nb.note;
            const head = nb.noteHeadBounds;
            if (!note || !head || !note.isStringed) continue;
            const key = noteKey(
              note.beat.voice.bar.index,
              note.beat.voice.index,
              note.beat.index,
              note.string,
            );
            const prev = out.get(key);
            if (!prev || head.y > prev.y) {
              out.set(key, { x: head.x, y: head.y, w: head.w, h: head.h, label: note.isDead ? "x" : String(note.fret) });
            }
          }
        }
      }
    }
  }
  return out;
}

const RING_MINT = "shadow-[inset_0_0_0_1.6px_rgb(var(--mark-mint))]";
const RING_YELLOW = "shadow-[inset_0_0_0_1.6px_rgb(var(--mark-yellow))]";

function style(r: NoteResult): { box: string; arrow: "early" | "late" | null; strike: boolean } {
  switch (r.verdict) {
    case "perfect":
      return { box: "rounded-full bg-mark-mint text-paper", arrow: null, strike: false };
    case "good":
      return { box: cn("rounded-full bg-paper text-mark-mint", RING_MINT), arrow: null, strike: false };
    case "early":
      return { box: cn("rounded-full bg-paper text-mark-yellow", RING_YELLOW), arrow: "early", strike: false };
    case "late":
      return { box: cn("rounded-full bg-paper text-mark-yellow", RING_YELLOW), arrow: "late", strike: false };
    case "wrong":
      return { box: "rounded-[4px] bg-mark-pink text-paper", arrow: null, strike: false };
    case "miss":
      return { box: "rounded-full bg-paper text-ink-muted", arrow: null, strike: true };
  }
}

const VERDICT_NAME: Record<NoteResult["verdict"], string> = {
  perfect: "on time",
  good: "close",
  early: "early",
  late: "late",
  wrong: "wrong note",
  miss: "missed",
};

/**
 * Marks drawn over the fret numbers of notes you have played. Click-through, so
 * dragging out a loop on the score still works, and positioned from alphaTab's
 * own layout so it follows resizes and re-renders. While a take is reviewed the
 * marks themselves take clicks; the score between them still does not.
 */
export function PlayAlongOverlay({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apiRef,
  marks,
  layoutKey,
  selectedKey = null,
  onSelect,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apiRef: RefObject<any>;
  marks: ReadonlyMap<string, NoteResult>;
  /** Changes when the score is laid out again (track, tab-only, appearance). */
  layoutKey: string;
  /** The note being reviewed. */
  selectedKey?: string | null;
  /** Makes the marks tappable. */
  onSelect?: (key: string) => void;
}) {
  const [geo, setGeo] = useState<Map<string, Geo>>(new Map());

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const read = () => setGeo(readNoteGeometry(api));
    read();
    const offs = [api.renderFinished?.on(read), api.postRenderFinished?.on(read)];
    return () => {
      for (const off of offs) if (typeof off === "function") off();
    };
  }, [apiRef, layoutKey]);

  // The review bar can step to a note that is scrolled away.
  const ring = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (selectedKey) ring.current?.scrollIntoView({ block: "nearest" });
  }, [selectedKey]);

  return (
    <div aria-hidden={!onSelect} className="pointer-events-none absolute left-0 top-0 z-[5]">
      {[...marks].map(([key, r]) => {
        const g = geo.get(key);
        if (!g) return null;
        const s = style(r);
        const height = Math.max(14, g.h * 1.3);
        const label = markLabel(r);
        return (
          <span
            key={key}
            data-verdict={r.verdict}
            data-testid="play-along-mark"
            title={VERDICT_NAME[r.verdict]}
            className="absolute"
            style={{
              left: g.x + g.w / 2,
              top: g.y + g.h / 2,
              width: 0,
              height: 0,
            }}
          >
            <span
              className={cn(
                "absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center font-semibold leading-none tabular-nums",
                s.box,
              )}
              style={{
                width: Math.max(height * 1.15, g.w * 1.5),
                height,
                fontSize: Math.max(10, g.h * 0.95),
              }}
            >
              {g.label}
              {key === selectedKey && (
                <span
                  ref={ring}
                  aria-hidden
                  // Clear of the bars that float over the score's edges.
                  className="absolute -inset-[5px] scroll-my-[180px] rounded-full border-2 border-accent"
                />
              )}
              {onSelect && (
                <button
                  type="button"
                  // The review bar steps through the notes for keyboards.
                  tabIndex={-1}
                  aria-label={`Hear fret ${g.label}, ${VERDICT_NAME[r.verdict]}`}
                  aria-pressed={key === selectedKey}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onSelect(key)}
                  className="pointer-events-auto absolute -inset-x-1.5 -inset-y-2 cursor-pointer rounded-full hover:bg-accent/20"
                />
              )}
              {s.arrow && (
                <span
                  className="absolute top-1/2 h-0 w-0 -translate-y-1/2 border-y-[4px] border-y-transparent"
                  style={
                    s.arrow === "early"
                      ? { left: -6, borderRight: "5px solid rgb(var(--mark-yellow))" }
                      : { right: -6, borderLeft: "5px solid rgb(var(--mark-yellow))" }
                  }
                />
              )}
              {s.strike && (
                <span className="absolute left-[10%] right-[10%] top-1/2 h-[1.6px] -rotate-[38deg] rounded-full bg-ink-muted" />
              )}
            </span>
            {label && (
              <span
                className={cn(
                  "absolute -translate-x-1/2 whitespace-nowrap text-[10px] font-semibold leading-none",
                  r.verdict === "wrong" ? "text-mark-pink" : "text-mark-yellow",
                )}
                style={{ top: height / 2 + 1 }}
              >
                {label}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}


"use client";

import { Fragment, forwardRef, useEffect, useRef } from "react";
import { Scissors } from "lucide-react";

import { cn } from "@/lib/cn";
import type { CutTimeline } from "../data/cutTimeline";
import type { CutTransport } from "../data/cutTransport";
import { blockClass, blockStyle, formatTime } from "./SectionBlock";

/**
 * "My cut": its parts in order, each as wide as it is long, with a button at every join.
 * `dropAt` is the gap something is being dragged over.
 */
export const CutRow = forwardRef<
  HTMLDivElement,
  {
    timeline: CutTimeline;
    hueOf: (sectionId: string) => number;
    selectedId: string | null;
    /** Joins to look at, by entry id, with the reason. */
    rough: ReadonlyMap<string, string>;
    dropAt: number | null;
    transport: CutTransport;
    onSelect: (entryId: string) => void;
    onDragStart: (e: React.PointerEvent, index: number, name: string, hue: number) => void;
  }
>(({ timeline, hueOf, selectedId, rough, dropAt, transport, onSelect, onDragStart }, ref) => {
  const { parts, joins } = timeline;
  const blocks = useRef(new Map<number, HTMLElement>());
  const headRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const head = headRef.current;
      if (!head) return;
      const t = transport.currentTime;
      const i = parts.findLastIndex((p) => p.start <= t + 1e-6);
      const block = blocks.current.get(i);
      if (!block) return void (head.style.opacity = "0");
      const part = parts[i];
      const into = Math.min(1, (t - part.start) / Math.max(0.001, part.end - part.start));
      head.style.opacity = "1";
      head.style.transform = `translateX(${block.offsetLeft + into * block.offsetWidth}px)`;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [parts, transport]);

  const gap = (at: number) =>
    dropAt === at && <span aria-hidden className="mx-0.5 h-11 w-1 shrink-0 self-center rounded-full bg-ink" />;

  return (
    <div
      ref={ref}
      className={cn(
        "relative flex min-h-[60px] items-center overflow-x-auto rounded-[14px] bg-ink/[0.05] p-2",
        dropAt !== null && "bg-ink/[0.1]",
      )}
    >
      {parts.length === 0 && (
        <p className="w-full px-3 text-center text-sm text-ink-muted">
          {dropAt !== null ? "Drop it here" : "Click a section above, or drag it here"}
        </p>
      )}
      {parts.map((p, i) => {
        const join = joins.find((j) => j.entry === i);
        const why = rough.get(p.entry.id);
        const hue = hueOf(p.section.id);
        return (
          <Fragment key={p.entry.id}>
            {gap(i)}
            {join &&
              (join.seamless ? (
                <span
                  className="mx-1 h-px w-2 shrink-0 bg-ink/40"
                  title="The song plays these two in a row, so there is nothing to join"
                />
              ) : (
                <button
                  type="button"
                  aria-label={`Join into ${p.section.name}${why ? `, ${why}` : ""}`}
                  title={why ? `Rough: ${why}` : "Join"}
                  onClick={() => onSelect(p.entry.id)}
                  className={cn(
                    "press mx-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink-muted focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
                    why && "bg-accent-wash text-accent",
                    selectedId === p.entry.id && "ring-2 ring-ink",
                  )}
                >
                  <Scissors className="h-4 w-4" strokeWidth={2} />
                </button>
              ))}
            <button
              ref={(el) => {
                if (el) blocks.current.set(i, el);
                else blocks.current.delete(i);
              }}
              type="button"
              data-entry={i}
              aria-pressed={selectedId === p.entry.id}
              aria-label={`Part ${i + 1}: ${p.section.name}, ${formatTime(p.end - p.start)}`}
              style={{ ...blockStyle(hue), flexGrow: p.end - p.start, flexBasis: 0 }}
              className={cn(blockClass({ selected: selectedId === p.entry.id }), "h-11 min-w-[72px] md:cursor-grab")}
              onPointerDown={(e) => onDragStart(e, i, p.section.name, hue)}
              onClick={() => onSelect(p.entry.id)}
            >
              <span className="min-w-0">
                <span className="block truncate">{p.section.name}</span>
                <span className="block text-xs font-normal opacity-70">{formatTime(p.end - p.start)}</span>
              </span>
            </button>
          </Fragment>
        );
      })}
      {parts.length > 0 && gap(parts.length)}
      <div
        ref={headRef}
        aria-hidden
        className="pointer-events-none absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent opacity-0"
      />
    </div>
  );
});
CutRow.displayName = "CutRow";

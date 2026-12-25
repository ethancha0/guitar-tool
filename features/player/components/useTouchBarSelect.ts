"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { BarRange } from "@/features/player/data/loopRange";

/** How long a still finger takes to become a selection. */
const HOLD_MS = 350;
/** Moving further than this first is a scroll. */
const SLOP_PX = 10;
/** Holding this close to an edge scrolls, clear of the floating bars. */
const EDGE_TOP_PX = 130;
const EDGE_BOTTOM_PX = 220;
const MAX_SCROLL_PX = 9;

/**
 * Hold a bar, then drag, to pick the bars to loop on a touch screen.
 *
 * alphaTab's own drag selection listens to mouse events only, and a phone sends
 * none while a finger moves. Touch events rather than pointer events, because
 * only cancelling `touchmove` stops the browser taking the drag as a scroll.
 */
export function useTouchBarSelect(options: {
  viewportRef: RefObject<HTMLElement | null>;
  hostRef: RefObject<HTMLElement | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apiRef: RefObject<any>;
  enabled: boolean;
  /** The bars under the drag so far. */
  onPreview: (range: BarRange) => void;
  onSelect: (range: BarRange) => void;
  onCancel: () => void;
}): void {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const { viewportRef } = options;

  useEffect(() => {
    const view = viewportRef.current;
    if (!view) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let finger = { x: 0, y: 0 };
    /** The bar held first, once the hold has counted. */
    let anchor: number | null = null;
    let range: BarRange | null = null;

    const barUnderFinger = (): number | null => {
      const { hostRef, apiRef } = latest.current;
      const surface = hostRef.current?.querySelector(".at-surface");
      if (!surface) return null;
      const box = surface.getBoundingClientRect();
      const beat = apiRef.current?.boundsLookup?.getBeatAtPos(
        finger.x - box.left,
        finger.y - box.top,
      );
      const index = beat?.voice?.bar?.index;
      return typeof index === "number" ? index + 1 : null;
    };

    const extend = () => {
      const bar = barUnderFinger();
      if (anchor === null || bar === null) return;
      const next = { startBar: Math.min(anchor, bar), endBar: Math.max(anchor, bar) };
      if (range?.startBar === next.startBar && range.endBar === next.endBar) return;
      range = next;
      latest.current.onPreview(next);
    };

    const scrollAtEdge = () => {
      const box = view.getBoundingClientRect();
      const above = box.top + EDGE_TOP_PX - finger.y;
      const below = finger.y - (box.bottom - EDGE_BOTTOM_PX);
      const past = above > 0 ? -above : below > 0 ? below : 0;
      if (past) {
        view.scrollTop += Math.max(-MAX_SCROLL_PX, Math.min(MAX_SCROLL_PX, past / 8));
        extend();
      }
      frame = requestAnimationFrame(scrollAtEdge);
    };

    const reset = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      anchor = null;
      range = null;
    };
    const cancel = () => {
      const selecting = anchor !== null;
      reset();
      if (selecting) latest.current.onCancel();
    };

    const start = (e: TouchEvent) => {
      cancel();
      if (e.touches.length !== 1 || !latest.current.enabled) return;
      const t = e.touches[0];
      const from = { x: t.clientX, y: t.clientY };
      finger = from;
      timer = setTimeout(() => {
        anchor = latest.current.enabled ? barUnderFinger() : null;
        if (anchor === null) return;
        extend();
        // Not until the finger moves: a hold near an edge shouldn't scroll.
        const waitForMove = () => {
          if (Math.hypot(finger.x - from.x, finger.y - from.y) > SLOP_PX) scrollAtEdge();
          else frame = requestAnimationFrame(waitForMove);
        };
        waitForMove();
      }, HOLD_MS);
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (anchor === null) {
        if (Math.hypot(t.clientX - finger.x, t.clientY - finger.y) > SLOP_PX) clearTimeout(timer);
        return;
      }
      e.preventDefault();
      finger = { x: t.clientX, y: t.clientY };
      extend();
    };
    const end = (e: TouchEvent) => {
      const picked = range;
      reset();
      if (!picked) return;
      // Otherwise the browser follows up with a click, which alphaTab takes as
      // "play from here" and drops the range.
      e.preventDefault();
      latest.current.onSelect(picked);
    };
    // Android opens a menu on a long press.
    const menu = (e: Event) => {
      if (anchor !== null) e.preventDefault();
    };

    view.addEventListener("touchstart", start, { passive: true });
    view.addEventListener("touchmove", move, { passive: false });
    view.addEventListener("touchend", end, { passive: false });
    view.addEventListener("touchcancel", cancel);
    view.addEventListener("contextmenu", menu);
    return () => {
      reset();
      view.removeEventListener("touchstart", start);
      view.removeEventListener("touchmove", move);
      view.removeEventListener("touchend", end);
      view.removeEventListener("touchcancel", cancel);
      view.removeEventListener("contextmenu", menu);
    };
  }, [viewportRef]);
}

"use client";

import { useEffect, useState, type RefObject } from "react";
import { countSlots, meterOf, placeTicks, thinCrowded, type Anchor } from "@/features/player/data/counting";

export interface CountMark {
  x: number;
  y: number;
  label: string;
  /** A beat number: a metronome click. */
  main: boolean;
  /** A note is plucked here. */
  played: boolean;
}

/** Space between the bottom of a line of music and its counts. */
const GAP_PX = 3;

/**
 * Where each count goes, read from alphaTab's bounds lookup. One row under
 * each line of music, below the rhythm stems. X comes from where alphaTab drew
 * each beat (notes and rests), so the counts sit under the notes they name.
 * A faint count closer than `minGap` to its neighbour is left out.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readCountMarks(api: any, minGap: number): CountMark[] {
  const out: CountMark[] = [];
  const systems = api?.boundsLookup?.staffSystems;
  if (!systems) return out;
  for (const sys of systems) {
    const vb = sys.visualBounds;
    if (!vb) continue;
    const y = vb.y + vb.h + GAP_PX;
    for (const mb of sys.bars ?? []) {
      // With notation and tab both shown, a bar has bounds for each; the lower
      // one is the tab. The beats sit at the same x in both.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let barBounds: any = null;
      for (const b of mb.bars ?? []) {
        if (!barBounds || b.realBounds.y > barBounds.realBounds.y) barBounds = b;
      }
      // `BarBounds.bar` is left unset by alphaTab 1.8; a beat knows its bar.
      const masterBar = (barBounds?.bar ?? barBounds?.beats?.[0]?.beat?.voice?.bar)?.masterBar;
      if (!barBounds || !masterBar) continue;

      const meter = meterOf(masterBar.timeSignatureNumerator, masterBar.timeSignatureDenominator);
      const barTicks: number = masterBar.calculateDuration?.() ?? meter.beats * meter.beatTicks;
      const real = barBounds.realBounds;
      const right = real.x + real.w;

      const anchors: Anchor[] = [];
      const plucks: number[] = [];
      let notes = 0;
      for (const bb of barBounds.beats ?? []) {
        const beat = bb.beat;
        if (!beat) continue;
        const tick: number = beat.playbackStart;
        const x = Number.isFinite(bb.onNotesX) && bb.onNotesX > 0 ? bb.onNotesX : bb.visualBounds.x + bb.visualBounds.w / 2;
        anchors.push({ tick, x });
        if (beat.isRest) continue;
        notes++;
        // Grace notes squeeze in before the beat; tied notes aren't plucked.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (beat.graceType === 0 && (beat.notes ?? []).some((n: any) => !n.isTieDestination)) plucks.push(tick);
      }
      if (!notes) {
        // Rests are drawn wherever they fit, often bunched: in a bar of rests,
        // spread the counts evenly instead.
        const left = real.x + real.w * (mb.isFirstOfLine ? 0.3 : 0.1);
        anchors.length = 0;
        anchors.push({ tick: 0, x: left });
      }
      anchors.push({ tick: barTicks, x: right - real.w * 0.04 });

      const slots = countSlots(meter, plucks, barTicks);
      const xs = placeTicks(
        slots.map((s) => s.tick),
        anchors,
      );
      for (const i of thinCrowded(slots, xs, minGap)) {
        const s = slots[i];
        out.push({ x: xs[i], y, label: s.label, main: s.main, played: s.played });
      }
    }
  }
  return out;
}

/**
 * "1 & 2 & 3 & 4 &" under each line of the score. The counts where a note is
 * plucked are bold; the rest are faint, so the gaps read as "wait". The
 * numbers are the metronome's clicks.
 */
export function CountingOverlay({
  apiRef,
  layoutKey,
  inkColor,
  scale,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apiRef: RefObject<any>;
  /** Changes when the score is laid out again. */
  layoutKey: string;
  /** The sheet's ink, so the counts read on any sheet color. */
  inkColor: string;
  /** alphaTab's display scale, so the counts grow with the notation. */
  scale: number;
}) {
  const [marks, setMarks] = useState<CountMark[]>([]);
  const fontSize = Math.min(16, Math.max(9, 11 * scale));
  const minGap = fontSize * 0.85;

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const read = () => setMarks(readCountMarks(api, minGap));
    read();
    const offs = [api.renderFinished?.on(read), api.postRenderFinished?.on(read)];
    return () => {
      for (const off of offs) if (typeof off === "function") off();
    };
  }, [apiRef, layoutKey, minGap]);

  return (
    <div aria-hidden className="pointer-events-none absolute left-0 top-0 z-[4] select-none">
      {marks.map((m, i) => (
        <span
          key={i}
          className="absolute -translate-x-1/2 whitespace-nowrap leading-none tabular-nums"
          style={{
            left: m.x,
            top: m.y,
            fontSize: m.main ? fontSize : fontSize * 0.9,
            color: inkColor,
            fontWeight: m.played ? 700 : 400,
            opacity: m.played ? 1 : m.main ? 0.45 : 0.3,
          }}
        >
          {m.label}
        </span>
      ))}
    </div>
  );
}
